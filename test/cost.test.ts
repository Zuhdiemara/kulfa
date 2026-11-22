// The cost engine: formulas on a hand-made case, then reconciliation on the full fictional dataset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breakEven, costRun, drivers, groupRun, unitCosts } from '../src/cost.ts';
import { duplicateProposals } from '../src/matching.ts';
import { DEFAULT_POLICY } from '../src/seed.ts';
import type { Data } from '../src/types.ts';
import { data, near } from './helpers.ts';

/** A tiny world: one branch, one item, one dish, numbers you can check by hand. */
function tiny(): Data {
  const P = structuredClone(DEFAULT_POLICY); P.targets = { BR: 25 };
  return {
    today: '2026-03-11', period_from: '2026-03-01', period_to: '2026-03-10',
    locations: [{ id: 'BR', kind: 'branch', name_en: 'Branch', name_ar: 'فرع' }, { id: 'WH', kind: 'warehouse', name_en: 'WH', name_ar: 'م' }], users: [], suppliers: [{ id: 'S', name_en: 'S', name_ar: 'S', terms: 'credit', lead_days: 1, vat_registered: true, active: true }],
    items: [{ id: 'CHEESE', name_en: 'Cheese', name_ar: 'جبن', category: 'dairy', base_unit: 'kg', kind: 'raw', status: 'active', pack_size: 1, moq: 0, food: true },
            { id: 'BOX', name_en: 'Box', name_ar: 'علبة', category: 'packaging', base_unit: 'pcs', kind: 'raw', status: 'active', pack_size: 1, moq: 0, food: false }],
    supplierItems: [], merges: [], menu: [{ id: 'PIZZA', name_en: 'Pizza', name_ar: 'بيتزا', price: 46, category: 'pizza' }],
    prices: [{ id: 'p0', item_id: 'CHEESE', supplier_id: 'S', price_base: 30, qty_base: 0, effective: '2026-02-20' }, { id: 'p1', item_id: 'CHEESE', supplier_id: 'S', price_base: 40, qty_base: 10, effective: '2026-03-05' },
             { id: 'p2', item_id: 'BOX', supplier_id: 'S', price_base: 1, qty_base: 0, effective: '2026-02-20' }],
    recipes: [{ id: 'R', kind: 'menu', menu_item_id: 'PIZZA', name_en: 'Pizza', versions: [{ id: 'R1', recipe_id: 'R', version: 1, effective_from: '2026-01-01', yield_pct: 100, output_qty: 1, lines: [{ item_id: 'CHEESE', qty_base: 0.2 }, { item_id: 'BOX', qty_base: 1 }] }] }],
    movements: [
      { id: 'm1', type: 'transfer_receipt', item_id: 'CHEESE', qty_base: 10, from_loc: 'WH', to_loc: 'BR', event_at: '2026-03-05T09:00:00', recorded_at: '2026-03-05T09:00:00', actor: 'x', idem_key: 'm1' },
      { id: 'm2', type: 'waste', item_id: 'CHEESE', qty_base: 1, from_loc: 'BR', event_at: '2026-03-06T22:00:00', recorded_at: '2026-03-06T22:00:00', actor: 'x', idem_key: 'm2' },
      { id: 'm3', type: 'transfer_receipt', item_id: 'CHEESE', qty_base: 99, from_loc: 'WH', to_loc: 'BR', event_at: '2026-03-11T09:00:00', recorded_at: '2026-03-11T09:00:00', actor: 'x', idem_key: 'm3' }, // after the period
      { id: 'm4', type: 'transfer_receipt', item_id: 'BOX', qty_base: 40, from_loc: 'WH', to_loc: 'BR', event_at: '2026-03-05T09:00:00', recorded_at: '2026-03-05T09:00:00', actor: 'x', idem_key: 'm4' },
    ],
    transfers: [],
    sales: [{ location_id: 'BR', sale_date: '2026-03-03', menu_item_id: 'PIZZA', qty: 30, gross: 1380, discount: 0, vat: 180, net: 1200, flag: 'normal' },
            { location_id: 'BR', sale_date: '2026-03-04', menu_item_id: 'PIZZA', qty: 5, gross: 0, discount: 0, vat: 0, net: 0, flag: 'staff_meal' }],
    counts: [{ id: 'o', location_id: 'BR', count_date: '2026-03-01', kind: 'opening', status: 'approved', lines: { CHEESE: 5, BOX: 0 } },
             { id: 'c', location_id: 'BR', count_date: '2026-03-10', kind: 'closing', status: 'approved', lines: { CHEESE: 6, BOX: 5 } }],
    waste: [], batches: [], invoices: [], orders: [], policy: P, quotes: [], posEvents: [], plannedEvents: [], portionChecks: [],
  };
}

test('Actual = opening + in − out − closing; theoretical = sales × recipe; period cut-off respected', () => {
  const r = costRun(tiny(), 'BR');
  const c = r.lines.find((l) => l.item_id === 'CHEESE')!;
  assert.equal(c.actual_qty, 9); // 5 + 10 − 6 (the receipt on 03-11 is outside the period)
  assert.equal(c.theo_qty, 7); // (30 sold + 5 staff meals) × 0.2
  assert.equal(c.waste_qty, 1);
  // Weighted average: (5 kg × 30 + 10 kg × 40) / 15 kg = 36.667
  assert.ok(near(c.unit_cost!, 36.667, 0.001));
  assert.ok(near(c.actual_value, 330, 0.01)); assert.ok(near(c.theo_value, 256.67, 0.01));
  assert.ok(near(c.unexplained_value, c.variance_value - c.waste_value, 0.01));
  assert.equal(r.net_sales, 1200); // staff meals carry no sales value
  assert.ok(near(r.totals.actual_pct!, 27.5)); // 330 / 1200; packaging excluded
  assert.equal(r.totals.target_pct, 25);
  assert.equal(r.complete, true);
});

