// Idempotency keys for every state-changing request (assessment C-3). A client that retries a POST with the same
// Idempotency-Key gets the stored first response and nothing changes twice. A key is reserved before the work runs,
// so two copies of the same request arriving together cannot both run.
import type { Ctx } from './routes/ctx.ts';

const KEY = /^[A-Za-z0-9_.:-]{8,80}$/;
const JSON_H = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

export async function idempotent(c: Ctx, run: () => Promise<Response>): Promise<Response> {
  const key = c.req.headers.get('idempotency-key');
  if (!key || ['GET', 'HEAD', 'OPTIONS'].includes(c.M)) return run();
  if (!KEY.test(key)) return c.bad('Idempotency-Key must be 8 to 80 letters, digits or - _ . :');
  const op = `${c.M} ${c.p}`.slice(0, 200), at = new Date().toISOString();
  const q = (sql: string) => c.db.prepare(sql);
  const reserved = await q('INSERT OR IGNORE INTO operation_receipts (sb, actor, operation, request_id, subject_id, status, response, created_at) VALUES (?,?,?,?,NULL,0,?,?)')
    .bind(c.S, c.user.id, op, key, '', at).run();
  if (!reserved.meta.changes) {
    const hit = await q('SELECT status, response FROM operation_receipts WHERE sb = ? AND actor = ? AND operation = ? AND request_id = ?').bind(c.S, c.user.id, op, key).first<{ status: number; response: string }>();
    if (!hit || hit.status === 0) return new Response(JSON.stringify({ error: 'The same request is still being processed. Wait a moment, then reload.', code: 'in_progress' }), { status: 409, headers: JSON_H });
    return new Response(hit.response, { status: hit.status, headers: { ...JSON_H, 'idempotent-replay': 'true' } });
  }
  const release = () => q('DELETE FROM operation_receipts WHERE sb = ? AND actor = ? AND operation = ? AND request_id = ?').bind(c.S, c.user.id, op, key).run();
  let res: Response;
  try { res = await run(); } catch (e) { await release().catch(() => null); throw e; }
  // Retryable outcomes (conflicts, rate limits, server errors) and non-JSON bodies are not stored: a retry runs again.
  const storable = res.status < 500 && res.status !== 409 && res.status !== 429 && (res.headers.get('content-type') || '').includes('json');
  const text = storable ? await res.clone().text() : '';
  if (storable && text.length < 200_000) await q('UPDATE operation_receipts SET status = ?, response = ? WHERE sb = ? AND actor = ? AND operation = ? AND request_id = ?').bind(res.status, text, c.S, c.user.id, op, key).run();
  else await release();
  return res;
}

/** Receipts are kept 7 days; a retry after that runs again (and is still protected by the record versions). */
export const purgeReceipts = (db: D1Database) => db.prepare('DELETE FROM operation_receipts WHERE created_at < ?').bind(new Date(Date.now() - 7 * 86_400_000).toISOString()).run();
