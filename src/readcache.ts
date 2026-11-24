// Read models for the heavy screens (assessment B-1): a computed response is stored with the company's data version and
// served again until anything changes. Every write bumps the version (database triggers, migration 0008), so a cached
// answer is never stale. Keys include the user (role and locations) and the business day, so access rules still apply.
import type { Env } from './shared.ts';
import { authMode, sessionUser } from './sso.ts';

export const CACHEABLE = new Set(['/api/overview', '/api/brief', '/api/cost', '/api/inventory', '/api/anomalies', '/api/recommendations', '/api/ai/profit', '/api/ai/forecast', '/api/ai/menu', '/api/ai/suppliers', '/api/ai/expiry', '/api/ai/investigate', '/api/ai/count-plan', '/api/ai/backtest', '/api/purchase-orders', '/api/suppliers', '/api/close']);
const MAX_BODY = 900_000;

/** The cache identity of the caller, or null when the response must not be cached (e.g. Cloudflare Access per-request tokens). */
async function who(env: Env, req: Request, cookie: (k: string) => string | null): Promise<string | null> {
  const m = authMode(env);
  if (m === 'demo') return `demo:${cookie('kulfa_user') || 'U-CC'}`;
  if (m === 'oidc') { const u = await sessionUser(env, cookie('kulfa_session')); return u ? `oidc:${u.id}:${u.role}:${u.locations.join('.')}` : null; }
  return null;
}

export async function cacheLookup(env: Env, req: Request, url: URL, sb: string, today: string, cookie: (k: string) => string | null) {
  if (req.method !== 'GET' || !CACHEABLE.has(url.pathname) || url.searchParams.has('nocache')) return null;
  const id = await who(env, req, cookie); if (!id) return null;
  const params = [...url.searchParams.entries()].sort().map(([k, v]) => `${k}=${v}`).join('&');
  const key = `${url.pathname}?${params}|${id}|${today}`;
  const v = (await env.DB.prepare('SELECT data_version FROM tenant_state WHERE sb = ?').bind(sb).first<{ data_version: number }>())?.data_version ?? 0;
  const hit = await env.DB.prepare('SELECT body FROM read_cache WHERE sb = ? AND key = ? AND data_version = ?').bind(sb, key, v).first<{ body: string }>();
  return { key, version: v, hit: hit?.body ?? null };
}

export async function cacheStore(env: Env, sb: string, key: string, version: number, res: Response) {
  if (res.status !== 200 || !(res.headers.get('content-type') || '').includes('json') || res.headers.get('x-kulfa-no-store')) return;
  const text = await res.clone().text();
  if (text.length > MAX_BODY) return;
  await env.DB.prepare('INSERT INTO read_cache (sb, key, data_version, body, created_at) VALUES (?,?,?,?,?) ON CONFLICT (sb, key) DO UPDATE SET data_version = excluded.data_version, body = excluded.body, created_at = excluded.created_at')
    .bind(sb, key, version, text, new Date().toISOString()).run();
}

/** Old entries are removed by the nightly job. */
export const purgeCache = (db: D1Database) => db.prepare('DELETE FROM read_cache WHERE created_at < ?').bind(new Date(Date.now() - 2 * 86_400_000).toISOString()).run();
