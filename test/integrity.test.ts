// Phase 1 integrity rules that do not need a database: sign-in return paths and receipt codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeReturn } from '../src/sso.ts';
import { receiptCode } from '../src/transfers.ts';

test('Sign-in only returns to same-origin paths (open-redirect guard)', () => {
  for (const ok of ['/', '/#inbox', '/?view=cost&loc=B1']) assert.equal(safeReturn(ok), ok);
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '', null, undefined, '/ x'])
    assert.equal(safeReturn(bad as any), '/', String(bad));
});

test('Receipt codes: K + 6 unambiguous characters, never an existing code', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) { const c = receiptCode([]); assert.match(c, /^K[ACDEFGHJKMNPQRTUVWXY34679]{6}$/); seen.add(c); }
  assert.ok(seen.size > 1990, 'practically no repeats in 2,000 draws');
  // A generator that keeps hitting a used code moves on; one that only ever repeats gives up instead of looping.
  let n = 0; const seq = () => [0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5][n++ % 12];
  assert.equal(receiptCode([{ code: 'KAAAAAA' }], seq), 'KQQQQQQ');
  assert.throws(() => receiptCode([{ code: 'KAAAAAA' }], () => 0));
});

// --- AI usage per company (C-5, AI-4) ---------------------------------------------------------------------------------
import { complete, vision } from '../src/llm.ts';
import { estimateUsd, limitsFor } from '../src/aiusage.ts';

test('Every model call is metered: provider tokens when given, an estimate otherwise; failures counted', async () => {
  const recs: any[] = [];
  const fake = async () => ({ text: '{"ok":true}', model: 'claude-haiku-5-5', provider: 'anthropic', usage: { input: 1200, output: 80 } });
  await complete({ FAKE_LLM: fake as any, METER: (r) => recs.push(r) })([{ role: 'user', content: 'x'.repeat(400) }]);
  assert.equal(recs.length, 1); assert.equal(recs[0].input, 1200); assert.equal(recs[0].estimated, false);
  await complete({ FAKE_LLM: (async () => ({ text: 'abcd'.repeat(10), model: 'm' })) as any, METER: (r) => recs.push(r) })([{ role: 'user', content: 'x'.repeat(400) }]);
  assert.equal(recs[1].input, 100); assert.equal(recs[1].output, 10); assert.equal(recs[1].estimated, true);
  // A vision chain where every provider fails is recorded once as an error.
  const f = (async () => new Response('{}', { status: 500 })) as any;
  await vision({ VISION_CHAIN: 'openai', OPENAI_API_KEY: 'k', METER: (r) => recs.push(r) }, 'read', 'image/png', 'AA', f);
  assert.equal(recs[2].ok, false); assert.equal(recs[2].capability, 'vision');
});

test('Estimated cost uses the catalogue list prices; limits come from the company policy, then the deployment', () => {
  assert.equal(Math.round(estimateUsd({ capability: 'vision', model: 'claude-sonnet-5-5', provider: 'anthropic', input: 1_000_000, output: 100_000 }) * 100) / 100, 3);
  assert.equal(estimateUsd({ capability: 'llm', model: 'anything', provider: 'fake', input: 1e6, output: 1e6 }), 0);
  assert.equal(Math.round(estimateUsd({ capability: 'speech', model: 'gpt-4o-mini-transcribe', provider: 'openai', input: 600, output: 0 }) * 1000) / 1000, 0.03);
  const E = { TENANT_PLAN: 'enterprise' };
  assert.deepEqual(limitsFor(E), { daily_calls: 150, monthly_usd: null });
  assert.deepEqual(limitsFor({ ...E, AI_TENANT_DAILY_CAP: '500', AI_TENANT_MONTHLY_USD: '40' }), { daily_calls: 500, monthly_usd: 40 });
  assert.deepEqual(limitsFor({ ...E, AI_TENANT_MONTHLY_USD: '40' }, { ai_limits: { daily_calls: 20, monthly_usd: null } }), { daily_calls: 20, monthly_usd: null });
  // The plan caps the budget: a pilot company (USD 50) cannot set itself 500, and "no budget" means the plan's.
  assert.equal(limitsFor({ TENANT_PLAN: 'pilot' }, { ai_limits: { monthly_usd: 500 } }).monthly_usd, 50);
  assert.equal(limitsFor({ TENANT_PLAN: 'pilot' }, { ai_limits: { monthly_usd: null } }).monthly_usd, 50);
  assert.equal(limitsFor({ TENANT_PLAN: 'standard' }, { ai_limits: { monthly_usd: 20 } }).monthly_usd, 20);
});

// --- Company isolation of the generated demo base ------------------------------------------------------------------
import { base } from '../src/seed.ts';
test('Two companies built from the same base never share a record a route can change', () => {
  const a = base('2026-11-23'), b = base('2026-11-23');
  a.suppliers[0].credit_limit = 1; a.items[0].status = 'merged'; a.policy.price_alert_pct = 99;
  const inv = a.invoices.find((i) => i.status === 'review'); if (inv) { inv.status = 'approved'; inv.version = 7; }
  a.transfers[0].status = 'cancelled'; a.counts[0].lines = {}; a.locations[0].name_en = 'X';
  assert.equal(b.suppliers[0].credit_limit, undefined);
  assert.notEqual(b.items[0].status, 'merged');
  assert.notEqual(b.policy.price_alert_pct, 99);
  if (inv) assert.equal(b.invoices.find((i) => i.id === inv.id)!.status, 'review');
  assert.notEqual(b.transfers[0].status, 'cancelled');
  assert.notDeepEqual(b.counts[0].lines, {});
  assert.notEqual(b.locations[0].name_en, 'X');
});
