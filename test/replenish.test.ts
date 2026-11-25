// Automatic transfer orders, the shortfall to purchasing and items to close (the client's wish 6, journey step 2.1,
// challenge 7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base } from '../src/seed.ts';
import { positions } from '../src/ledger.ts';
import { itemsToClose, transferPlan, transferShortfall } from '../src/replenish.ts';

const d = base('2026-11-24');

test('Transfer plan: sites get raw items from the warehouse and kitchen items from the kitchen; never vegetables', () => {
  const plan = transferPlan(d);
  assert.ok(plan.plans.length >= 3);
  for (const s of plan.plans) for (const l of s.lines) {
    const it = d.items.find((i) => i.id === l.item_id)!;
    assert.equal(s.from_loc, it.kind === 'prep' ? 'CK' : 'WH', `${l.item_id} comes from the right place`);
    assert.notEqual(it.category, 'vegetables', 'vegetables are bought direct, never transferred');
    assert.ok(l.need > 0 && l.from_stock >= 0 && l.shortfall >= 0);
    assert.ok(Math.abs(l.from_stock + l.shortfall - l.need) < 0.01, 'need = from stock + shortfall');
  }
});

test('Transfer plan: warehouse stock is shared out once across all sites (no two sites count on the same stock)', () => {
  const plan = transferPlan(d), pos = positions(d);
  const given: Record<string, number> = {};
  for (const s of plan.plans) for (const l of s.lines) given[`${s.from_loc}|${l.item_id}`] = (given[`${s.from_loc}|${l.item_id}`] || 0) + l.from_stock;
  for (const [k, q] of Object.entries(given)) {
    const [loc, item] = k.split('|');
    const avail = Math.max(0, pos.find((p) => p.location === loc && p.item_id === item)?.available ?? 0);
    assert.ok(q <= avail + 0.001, `${k}: planned ${q} ≤ available ${avail}`);
  }
});

test('Transfer plan: meat is covered for more days than other items; shortfalls go to the usual supplier', () => {
  const plan = transferPlan(d);
  const beef = plan.plans.flatMap((s) => s.lines).find((l) => l.item_id === 'I-BEEF'), buns = plan.plans.flatMap((s) => s.lines).find((l) => l.item_id === 'I-BUN');
  if (beef) assert.equal(beef.cover_days, 3);
  if (buns) assert.equal(buns.cover_days, 1);
  for (const s of plan.shortfall) assert.equal(s.supplier_id, d.items.find((i) => i.id === s.item_id)!.default_supplier);
});

test('Shortfall of a partly picked transfer: only raw items, only what was not picked', () => {
  const t = structuredClone(d.transfers[0]);
  t.id = 'TR-TEST1'; t.status = 'allocated';
  t.lines = [{ item_id: 'I-BEEF', qty_requested: 10, qty_allocated: 4, qty_dispatched: 0, qty_received: 0, qty_damaged: 0 }, { item_id: 'P-TSAUCE', qty_requested: 3, qty_allocated: 1, qty_dispatched: 0, qty_received: 0, qty_damaged: 0 }];
  const dd = { ...d, transfers: [...d.transfers, t] };
  const s = transferShortfall(dd, 'TR-TEST1');
  assert.deepEqual(s.map((x) => [x.item_id, x.qty, x.supplier_id]), [['I-BEEF', 6, 'S-MEAT']]);
});

test('Items to close: unused duplicate codes are proposed; items in recipes or with supplier mappings never are', () => {
  const ids = itemsToClose(d).map((x) => x.item_id);
  assert.ok(ids.includes('I-TOM2') && ids.includes('I-CHK2'));
  for (const id of ['I-MOZ', 'I-TOM', 'I-CHK', 'I-BEEF']) assert.ok(!ids.includes(id), `${id} stays`);
});
