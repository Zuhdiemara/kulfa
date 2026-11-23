// Month-end close routes: readiness, close, reopen, and the stored final results.
import { can, Denied, require } from '../auth.ts';
import { buildClose, closeReadiness, finality, suggestedPeriod } from '../close.ts';
import { drainOutbox } from '../integrations.ts';
import { audit, putOutbox, uid } from '../store.ts';
import { body, json } from '../shared.ts';
import type { Ctx } from './ctx.ts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function closeRoutes(c: Ctx): Promise<Response | null> {
  const { req, url, p, M, d, user, db, S, at, ok, bad, waitUntil, env } = c;
  if (!p.startsWith('/api/close')) return null;
  const conflict = (b: unknown) => json(b, 409, c.headers);
  const viewer = () => { if (!can(user, 'view_group') && !can(user, 'period_close')) throw new Denied('The month-end close is for finance, the cost controller and executives.'); };
  const pendingCounts = async () => (await db.prepare("SELECT id, location_id, count_date FROM stock_counts WHERE sb = ? AND status = 'submitted'").bind(S).all<{ id: string; location_id: string; count_date: string }>()).results;

  if (p === '/api/close' && M === 'GET') {
    viewer();
    const sug = suggestedPeriod(d), from = url.searchParams.get('from') || sug.from, to = url.searchParams.get('to') || sug.to;
    return ok({ closes: d.closes || [], locked_through: d.locked_through ?? null, suggested: sug, readiness: closeReadiness(d, from, to, { pendingCounts: await pendingCounts() }),
      finality: finality(d), can_close: can(user, 'period_close') });
  }
  if (p === '/api/close' && M === 'POST') {
    require(user, 'period_close');
    const b = await body(req), from = String(b.from || ''), to = String(b.to || ''), note = b.note ? String(b.note).slice(0, 500) : null;
    if (!DAY.test(from) || !DAY.test(to)) return bad('Give the period as from and to dates (YYYY-MM-DD).');
    const r = closeReadiness(d, from, to, { pendingCounts: await pendingCounts() });
    if (r.blocking) return conflict({ error: 'The period is not ready to close. Resolve the blocking items first.', readiness: r });
    const warn = r.checks.filter((x) => x.severity === 'warn');
    if (warn.length && b.accept_warnings !== true) return conflict({ error: 'Review the warnings and confirm to close with them.', needs_acceptance: true, readiness: r });
    const id = uid('PC'), { close, snapshots } = buildClose(d, id, from, to, user.id, at, note, warn);
    // Guard: the lock this request read is still the lock (two people closing at once cannot both succeed).
    const guardLock = db.prepare("INSERT INTO write_guards (ok) SELECT 0 WHERE COALESCE((SELECT MAX(period_to) FROM period_closes WHERE sb = ? AND status = 'closed'), '') <> ?").bind(S, d.locked_through || '');
    await db.batch([guardLock,
      db.prepare('INSERT INTO period_closes (sb, id, period_from, period_to, status, closed_by, closed_at, note, warnings) VALUES (?,?,?,?,?,?,?,?,?)').bind(S, id, from, to, 'closed', user.id, at, note, JSON.stringify(close.warnings)),
      ...snapshots.map((s) => db.prepare('INSERT INTO period_snapshots (sb, close_id, location_id, positions, cost_run) VALUES (?,?,?,?,?)').bind(S, id, s.location_id, JSON.stringify(s.positions), JSON.stringify(s.cost_run))),
      putOutbox(db, S, 'period.closed', { close_id: id, from, to, by: user.id, warnings: warn.length, summary: `Period ${from} to ${to} closed`, summary_ar: `أُقفلت الفترة ${from} إلى ${to}` }),
      audit(db, S, user, 'period_closed', 'period_close', id, { from, to, warnings: warn.map((w) => w.code), locations: snapshots.length })]);
    waitUntil(drainOutbox(db, env));
    return ok({ close, locations: snapshots.length });
  }
  const reM = p.match(/^\/api\/close\/(PC-[A-Z0-9]+)\/reopen$/);
  if (reM && M === 'POST') {
    require(user, 'period_close');
    const b = await body(req), reason = String(b.reason || '').trim();
    if (reason.length < 10) return bad('Give a reason of at least 10 characters (it is kept in the audit trail).');
    const pc = (d.closes || []).find((x) => x.id === reM[1]);
    if (!pc) return bad('No such close', 404);
    if (pc.status !== 'closed') return bad('This close is already reopened.', 409);
    if (pc.period_to !== d.locked_through) return bad('Only the most recent close can be reopened.', 409);
    await db.batch([
      db.prepare("INSERT INTO write_guards (ok) SELECT 0 WHERE COALESCE((SELECT version FROM period_closes WHERE sb = ? AND id = ?), 0) <> ?").bind(S, pc.id, Number(pc.version || 1)),
      db.prepare("UPDATE period_closes SET status = 'reopened', reopened_by = ?, reopened_at = ?, reopen_reason = ?, version = version + 1 WHERE sb = ? AND id = ?").bind(user.id, at, reason.slice(0, 500), S, pc.id),
      putOutbox(db, S, 'period.reopened', { close_id: pc.id, from: pc.period_from, to: pc.period_to, by: user.id, reason, summary: `Period ${pc.period_from} to ${pc.period_to} reopened`, summary_ar: `أُعيد فتح الفترة ${pc.period_from} إلى ${pc.period_to}` }),
      audit(db, S, user, 'period_reopened', 'period_close', pc.id, { reason })]);
    waitUntil(drainOutbox(db, env));
    return ok({ ok: true });
  }
  const getM = p.match(/^\/api\/close\/(PC-[A-Z0-9]+)$/);
  if (getM && M === 'GET') {
    viewer();
    const pc = (d.closes || []).find((x) => x.id === getM[1]);
    if (!pc) return bad('No such close', 404);
    const rows = (await db.prepare('SELECT location_id, cost_run FROM period_snapshots WHERE sb = ? AND close_id = ?').bind(S, pc.id).all<{ location_id: string; cost_run: string }>()).results;
    const runs = rows.map((r) => JSON.parse(r.cost_run)).filter((r) => r && (user.locations.includes('*') || user.locations.includes(r.location_id)));
    return ok({ close: pc, runs: runs.map((r) => ({ location_id: r.location_id, kind: r.kind, net_sales: r.net_sales, totals: r.totals, complete: r.complete, confidence: r.confidence, gaps: r.gaps })) });
  }
  return null;
}
