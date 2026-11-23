// Purchasing (assessment F-3, F-4, F-5): order → supplier confirmation → goods receipt → three-way match;
// supplier master, balances and payments; returns with credit notes. Usage: node eval/procurement.mjs [base-url]
import { client, ok, runner } from './lib.mjs';
const BASE = process.argv[2] || 'http://127.0.0.1:8812';
const { raw, call, as } = client(BASE), { step, done } = runner();
const pos = async (loc, item) => (await call(`/api/inventory?loc=${loc}`)).rows.find((r) => r.item_id === item)?.on_hand || 0;
await call('/api/sandbox/new', { user: 'U-WH' });
let po, link, inv;

await step('O-1. The warehouse drafts an order (price from the last purchase); it cannot approve its own; purchasing approves', async () => {
  await as('U-WH');
  po = (await call('/api/purchase-orders', { supplier_id: 'S-DAIRY', location_id: 'WH', lines: [{ item_id: 'I-MOZ', qty: 20 }] })).order;
  ok(po.status === 'draft' && po.lines[0].unit_cost > 0 && po.total > 0, 'draft with a price');
  ok((await raw('/api/purchase-orders', { supplier_id: 'S-VEG', location_id: 'B1', lines: [{ item_id: 'I-MOZ', qty: 1 }] })).status === 403, 'a location outside the role is refused');
  ok((await raw(`/api/purchase-orders/${po.id}/approve`, {})).status === 403, 'no self-approval');
  await as('U-PROC');
  po = (await call(`/api/purchase-orders/${po.id}/approve`, {})).order;
  ok(po.status === 'approved' && po.approved_by === 'U-PROC', 'approved');
});
await step('O-2. Sent to the supplier with a signed link; the supplier confirms what it can deliver; a second answer is refused', async () => {
  const r = await call(`/api/purchase-orders/${po.id}/send`, {});
  link = r.supplier_link; ok(link && link.includes('/supplier.html#t='), 'link');
  const t = decodeURIComponent(link.split('#t=')[1]);
  const view = await fetch(`${BASE}/api/supplier/order`, { headers: { 'x-supplier-token': t } }).then((x) => x.json());
  ok(view.order.id === po.id && view.can_answer, 'supplier sees the order');
  ok(!('created_by' in view.order) && !JSON.stringify(view).includes('U-PROC'), 'no internal user data in the supplier view');
  const a = await fetch(`${BASE}/api/supplier/order`, { method: 'POST', headers: { 'x-supplier-token': t, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'confirm', lines: [{ item_id: 'I-MOZ', qty: 18 }], delivery_date: '2026-11-25', note: 'Two kg short this week' }) }).then((x) => x.json());
  ok(a.order.status === 'confirmed' && a.order.lines[0].qty_confirmed === 18, 'confirmed with 18');
  const b = await fetch(`${BASE}/api/supplier/order`, { method: 'POST', headers: { 'x-supplier-token': t, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'decline' }) });
  ok(b.status === 409, `second answer refused (${b.status})`);
  const bad = await fetch(`${BASE}/api/supplier/order`, { headers: { 'x-supplier-token': t.slice(0, -2) + 'xx' } });
  ok(bad.status === 401, 'a tampered link is refused');
});
await step('O-3. Goods receipt: only accepted goods enter stock at the order cost; over-delivery is refused; partial stays open', async () => {
  await as('U-WH');
  const before = await pos('WH', 'I-MOZ');
  ok((await raw(`/api/purchase-orders/${po.id}/receive`, { lines: [{ item_id: 'I-MOZ', received: 50 }] })).status === 409, 'over-delivery refused');
  const r = await call(`/api/purchase-orders/${po.id}/receive`, { lines: [{ item_id: 'I-MOZ', received: 18, damaged: 1 }] });
  ok(r.order.status === 'partially_received' && r.warning, 'partial with a damage warning');
  const after = await pos('WH', 'I-MOZ');
  ok(Math.abs(after - before - 17) < 0.01, `+17 accepted (${before} → ${after})`);
  await as('U-BM1'); ok((await raw(`/api/purchase-orders/${po.id}/receive`, { lines: [{ item_id: 'I-MOZ', received: 1 }] })).status !== 200, 'a branch cannot receive a warehouse order');
});
await step('O-4. Three-way match: invoicing more than received blocks; a matched invoice adds the price, not the stock again', async () => {
  await as('U-WH');
  inv = (await call('/api/invoices/upload', { sample: 'dairy' })).invoice;
  const moz = inv.lines.find((l) => l.item_id === 'I-MOZ');
  await as('U-CC');
  await call(`/api/invoices/${inv.id}/edit`, { field: 'po_id', value: po.id });
  const j = await call(`/api/invoices/${inv.id}`);
  ok(j.checks.some((c) => c.code === 'po_over_invoiced' && c.severity === 'block'), 'over-invoiced blocks');
  ok(j.checks.some((c) => c.code === 'po_extra_item'), 'items not on the order are flagged');
  // A second order that matches the invoice exactly: receive everything, then approve the invoice.
  await as('U-WH');
  const lines = inv.lines.filter((l) => l.item_id).map((l) => ({ item_id: l.item_id, qty: l.qty * l.factor, unit_cost: l.unit_price / l.factor }));
  let po2 = (await call('/api/purchase-orders', { supplier_id: 'S-DAIRY', location_id: 'WH', lines })).order;
  await as('U-PROC'); po2 = (await call(`/api/purchase-orders/${po2.id}/approve`, {})).order; await call(`/api/purchase-orders/${po2.id}/send`, {});
  await as('U-WH'); await call(`/api/purchase-orders/${po2.id}/receive`, { lines: lines.map((l) => ({ item_id: l.item_id, received: l.qty })) });
  const before = await pos('WH', 'I-MOZ');
  await as('U-CC');
  await call(`/api/invoices/${inv.id}/edit`, { field: 'po_id', value: po2.id });
  const j2 = await call(`/api/invoices/${inv.id}`);
  ok(!j2.checks.some((c) => c.severity === 'block'), `no blocking checks (${j2.checks.filter((c) => c.severity === 'block').map((c) => c.code)})`);
  const a = await call(`/api/invoices/${inv.id}/approve`, {});
  ok(a.posted === 0, `no stock posted twice (${a.posted})`);
  ok(Math.abs((await pos('WH', 'I-MOZ')) - before) < 0.01, 'stock unchanged by the matched invoice');
  ok(moz, 'sample has mozzarella');
});
await step('O-5. Supplier master: validated fields; balance = approved invoices − payments; credit headroom guards approvals', async () => {
  await as('U-CC');
  ok((await raw('/api/suppliers', { id: 'S-DAIRY', vat_number: '12345' })).status === 400, 'bad VAT number refused');
  await call('/api/suppliers', { id: 'S-DAIRY', payment_days: 30, credit_limit: 500, vat_number: '300000000000003', contact_name: 'Accounts', email: 'ar@example.com' });
  let s = (await call('/api/suppliers')).suppliers.find((x) => x.id === 'S-DAIRY');
  ok(s.credit_limit === 500 && s.balance > 0 && typeof s.headroom === 'number', `balance ${s.balance}, headroom ${s.headroom}`);
  await call('/api/suppliers/S-DAIRY/payments', { amount: 100, paid_on: '2026-11-20', method: 'bank_transfer', reference: 'TRX-1' });
  const s2 = (await call('/api/suppliers')).suppliers.find((x) => x.id === 'S-DAIRY');
  ok(Math.abs(s.balance - s2.balance - 100) < 0.01, 'payment reduces the balance');
  ok((await raw('/api/suppliers/S-DAIRY/payments', { amount: 5, paid_on: '2099-01-01', method: 'cash' })).status === 400, 'future payment date refused');
  await as('U-WH'); const big = (await call('/api/purchase-orders', { supplier_id: 'S-DAIRY', location_id: 'WH', lines: [{ item_id: 'I-MOZ', qty: 200 }] })).order;
  await as('U-PROC');
  ok((await raw(`/api/purchase-orders/${big.id}/approve`, {})).status === 409, 'above credit headroom needs confirmation');
  ok((await call(`/api/purchase-orders/${big.id}/approve`, { override_credit: true })).order.status === 'approved', 'approved with confirmation');
  await as('U-DRV'); ok((await raw('/api/suppliers')).status === 403, 'a driver cannot see balances');
});
await step('O-6. Returns: raised at the branch, approved by someone else (stock out), credit note recorded by finance', async () => {
  await as('U-BM1');
  const before = await pos('B1', 'I-MOZ');
  ok(before >= 1, `B1 has mozzarella (${before})`);
  const rt = (await call('/api/returns', { supplier_id: 'S-DAIRY', location_id: 'B1', reason: 'Mould on two packs', lines: [{ item_id: 'I-MOZ', qty: 1 }] })).return;
  ok((await raw(`/api/returns/${rt.id}/approve`, {})).status === 403, 'no self-approval');
  ok((await raw('/api/returns', { supplier_id: 'S-DAIRY', location_id: 'B1', reason: 'x', lines: [{ item_id: 'I-MOZ', qty: 99999 }] })).status === 400, 'cannot return more than is available');
  await as('U-PROC'); await call(`/api/returns/${rt.id}/approve`, {});
  await as('U-BM1'); ok(Math.abs(before - (await pos('B1', 'I-MOZ')) - 1) < 0.01, 'stock out on approval');
  await as('U-CC');
  const bal0 = (await call('/api/suppliers')).suppliers.find((x) => x.id === 'S-DAIRY');
  const c = await call(`/api/returns/${rt.id}/credit`, { credit_note_no: 'CN-778', amount: rt.total });
  ok(c.return.status === 'credited', 'credited');
  const bal1 = (await call('/api/suppliers')).suppliers.find((x) => x.id === 'S-DAIRY');
  ok(Math.abs(bal0.balance - bal1.balance - rt.total) < 0.02, 'credit note reduces the balance');
});
await step('O-7. Cash orders above the daily cash limit need an explicit confirmation', async () => {
  await as('U-WH');
  const cash = (await call('/api/purchase-orders', { supplier_id: 'S-BAKE', location_id: 'WH', lines: [{ item_id: 'I-BUN', qty: 50000, unit_cost: 0.9 }] })).order;
  await as('U-PROC');
  const a = await raw(`/api/purchase-orders/${cash.id}/approve`, {});
  ok(a.status === 409 && /cash limit/.test(a.json.error), `cash limit (${a.status})`);
  ok((await call(`/api/purchase-orders/${cash.id}/approve`, { override_cash: true })).order.status === 'approved', 'approved with confirmation');
});
done();
