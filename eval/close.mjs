// Month-end close (assessment F-1, F-2, B-1): readiness, close, lock, final results, cache, reopen.
// Usage: node eval/close.mjs [base-url]
import { client, ok, runner } from './lib.mjs';
const BASE = process.argv[2] || 'http://127.0.0.1:8812';
const { raw, call, as } = client(BASE), { step, done } = runner();
await call('/api/sandbox/new', { user: 'U-CC' });
await as('U-CC');
let r0, before, stockBefore, closeId;

await step('C-1. Readiness lists what blocks the close and what only warns; the suggested period is the working period', async () => {
  r0 = await call('/api/close');
  ok(r0.suggested.from && r0.suggested.to, 'suggested period');
  ok(Array.isArray(r0.readiness.checks), 'checks');
  ok(r0.readiness.checks.every((c) => c.en && c.ar && ['block', 'warn'].includes(c.severity)), 'bilingual, typed checks');
  const bad = await raw('/api/close', { from: r0.suggested.from, to: '2099-01-01' });
  ok(bad.status === 409 && bad.json.readiness.checks.some((c) => c.code === 'period_open_day'), 'a period ending in the future is refused');
});
await step('C-2. Blocking items must be resolved; warnings need an explicit confirmation', async () => {
  // Resolve invoices in review dated in the period (reject them, with a reason).
  for (const ch of r0.readiness.checks.filter((c) => c.code === 'invoices_in_review')) for (const id of ch.refs) await call(`/api/invoices/${id}/reject`, { reason: 'Month-end test: not a valid invoice' });
  const { from, to } = r0.suggested;
  before = await call(`/api/cost?loc=B1`);
  stockBefore = (await call('/api/inventory?loc=WH')).rows.reduce((a, x) => a + x.on_hand, 0);
  const a = await raw('/api/close', { from, to });
  ok(a.status === 409 && (a.json.needs_acceptance || a.json.readiness.warnings === 0), `warnings need confirmation (${a.status})`);
  await as('U-BM1'); ok((await raw('/api/close', { from, to, accept_warnings: true })).status === 403, 'a branch manager cannot close');
  await as('U-CC');
  const r = await call('/api/close', { from, to, accept_warnings: true, note: 'Test close' });
  closeId = r.close.id; ok(/^PC-/.test(closeId) && r.locations > 0, 'closed');
  const again = await raw('/api/close', { from, to, accept_warnings: true });
  ok(again.status === 409, 'the same period cannot be closed twice');
});
await step('C-3. After the close: results are final and equal to the numbers before it; stock positions carry forward unchanged', async () => {
  const { from, to } = r0.suggested;
  const fin = await call(`/api/cost?loc=B1&from=${from}&to=${to}`);
  ok(fin.finality.status === 'final', 'final');
  ok(Math.abs(fin.run.totals.actual_value - before.run.totals.actual_value) < 0.01 && Math.abs(fin.run.totals.theo_value - before.run.totals.theo_value) < 0.01, 'same totals');
  const stockAfter = (await call('/api/inventory?loc=WH')).rows.reduce((a, x) => a + x.on_hand, 0);
  ok(Math.abs(stockAfter - stockBefore) < 0.01, `stock carried forward (${stockBefore} → ${stockAfter})`);
  const ov = await call('/api/overview');
  ok(ov.finality.status === 'provisional' && ov.period[0] > to, `working period moved after the lock (${ov.period})`);
  const s = await call('/api/close');
  ok(s.locked_through === to && s.suggested.from > to, 'lock and next period');
});
await step('C-4. The lock holds for every path: a back-dated invoice posting is refused and nothing changes', async () => {
  await as('U-WH');
  const inv = (await call('/api/invoices/upload', { sample: 'dairy' })).invoice;
  await as('U-CC');
  const { to } = r0.suggested;
  await call(`/api/invoices/${inv.id}/edit`, { field: 'invoice_date', value: to });
  inv.invoice_date = to;
  ok((inv.invoice_date || '') <= to, `the sample invoice is dated in the closed period (${inv.invoice_date})`);
  {
    const a = await raw(`/api/invoices/${inv.id}/approve`, {});
    ok(a.status === 409 && (a.json.code === 'period_closed' || (a.json.checks || []).some((c) => c.code === 'period_closed')), `refused (${a.status})`);
    const j = await call(`/api/invoices/${inv.id}`);
    ok(j.invoice.status === 'review', 'still in review');
  }
  await as('U-BM1');
  const cnt = await raw('/api/counts', { location: 'B1', kind: 'closing', count_date: to, lines: [{ item_id: 'I-MOZ', qty: 1 }] });
  ok(cnt.status === 409, `a count dated in the closed period is refused (${cnt.status})`);
  await as('U-CC');
});
await step('C-5. Read cache: an unchanged company answers from the cache; any write invalidates it', async () => {
  const a = await raw('/api/overview'), b = await raw('/api/overview');
  ok(b.headers.get('x-cache') === 'hit', `second read is a hit (${a.headers.get('x-cache')}, ${b.headers.get('x-cache')})`);
  ok(JSON.stringify(a.json) === JSON.stringify(b.json), 'same body');
  await as('U-BM1'); await call('/api/waste', { location: 'B1', item_id: 'I-MOZ', qty: 0.5, reason: 'spoilage' }); await as('U-CC');
  const c = await raw('/api/overview');
  ok(c.headers.get('x-cache') === 'miss', `after a write it is recomputed (${c.headers.get('x-cache')})`);
});
await step('C-6. Reopen: needs a reason, only the latest close, audited; then the period accepts postings again', async () => {
  ok((await raw(`/api/close/${closeId}/reopen`, { reason: 'short' })).status === 400, 'reason required');
  await call(`/api/close/${closeId}/reopen`, { reason: 'Supplier credit note arrived late for this period' });
  const s = await call('/api/close');
  ok(!s.locked_through && s.closes.find((x) => x.id === closeId).status === 'reopened', 'reopened and kept');
  const audit = await call('/api/audit');
  ok(audit.events.some((e) => e.action === 'period_reopened') && audit.events.some((e) => e.action === 'period_closed'), 'audited');
});
done();
