// Forecast backtests and price what-ifs: rules only, checked on the fictional dataset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backtest, backtestSeries, itemsFor, whatIfPrice } from '../src/insights.ts';
import { answerRules, whatIfOf } from '../src/assistant.ts';
import { data } from './helpers.ts';

test('What-if questions are understood in English, Arabic and shorthand', () => {
  assert.deepEqual(whatIfOf('What if chicken prices rise by 10%?'), { phrase: 'chicken', pct: 10 });
  assert.deepEqual(whatIfOf('what happens if mozzarella goes down 5%'), { phrase: 'mozzarella', pct: -5 });
  assert.deepEqual(whatIfOf('إذا ارتفع سعر الدجاج بنسبة ١٠٪'), { phrase: 'دجاج', pct: 10 });
  assert.deepEqual(whatIfOf('beef +7.5%'), { phrase: 'beef', pct: 7.5 });
  assert.equal(whatIfOf('Why is Branch A above target?'), null);
});

test('A price rise raises food cost through the kitchen recipes; zero change changes nothing', () => {
  const d = data(), chicken = itemsFor(d, 'chicken');
  assert.ok(chicken.length >= 1, 'chicken items found');
  const up = whatIfPrice(d, chicken, 10), none = whatIfPrice(d, chicken, 0), down = whatIfPrice(d, chicken, -10);
  assert.ok(up.group.delta_month > 0 && down.group.delta_month < 0, `${up.group.delta_month} / ${down.group.delta_month}`);
  assert.equal(none.group.delta_month, 0);
  assert.ok(Math.abs(up.group.delta_month + down.group.delta_month) < 0.05 * Math.abs(up.group.delta_month) + 0.1, 'symmetric for a linear change');
  assert.ok(up.group.actual_pct_after! > up.group.actual_pct_before!);
  assert.ok(up.method.length && up.uncertainty);
});

test('The assistant answers a what-if with facts, a chart from the engine and its uncertainty', () => {
  const d = data(), ceo = { id: 'U-CEO', name: 'E', role: 'ceo' as const, locations: ['*'] };
  const a = answerRules(d, ceo, 'What if chicken prices rise by 10%?');
  assert.equal(a.intent, 'what_if'); assert.ok(a.facts.length >= 1); assert.equal(a.card?.type, 'bars'); assert.ok(a.uncertainty);
  const g = answerRules(d, ceo, 'group overview');
  assert.ok(g.card && g.card.rows.every((r) => typeof r.value === 'number'), 'group answer has a chart');
  const rcv = { id: 'U-RCV1', name: 'R', role: 'receiver' as const, locations: ['B1'] };
  assert.equal(answerRules(d, rcv, 'what if beef +10%').confidence, 'low', 'a receiver gets no scenario');
});

test('Backtest: rolling one-day-ahead errors against a naive baseline; a flat series is forecast perfectly', () => {
  const flat = Array(30).fill(5), b = backtestSeries(flat, '2026-10-01', 14);
  assert.equal(b.days, 14); assert.equal(b.wape_chosen, 0); assert.equal(b.wape_naive, 0);
  const weekly = Array.from({ length: 42 }, (_, i) => (i % 7 === 5 ? 20 : 8));
  const w = backtestSeries(weekly, '2026-10-01', 14);
  assert.ok(w.wape_chosen! < w.wape_naive!, `weekday pattern beats naive (${w.wape_chosen} < ${w.wape_naive})`);
  const d = data(), r = backtest(d, 'B1', 5, 14);
  assert.ok(r.rows.length > 0 && r.rows.every((x) => x.days > 0), 'rows for top items');
  assert.ok(r.summary.wape != null && r.method.length === 3);
});
