// POS connector: the 9 AM cut-off on POS orders (journey step 1) and the documents sent to the POS (wish 5, challenge 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base } from '../src/seed.ts';
import { countDoc, purchaseDoc, validatePosOrders } from '../src/posconnector.ts';

const d = base('2026-11-24');
const order = (at: string, extra = {}) => ({ external_id: `X-${at}`, location_id: 'B1', ordered_at: at, lines: [{ item_id: 'I-BUN', qty: 10 }], ...extra });

test('POS orders: overnight and before 09:00 are on time; daytime after 09:00 is late and moves to tomorrow; urgent stays today', () => {
  const v = validatePosOrders(d, [order('2026-11-23T22:40'), order('2026-11-24T08:59'), order('2026-11-24T10:05'), order('2026-11-24T11:30', { urgent: true })]);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.ok.map((o) => [o.for_date, o.late]), [['2026-11-24', false], ['2026-11-24', false], ['2026-11-25', true], ['2026-11-24', true]]);
});

test('POS orders: unknown branch, missing time and inactive items are refused with their position', () => {
  const v = validatePosOrders(d, [order('2026-11-24T07:00', { location_id: 'XX' }), order('nope'), order('2026-11-24T07:00', { lines: [{ item_id: 'I-ICEB', qty: 1 }] })]);
  assert.equal(v.ok.length, 0); assert.equal(v.errors.length, 3); assert.match(v.errors[0], /order 1/);
});

test('Documents for the POS: purchases in base units at unit cost; counts per item', () => {
  const inv = structuredClone(d.invoices[0]);
  const doc = purchaseDoc(d, inv);
  assert.equal(doc.document, 'purchase'); assert.equal(doc.lines.length, inv.lines.filter((l) => l.item_id).length);
  const l0 = inv.lines[0], f = l0.factor || 1;
  assert.equal(doc.lines[0].qty, Math.round((l0.qty || 0) * f * 1000) / 1000);
  const c = countDoc(d, { id: 'CNT-1', location_id: 'B1', count_date: '2026-11-24', kind: 'closing' }, [{ item_id: 'I-TOM', qty_base: 4.5 }]);
  assert.deepEqual(c.lines[0], { item_code: 'I-TOM', name: 'Tomatoes', qty: 4.5, unit: 'kg' });
});
