// Operations status and alerts (assessment INF-4): the checks a support team watches, computed from the database, and
// sent as signed `ops.alert` events (Teams, email, on-call tool) by the scheduled job when a threshold is crossed.
// Thresholds are deliberately simple and listed in docs/RUNBOOK.md with what to do for each.
import { addDays } from './dates.ts';
import type { Data } from './types.ts';

export interface OpsCheck { id: string; status: 'ok' | 'warn' | 'fail'; value: number | string | null; threshold: string; en: string }
export async function opsStatus(db: D1Database, sb: string, d: Pick<Data, 'today' | 'locations' | 'sales' | 'locked_through' | 'closes'>): Promise<{ status: 'ok' | 'warn' | 'fail'; checks: OpsCheck[]; at: string }> {
  const t0 = Date.now();
  await db.prepare('SELECT 1').first();
  const dbMs = Date.now() - t0;
  const [out, oldest, fails, hooks, ai] = (await db.batch([
    db.prepare('SELECT COUNT(*) AS n FROM outbox_events WHERE sb = ? AND delivered_at IS NULL').bind(sb),
    db.prepare('SELECT MIN(created_at) AS t FROM outbox_events WHERE sb = ? AND delivered_at IS NULL').bind(sb),
    db.prepare('SELECT COUNT(*) AS n FROM outbox_events WHERE sb = ? AND delivered_at IS NULL AND attempts >= 5').bind(sb),
    db.prepare('SELECT COUNT(*) AS n FROM hook_events WHERE sb = ? AND received_at >= ?').bind(sb, new Date(Date.now() - 86_400_000).toISOString()),
    db.prepare('SELECT COALESCE(SUM(calls), 0) AS calls, COALESCE(SUM(errors), 0) AS errors FROM ai_calls WHERE sb = ? AND day = ?').bind(sb, new Date().toISOString().slice(0, 10)),
  ])).map((r) => (r.results[0] as any) || {});
  const ageMin = oldest.t ? Math.round((Date.now() - Date.parse(oldest.t)) / 60_000) : 0;
  const branches = d.locations.filter((l) => l.kind === 'branch');
  const stale = branches.filter((b) => { const last = d.sales.filter((s) => s.location_id === b.id).map((s) => s.sale_date).sort().pop(); return !last || last < addDays(d.today, -2); });
  const sinceClose = d.locked_through ? Math.round((Date.parse(`${d.today}T00:00:00Z`) - Date.parse(`${d.locked_through}T00:00:00Z`)) / 86_400_000) : null;
  const aiRate = ai.calls ? Math.round((ai.errors / ai.calls) * 100) : 0;
  const c = (id: string, status: OpsCheck['status'], value: OpsCheck['value'], threshold: string, en: string): OpsCheck => ({ id, status, value, threshold, en });
  const checks: OpsCheck[] = [
    c('db_latency', dbMs > 1000 ? 'fail' : dbMs > 250 ? 'warn' : 'ok', dbMs, 'warn > 250 ms, fail > 1 s', `Database answered in ${dbMs} ms.`),
    c('outbox_backlog', out.n > 500 || ageMin > 120 ? 'fail' : out.n > 50 || ageMin > 30 ? 'warn' : 'ok', out.n ?? 0, 'warn > 50 or 30 min old, fail > 500 or 2 h old', `${out.n ?? 0} event(s) waiting; the oldest is ${ageMin} min old.`),
    c('outbox_failing', fails.n > 0 ? 'warn' : 'ok', fails.n ?? 0, 'warn when an event failed 5 times', `${fails.n ?? 0} event(s) failed 5 or more deliveries (check EVENTS_WEBHOOK_URL).`),
    c('pos_feed', stale.length ? (stale.length === branches.length ? 'fail' : 'warn') : 'ok', stale.length, 'warn when a branch has no sales for 2 days', stale.length ? `No POS sales for 2+ days: ${stale.map((b) => b.id).join(', ')}.` : 'Every branch has recent POS sales.'),
    c('hooks_24h', 'ok', hooks.n ?? 0, 'information', `${hooks.n ?? 0} signed integration deliveries in the last 24 h.`),
    c('month_end', sinceClose == null ? 'warn' : sinceClose > 45 ? 'warn' : 'ok', sinceClose, 'warn when the last close is over 45 days old', sinceClose == null ? 'No period has been closed yet.' : `Last close ${sinceClose} day(s) ago (through ${d.locked_through}).`),
    c('ai_errors', aiRate > 20 && ai.calls >= 10 ? 'warn' : 'ok', aiRate, 'warn when > 20% of today’s model calls fail', `${ai.calls} model call(s) today, ${aiRate}% failed (the rules answer when a model fails).`),
  ];
  const status = checks.some((x) => x.status === 'fail') ? 'fail' : checks.some((x) => x.status === 'warn') ? 'warn' : 'ok';
  return { status, checks, at: new Date().toISOString() };
}

/** Alerts worth sending (fail always; warn for the feed and the outbox), at most once a day per check. */
export const alertable = (checks: OpsCheck[]) => checks.filter((c) => c.status === 'fail' || (c.status === 'warn' && ['pos_feed', 'outbox_backlog', 'outbox_failing'].includes(c.id)));
