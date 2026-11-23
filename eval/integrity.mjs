// Integrity checks (assessment Phase 1): concurrent approvals, idempotency keys, receipt codes, stale versions.
// Usage: node eval/integrity.mjs [base-url]
import { client, ok, runner } from './lib.mjs';
const BASE = process.argv[2] || 'http://127.0.0.1:8812';
const { raw, call, as } = client(BASE), { step, done } = runner();
const pos = async (loc, item) => (await call(`/api/inventory?loc=${loc}`)).rows.find((r) => r.item_id === item) || { on_hand: 0 };
await call('/api/sandbox/new', { user: 'U-WH' });

await step('I-1. Five approvals of the same invoice at the same moment: one wins, the others get 409, stock posts once', async () => {
  await as('U-WH');
  const inv = (await call('/api/invoices/upload', { sample: 'dairy' })).invoice;
  await as('U-CC');
  const before = await pos('WH', 'I-MOZ');
  const rs = await Promise.all(Array.from({ length: 5 }, () => raw(`/api/invoices/${inv.id}/approve`, {})));
  const st = rs.map((r) => r.status).sort();
  ok(st.filter((x) => x === 200).length === 1 && st.filter((x) => x === 409).length === 4, `exactly one of five wins (${st})`);
  const after = await pos('WH', 'I-MOZ');
  ok(Math.abs(after.on_hand - before.on_hand - 36) < 0.01, `MOZ +36 exactly once (${before.on_hand} → ${after.on_hand})`);
});
let tr;
await step('I-2. Idempotency-Key: a retried request returns the first response and creates nothing new', async () => {
  await as('U-BM1');
  const body = { from_loc: 'WH', to_loc: 'B1', lines: [{ item_id: 'I-MOZ', qty: 3 }] };
  const key = { 'idempotency-key': `itest-${Date.now()}` };
  const a = await raw('/api/transfers', body, key), b = await raw('/api/transfers', body, key);
  ok(a.status === 200 && b.status === 200, `statuses ${a.status} ${b.status}`);
  ok(a.json.transfer.id === b.json.transfer.id, 'same transfer id');
  ok(b.headers.get('idempotent-replay') === 'true', 'replay header');
  const list = await call('/api/transfers');
  ok([...list.open, ...list.recent].filter((t) => t.id === a.json.transfer.id).length === 1, 'one transfer');
  tr = a.json.transfer;
  const bad = await raw('/api/transfers', body, { 'idempotency-key': 'x' });
  ok(bad.status === 400, `short key refused (${bad.status})`);
});
await step('I-3. Receipt codes are K + 6 unambiguous characters, unique, and the scan lookup finds them', async () => {
  ok(/^K[ACDEFGHJKMNPQRTUVWXY34679]{6}$/.test(tr.code), `code ${tr.code}`);
  const r = await call(`/api/transfers/code/${tr.code}`);
  ok(r.id === tr.id, 'lookup');
});
await step('I-4. A stale version from another session is refused with 409 and changes nothing', async () => {
  await as('U-WH');
  const r = await raw(`/api/transfers/${tr.id}/approve`, { version: 999 });
  ok(r.status === 409, `status ${r.status}`);
  const l2 = await call('/api/transfers'), t = [...l2.open, ...l2.recent].find((x) => x.id === tr.id);
  ok(t.status === 'submitted', `still submitted (${t.status})`);
  await call(`/api/transfers/${tr.id}/approve`, { version: t.version });
});
await step('I-5. AI usage per company: the report shows the limits; a zero daily limit makes the AI test answer with rules', async () => {
  await as('U-CC');
  const before = await call('/api/platform/ai-usage');
  ok(before.limits && typeof before.limits.daily_calls === 'number', 'limits shown');
  await call('/api/platform/ai-limits', { daily_calls: 0, monthly_usd: 25 });
  const after = await call('/api/platform/ai-usage');
  ok(after.limits.daily_calls === 0 && after.limits.monthly_usd === 25, JSON.stringify(after.limits));
  const t = await call('/api/platform/test/llm', {});
  ok(t.ok === false && /cap|limit/i.test(t.detail), t.detail);
  await call('/api/platform/ai-limits', { daily_calls: -1 }, 400);
  await as('U-DRV'); await call('/api/platform/ai-limits', { daily_calls: 5 }, 403);
});
done();