test('Policies change the result and are stated: valuation, staff meals, packaging', () => {
  const d = tiny(); d.policy.valuation = 'latest_price';
  assert.equal(unitCosts(d, d.period_from, d.period_to, 'latest_price').CHEESE, 40);
  assert.match(costRun(d, 'BR').method.label, /Latest approved purchase price/);
  d.policy.staff_meals = 'excluded';
  assert.equal(costRun(d, 'BR').lines.find((l) => l.item_id === 'CHEESE')!.theo_qty, 6);
  const e = tiny(); e.policy.packaging_in_food_cost = true;
  assert.ok(costRun(e, 'BR').totals.actual_value > costRun(tiny(), 'BR').totals.actual_value); // 35 boxes now count
});

test('Missing counts make the result incomplete and low-confidence instead of a false number', () => {
  const d = tiny(); d.counts = d.counts.filter((k) => k.kind !== 'closing');
  const r = costRun(d, 'BR');
  assert.equal(r.complete, false); assert.equal(r.confidence, 'low'); assert.equal(r.totals.actual_pct, null);
  assert.ok(r.gaps.some((g) => g.code === 'no_closing_count'));
});

test('Sales without a recipe are reported, not silently ignored', () => {
  const d = tiny(); d.menu.push({ id: 'EVT', name_en: 'Party tray', name_ar: 'صينية', price: 400, category: 'events' });
  d.sales.push({ location_id: 'BR', sale_date: '2026-03-07', menu_item_id: 'EVT', qty: 1, gross: 460, discount: 0, vat: 60, net: 400, flag: 'normal' });
  const r = costRun(d, 'BR');
  assert.equal(r.uncovered[0].menu_item_id, 'EVT'); assert.equal(r.sales.uncovered_net, 400);
  assert.ok(r.gaps.some((g) => g.code === 'uncovered_sales'));
});

test('Break-even needs approved inputs; without them it names what is missing', () => {
  const d = tiny(); const r = costRun(d, 'BR');
  const no = breakEven(d, r); assert.equal(no.available, false); assert.equal((no as any).missing.length, 2);
  d.policy.fixed_costs = { BR: 20000 }; d.policy.other_variable_pct = { BR: 12.5 };
  const yes = breakEven(d, costRun(d, 'BR')) as any;
  assert.equal(yes.available, true);
  assert.ok(near(yes.break_even_monthly, 20000 / (1 - 0.275 - 0.125), 0.5));
});

test('Seeded data: Branch A is over target, mainly from usage above recipes, and the engine finds the planted drivers', () => {
  const d = data(), r = costRun(d, 'B1');
  assert.ok(r.totals.gap_to_target_pts! > 2, `gap ${r.totals.gap_to_target_pts}`);
  assert.ok(r.totals.variance_pts! > 2);
  const top = drivers(d, r, 5).map((x) => x.item_id);
  for (const id of ['P-CHKCOOK', 'I-MOZ', 'I-BEEF']) assert.ok(top.includes(id), `${id} in ${top}`);
  assert.ok(r.gaps.some((g) => g.code === 'uncovered_sales'));
});

test('Group consolidation: internal transfers and kitchen production are not double-counted', () => {
  const d = data(), g = groupRun(d);
  const sum = g.runs.reduce((s, r) => s + r.totals.variance_value, 0);
  assert.ok(near(g.variance_value, sum, 1), `group ${g.variance_value} vs locations ${sum}`);
  const naive = g.runs.reduce((s, r) => s + r.totals.actual_value, 0);
  assert.ok(naive > g.actual_value * 1.3, 'adding location totals would double-count the kitchen');
});

test('A duplicate item code splits usage until the merge; merging puts it back together', () => {
  const d = data(), before = costRun(d, 'B2');
  const moz = before.lines.find((l) => l.item_id === 'I-MOZ')!, moz2 = before.lines.find((l) => l.item_id === 'I-MOZ2')!;
  assert.ok(moz.variance_value < -1000 && moz2.variance_value > 1000);
  d.merges = duplicateProposals(d);
  assert.ok(before.gaps.length >= 1);
  assert.ok(costRun(d, 'B2').gaps.some((g) => g.code === 'duplicate_codes'));
  d.items = d.items.map((i) => (i.id === 'I-MOZ2' ? { ...i, status: 'merged' as const, merged_into: 'I-MOZ' } : i)); // a merge replaces the record
  d.merges = d.merges.map((m) => (m.drop_id === 'I-MOZ2' ? { ...m, status: 'approved' } : m));
  const after = costRun(d, 'B2'), merged = after.lines.find((l) => l.item_id === 'I-MOZ')!;
  assert.ok(Math.abs(merged.variance_value) < 400, `merged variance ${merged.variance_value}`);
  assert.ok(!after.lines.some((l) => l.item_id === 'I-MOZ2'));
  // Quantities are conserved; values move slightly because the combined code is valued at one weighted average.
  assert.ok(Math.abs(merged.actual_qty - (moz.actual_qty + moz2.actual_qty)) < 0.01 && Math.abs(merged.theo_qty - (moz.theo_qty + moz2.theo_qty)) < 0.01);
  assert.ok(Math.abs(after.totals.actual_value - before.totals.actual_value) < before.totals.actual_value * 0.01);
});

test('The kitchen shows a yield problem on chicken (more raw chicken used than its recipe)', () => {
  const r = costRun(data(), 'CK');
  assert.equal(r.lines[0].item_id, 'I-CHK');
  assert.ok(r.lines[0].variance_value > 1000);
});
