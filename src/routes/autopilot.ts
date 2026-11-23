// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { KINDS, runStage, STAGES, visibleTo, type Stage } from '../ai/autopilot.ts';
import { require, separate } from '../auth.ts';
import { postingFor, validate } from '../invoice.ts';
import { audit, now, putAlert, putInvoice, putMovement, putOutbox, putPrice, putTransfer } from '../store.ts';
import { act } from '../transfers.ts';
import { drainOutbox } from '../integrations.ts';
import { body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function autopilotRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Autopilot: the day's prepared tasks, per role -------------------------------------------------------------------
  if (p === '/api/autopilot/status') {
    const runs = (await db.prepare('SELECT stage, tasks, ms, at FROM autopilot_runs WHERE sb = ? AND day = ?').bind(S, d.today).all<any>()).results;
    return ok({ day: d.today, stages: STAGES, done: runs, kinds: KINDS, switches: d.policy.autopilot || {} });
  }
  if (p === '/api/autopilot/run' && M === 'POST') {
    const stage = String((await body(req)).stage) as Stage;
    if (!STAGES.includes(stage)) return bad('Unknown stage');
    const t0 = Date.now(), tasks = runStage(d, stage);
    // Stale tasks of this stage from earlier runs today are closed when their condition is gone (e.g. a delivery was confirmed).
    const kinds = KINDS.filter((k) => k.stage === stage).map((k) => k.kind);
    const prev = (await db.prepare(`SELECT id FROM tasks WHERE sb = ? AND day = ? AND status = 'open' AND kind IN (${kinds.map(() => '?').join(',')})`).bind(S, d.today, ...kinds).all<any>()).results.map((r) => r.id);
    const now2 = new Set(tasks.map((t) => t.id));
    await db.batch([...tasks.map((t) => db.prepare('INSERT INTO tasks (sb, id, day, kind, payload, status, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (sb, id) DO UPDATE SET payload = excluded.payload').bind(S, t.id, d.today, t.kind, JSON.stringify(t), 'open', at)),
      ...prev.filter((x) => !now2.has(x)).map((x) => db.prepare("UPDATE tasks SET status = 'resolved', done_by = 'autopilot', done_at = ? WHERE sb = ? AND id = ?").bind(at, S, x)),
      db.prepare('INSERT OR REPLACE INTO autopilot_runs (sb, day, stage, tasks, ms, at) VALUES (?,?,?,?,?,?)').bind(S, d.today, stage, tasks.length, Date.now() - t0, at)]);
    // When the whole morning run is done, tell the outside world once per day (Teams/WhatsApp via the event channels).
    const ran = await db.prepare('SELECT COUNT(DISTINCT stage) AS n FROM autopilot_runs WHERE sb = ? AND day = ?').bind(S, d.today).first<{ n: number }>();
    if ((ran?.n ?? 0) >= STAGES.length) {
      const sent = await db.prepare("SELECT 1 AS x FROM outbox_events WHERE sb = ? AND type = 'autopilot.ready' AND payload LIKE ? LIMIT 1").bind(S, `%"day":"${d.today}"%`).first();
      if (!sent) {
        const open = await db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE sb = ? AND day = ? AND status = 'open'").bind(S, d.today).first<{ n: number }>();
        await db.batch([putOutbox(db, S, 'autopilot.ready', { day: d.today, open_tasks: open?.n ?? 0, summary: `Today's tasks are ready: ${open?.n ?? 0} open`, summary_ar: `مهام اليوم جاهزة: ${open?.n ?? 0} مفتوحة` })]);
        waitUntil(drainOutbox(db, env));
      }
    }
    return ok({ stage, tasks: tasks.length, resolved: prev.filter((x) => !now2.has(x)).length });
  }
  if (p === '/api/tasks') {
    const rows = (await db.prepare('SELECT * FROM tasks WHERE sb = ? AND day = ? ORDER BY created_at').bind(S, d.today).all<any>()).results;
    const mine = rows.map((r) => ({ ...JSON.parse(r.payload), status: r.status, done_by: r.done_by, done_at: r.done_at })).filter((t) => visibleTo(t, user));
    return ok({ day: d.today, tasks: mine.sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || a.priority - b.priority) });
  }
  const taskM = p.match(/^\/api\/tasks\/(.+)\/(done|dismiss)$/);
  if (taskM && M === 'POST') {
    const tid = decodeURIComponent(taskM[1]);
    const r = await db.prepare('SELECT * FROM tasks WHERE sb = ? AND id = ?').bind(S, tid).first<any>();
    if (!r || !visibleTo(JSON.parse(r.payload), user)) return bad('No such task for you', 404);
    if (r.status !== 'open') return bad(`This task is already ${r.status}.`, 409);
    await db.batch([db.prepare('UPDATE tasks SET status = ?, done_by = ?, done_at = ? WHERE sb = ? AND id = ?').bind(taskM[2] === 'done' ? 'done' : 'dismissed', user.id, at, S, tid), audit(db, S, user, `task_${taskM[2]}`, 'task', tid)]);
    return ok({ ok: true });
  }
  // One tap: confirm that everything dispatched arrived (the receiver is still the one confirming, and it is audited).
  const raM = p.match(/^\/api\/transfers\/(TR-[A-Z0-9]+)\/receive-all$/);
  if (raM && M === 'POST') {
    const t = d.transfers.find((x) => x.id === raM[1]);
    if (!t) return bad('No such transfer', 404);
    const r = act(d, t, 'receive', user, at, { lines: t.lines.map((l) => ({ item_id: l.item_id, received: Math.round((l.qty_dispatched - l.qty_received - l.qty_damaged) * 1000) / 1000 })).filter((l) => l.received > 0), request_id: `all:${t.id}` });
    if (!r.ok) return bad(r.error, 409);
    if (!r.replay) await db.batch([...putTransfer(db, S, r.transfer), ...r.movements.map((m) => putMovement(db, S, m)), putOutbox(db, S, 'transfer.received', { transfer_id: t.id, code: t.code, to: t.to_loc, status: r.transfer.status, by: user.id, summary: `Delivery ${t.code} received`, summary_ar: `استُلم التحويل ${t.code}` }), audit(db, S, user, 'transfer_receive_all', 'transfer', t.id, { status: r.transfer.status })]);
    if (!r.replay) waitUntil(drainOutbox(db, env));
    return ok({ transfer: r.transfer });
  }
  // One tap: approve every invoice in review that passes every check with no warning, except the ones this user uploaded.
  if (p === '/api/invoices/approve-clean' && M === 'POST') {
    require(user, 'invoice_approve');
    const approved: string[] = [], skipped: { id: string; reason: string }[] = [], stmts: D1PreparedStatement[] = [];
    for (const inv of d.invoices.filter((i) => i.status === 'review')) {
      const checks = validate(d, inv).filter((c) => c.severity !== 'info');
      if (checks.length) { skipped.push({ id: inv.id, reason: checks[0].en }); continue; }
      if (separate(user.id, inv.created_by)) { skipped.push({ id: inv.id, reason: 'You uploaded it: someone else approves it.' }); continue; }
      const post = postingFor(d, inv, user.id, at);
      inv.status = 'approved'; inv.approved_by = user.id; inv.approved_at = at;
      d.prices.push(...post.prices); d.movements.push(...post.movements);
      stmts.push(...putInvoice(db, S, inv), ...post.movements.map((m) => putMovement(db, S, m)), ...post.prices.map((x) => putPrice(db, S, x)),
        ...post.alerts.map((a) => putAlert(db, S, { kind: a.kind, item_id: a.item_id, location_id: inv.location_id, severity: a.severity, detail: a.detail })), audit(db, S, user, 'invoice_approved', 'invoice', inv.id, { batch: true, movements: post.movements.length }));
      approved.push(inv.id);
    }
    if (stmts.length) await db.batch(stmts);
    return ok({ approved, skipped });
  }

  return null;
}
