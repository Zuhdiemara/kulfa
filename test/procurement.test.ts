// Purchasing rules without a database: order life, receipt tolerance, three-way match, returns and balances.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balances, draftPo, draftReturn, poAct, returnAct, threeWay } from '../src/procurement.ts';
import { data } from './helpers.ts';

const U = (id: string, role: any, locations = ['*']) => ({ id, name: id, role, locations });
const at = '2026-11-23T09:00:00';

test('Order life: draft → approved (not by its creator) → sent → supplier confirms → received in parts → closed short', () => {
  const d = data(), wh = U('U-WH', 'warehouse', ['WH']), proc = U('U-PROC', 'procurement');
  const r = draftPo(d, { supplier_id: 'S-DAIRY', location_id: 'WH', lines: [{ item_id: 'I-MOZ', qty: 10 }] }, wh, at, 'PO-T1');
  assert.ok(r.ok); let po = (r as any).po;
  assert.equal((poAct(d, po, 'approve', wh, at) as any).status, 403, 'creator cannot approve');
  po = (poAct(d, po, 'approve', proc, at) as any).po; assert.equal(po.status, 'approved');
  assert.equal((poAct(d, po, 'supplier_confirm', null, at) as any).status, 409, 'not sent yet');
  po = (poAct(d, po, 'send', proc, at) as any).po;
  assert.equal((poAct(d, po, 'supplier_confirm', proc, at) as any).status, 403, 'only the supplier link confirms');
  po = (poAct(d, po, 'supplier_confirm', null, at, { lines: [{ item_id: 'I-MOZ', qty: 8 }] }) as any).po;
  assert.equal(po.lines[0].qty_confirmed, 8);
  assert.equal((poAct(d, po, 'receive', wh, at, { grn_id: 'G1', lines: [{ item_id: 'I-MOZ', received: 12 }] }) as any).status, 409, 'over 10% more than ordered');
  const rec = poAct(d, po, 'receive', wh, at, { grn_id: 'G1', lines: [{ item_id: 'I-MOZ', received: 6, damaged: 1 }] }) as any;
  assert.equal(rec.po.status, 'partially_received'); assert.equal(rec.movements[0].qty_base, 5); assert.equal(rec.movements[0].unit_cost, po.lines[0].unit_cost);
  assert.equal((poAct(d, rec.po, 'cancel', proc, at) as any).status, 409, 'cannot cancel after a receipt');
  assert.equal((poAct(d, rec.po, 'close', proc, at) as any).status, 400, 'closing short needs a reason');
  assert.equal((poAct(d, rec.po, 'close', proc, at, { reason: 'Supplier out of stock' }) as any).po.status, 'closed');
});

test('Draft rules: active supplier, direct delivery only for direct suppliers, prices known or entered, no duplicate lines', () => {
  const d = data(), proc = U('U-PROC', 'procurement');
  assert.match((draftPo(d, { supplier_id: 'S-DAIRY', location_id: 'B1', lines: [{ item_id: 'I-MOZ', qty: 1 }] }, proc, at, 'X') as any).error, /directly/);
  assert.ok(draftPo(d, { supplier_id: 'S-VEG', location_id: 'B1', lines: [{ item_id: d.items.find((i) => i.default_supplier === 'S-VEG')!.id, qty: 3 }] }, proc, at, 'X').ok);
  assert.match((draftPo(d, { supplier_id: 'S-DAIRY', location_id: 'WH', lines: [{ item_id: 'I-MOZ', qty: 1 }, { item_id: 'I-MOZ', qty: 2 }] }, proc, at, 'X') as any).error, /twice/);
  assert.match((draftPo(d, { supplier_id: 'S-DAIRY', location_id: 'WH', lines: [] }, proc, at, 'X') as any).error, /at least one/);
  assert.match((draftPo(d, { supplier_id: 'S-DAIRY', location_id: 'WH', lines: [{ item_id: 'I-MOZ', qty: 1 }] }, U('U-DRV', 'driver'), at, 'X') as any).error, /role/);
});

test('Three-way match: supplier must match, invoiced ≤ received (2% tolerance), price differences flagged', () => {
  const d = data();
  d.orders.push({ id: 'PO-M', supplier_id: 'S-DAIRY', location_id: 'WH', status: 'partially_received', total: 320, created_by: 'U-WH', created_at: at, lines: [{ item_id: 'I-MOZ', qty_base: 10, unit_cost: 32, qty_received: 6 }] });
  d.receipts = [{ id: 'G', po_id: 'PO-M', location_id: 'WH', received_by: 'U-WH', received_at: at, lines: [{ item_id: 'I-MOZ', qty_received: 6, qty_damaged: 0 }] }];
  const inv: any = { id: 'INV-X', po_id: 'PO-M', supplier_id: 'S-DAIRY', location_id: 'WH', status: 'review', lines: [{ line_no: 1, item_id: 'I-MOZ', qty: 6, factor: 1, unit_price: 40, flags: [] }] };
  let c = threeWay(d, inv);
  assert.ok(!c.some((x) => x.severity === 'block')); assert.ok(c.some((x) => x.code === 'po_price'));
  inv.lines[0].qty = 7; c = threeWay(d, inv); assert.ok(c.some((x) => x.code === 'po_over_invoiced'));
  inv.supplier_id = 'S-MEAT'; c = threeWay(d, inv); assert.ok(c.some((x) => x.code === 'po_supplier'));
  assert.deepEqual(threeWay(d, { ...inv, po_id: null }), []);
});

test('Returns and balances: returns need stock and a second person; credit notes and payments reduce what is owed', () => {
  const d = data(), bm = U('U-BM1', 'branch_manager', ['B1']), proc = U('U-PROC', 'procurement'), cc = U('U-CC', 'cost_controller');
  const r = draftReturn(d, { supplier_id: 'S-DAIRY', location_id: 'B1', reason: 'Damaged', lines: [{ item_id: 'I-MOZ', qty: 0.5 }] }, bm, at, 'RT-1') as any;
  assert.ok(r.ok, r.error);
  assert.equal((returnAct(d, r.ret, 'approve', bm, at) as any).status, 403);
  const a = returnAct(d, r.ret, 'approve', proc, at) as any; assert.equal(a.movements[0].type, 'return_to_supplier');
  assert.equal((returnAct(d, a.ret, 'credit', cc, at, { credit_note_no: 'CN', amount: a.ret.total * 5 + 10 }) as any).status, 409, 'credit far above the value');
  assert.equal((returnAct(d, a.ret, 'credit', cc, at, { credit_note_no: 'CN', amount: a.ret.total }) as any).ret.status, 'credited');
  const sup = d.suppliers.find((s) => s.id === 'S-DAIRY')!; sup.credit_limit = 1000;
  const b = balances(d, { invoiced_before: { 'S-DAIRY': 200 }, paid: { 'S-DAIRY': 150 }, credited: { 'S-DAIRY': 20 } }).find((x) => x.supplier_id === 'S-DAIRY')!;
  const inv = d.invoices.filter((i) => i.supplier_id === 'S-DAIRY' && i.status === 'approved').reduce((x, i) => x + (i.total || 0), 0);
  assert.equal(b.balance, Math.round((200 + inv - 150 - 20) * 100) / 100);
  assert.equal(b.headroom, Math.round((1000 - b.balance - b.open_orders) * 100) / 100);
});
