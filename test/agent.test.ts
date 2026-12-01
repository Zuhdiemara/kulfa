// The Kulfa agent: the plan, the steps, the goal-aware action plan and the guarded brief, with stand-in models.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../src/seed.ts';
import { actions, brief, diagnoseStep, planFor, profitStep, scan, suppliersStep, toTask } from '../src/ai/agent.ts';

const TODAY = '2026-11-24';
const fake = (obj: unknown) => ({ FAKE_LLM: async () => ({ text: JSON.stringify(obj), model: 'fake-model' }) }) as any;

test('Plan: scan, one diagnosis per branch over target, suppliers, profit, then the action plan', () => {
  const d = seed(TODAY), steps = planFor(d, 'money').map((s) => s.id);
  assert.equal(steps[0], 'scan'); assert.equal(steps.at(-1), 'plan');
  assert.ok(steps.some((s) => s.startsWith('diagnose:')));
  assert.deepEqual(planFor(d, 'suppliers').map((s) => s.id), ['scan', 'suppliers', 'profit', 'plan']);
});

test('Scan splits each over-target gap into kitchen (usage) or menu (recipes) and names where the money is', () => {
  const r = scan(seed(TODAY));
  assert.ok(r.observations.some((o) => /usage above the recipes|recipes themselves cost/.test(o.en)));
  assert.match(r.conclusion_en, /holds most of the money|is where the money is|at or under target/);
});

test('Diagnosis step: AI findings shown when they pass the guard; rules investigator when the model is off', async () => {
  const d = seed(TODAY);
  const off = await diagnoseStep({ AI_OFF: true } as any, d, 'B1');
  assert.equal(off.engine, 'rules'); assert.ok(off.observations.length > 0);
  const junk = await diagnoseStep(fake({ findings: [{ cause: 'made_up', item_id: 'X', confidence: 1, evidence: 'x', check: 'y' }] }), d, 'B1');
  assert.equal(junk.engine, 'rules'); // nothing survived the guard, so the rules investigator stands in
});

test('Actions: leaks first, then controls, then growth; money only from the engine; suppliers goal keeps procurement only', () => {
  const d = seed(TODAY);
  const acts = actions(d, [{ location: 'B2', cause: 'excess_voids', item_id: null, evidence: 'Cashier voids', check: 'Review voids' }]);
  const order = acts.map((a) => a.group), firstControl = order.indexOf('control'), firstGrowth = order.indexOf('growth');
  assert.equal(order[0], 'leak'); assert.ok(firstControl > 0 && (firstGrowth === -1 || firstGrowth > firstControl));
  assert.ok(acts.filter((a) => a.group === 'control').every((a) => a.sar_month === 0)); // the agent does not invent a figure
  assert.ok(acts.every((a, i) => a.rank === i + 1));
  assert.ok(actions(d, [], 'suppliers').every((a) => a.role === 'procurement'));
  const t = toTask(d, acts[0], 'Executive');
  assert.equal(t.kind, 'agent_action'); assert.ok(t.roles.includes(acts[0].role)); assert.match(t.id, new RegExp(`^${d.today}:agent:`));
});

test('Brief: AI wording is used only when every number is in the plan; otherwise the rules brief', async () => {
  const d = seed(TODAY), acts = actions(d, []);
  const leaks = Math.round(acts.filter((a) => a.group === 'leak' && !a.one_off).reduce((s, a) => s + a.sar_month, 0));
  const good = await brief(fake({ brief: `I found SAR ${leaks} a month leaking from food cost. Nothing changes until you approve.` }), d, acts, 'en');
  assert.equal(good.by, 'fake-model');
  const bad = await brief(fake({ brief: 'I found SAR 987654 a month. Approve now.' }), d, acts, 'en');
  assert.equal(bad.by, 'rules'); assert.match(bad.text, /^I found about SAR/);
  const off = await brief({ AI_OFF: true } as any, d, acts, 'ar');
  assert.equal(off.by, 'rules'); assert.match(off.text, /وجدتُ/);
});

test('Supplier and profit steps quote engine figures only', () => {
  const d = seed(TODAY), s = suppliersStep(d), p = profitStep(d);
  assert.ok(s.observations.every((o) => o.sar == null || o.sar >= 0));
  assert.match(p.conclusion_en, /not double-counted/);
});
