// Profit studio: sales, cost, waste and quality analytics, the ranked plan and the what-if.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advisor, attachGaps, branchPnl, mixShift, opportunities, priceTests, productionPlan, quality, simulate, wasteAnalytics } from '../src/ai/profit.ts';
import { answerRules } from '../src/assistant.ts';
import { data, user } from './helpers.ts';

test('Add-on sales are benchmarked across branches and find the planted gaps', () => {
  const g = attachGaps(data()).map((a) => `${a.location}:${a.menu_item_id}`);
  for (const k of ['B2:M-FRY', 'B2:M-LAT', 'B1:M-CAKE']) assert.ok(g.includes(k), k);
});
test('Price tests give the break-even volume loss; mix shifts stay within a category', () => {
  const t = priceTests(data(), 'B1')[0].tests[0];
  assert.ok(t.breakeven_volume_loss_pct > 0 && t.breakeven_volume_loss_pct < 50 && t.gp_month_if_no_loss > 0);
  assert.ok(mixShift(data(), 'B1').every((m) => m.gp_month > 0));
});
test('Branch P&L, weak weekdays, waste, production plan and quality guardrails', () => {
  const d = data(), p = branchPnl(d, 'B1');
  assert.ok(p.gross_profit_month > 0 && p.weekdays.some((w) => w.vs_average_pct < -8));
  const w = wasteAnalytics(d); assert.ok(w.pareto.length && w.expiry_at_risk.length);
  assert.ok(productionPlan(d).every((x) => x.make >= 0 && x.last_2_weeks.made > 0));
  const q = quality(d, 'B1'); assert.equal(q.portion_compliance_pct, 0); assert.ok(q.guardrails.length >= 3);
});
test('The plan ranks quantified opportunities; the what-if counts overlaps and one-offs correctly', async () => {
  const d = data(), o = opportunities(d);
  assert.ok(o.length >= 10 && ['sales', 'cost', 'waste'].every((a) => o.some((x) => x.area === a)));
  assert.ok(o.every((x) => x.method && x.guardrail && x.kpi));
  const s = simulate(d, o.map((x) => x.id));
  assert.ok(s.skipped_overlaps.includes('portion-B1-M-PIZ') && s.one_off_saving > 0 && s.gp_month_after > s.gp_month_now && s.food_cost_pct_after < s.food_cost_pct_now);
  const a = await advisor({ AI_OFF: true } as any, d, 'en'); assert.match(a.text, /^Five moves/); assert.ok(!/\.\./.test(a.text));
});
test('The assistant answers profit questions from the plan; roles without access are refused', () => {
  const d = data(), a = answerRules(d, user(d, 'U-CEO'), 'How can we increase profit and reduce waste?');
  assert.equal(a.intent, 'profit'); assert.ok(a.facts.length >= 3 && a.recommendations.length >= 3);
  assert.match(answerRules(d, user(d, 'U-CK'), 'how to increase profit').summary, /needs a group or branch manager/);
});
