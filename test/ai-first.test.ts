// The AI-first paths with stand-in models: diagnosis guardrails, AI matching, model-number parsing, and the benchmark
// scenarios (the demo data must not change; every planted cause must be visible in the evidence).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { seed, DEFAULT_SCENARIO } from '../src/seed.ts';
import { benchCase, benchData, scoreCase } from '../src/bench.ts';
import { diagnose, evidencePack, numbersBacked, validateFindings } from '../src/ai/diagnose.ts';
import { aiMatch } from '../src/matching.ts';
import { num } from '../src/invoice.ts';

const TODAY = '2026-11-24';
const fake = (obj: unknown) => ({ FAKE_LLM: async () => ({ text: JSON.stringify(obj), model: 'fake-model' }) }) as any;

test('Scenarios: the default reproduces the demo exactly; a benchmark case plants what its answer says', () => {
  const a = createHash('sha256').update(JSON.stringify(seed(TODAY))).digest('hex');
  const b = createHash('sha256').update(JSON.stringify(seed(TODAY, DEFAULT_SCENARIO))).digest('hex');
  assert.equal(a, b);
  for (const n of [0, 3, 6, 14]) {
    const c = benchCase(n), pack = evidencePack(benchData(c, TODAY), c.loc);
    for (const t of c.truth) {
      if (t.cause === 'price_rise') assert.ok(pack.price_changes.some((p) => p.item_id === t.item_id && p.change_pct > 0), `case ${n}: price rise of ${t.item_id} visible`);
      if (t.cause === 'missing_recipe') assert.ok(pack.dishes_without_recipe.length > 0, `case ${n}: dishes without recipe visible`);
      if (t.cause === 'transfer_shortage') assert.ok(pack.short_deliveries.some((s) => s.item_id === t.item_id), `case ${n}: short delivery visible`);
      if (t.cause === 'duplicate_code') assert.ok(pack.similar_item_codes.some((s) => s.here.length > 1), `case ${n}: both codes visible`);
    }
  }
});

test('Diagnosis: unknown causes and items, unsupported causes and contradicted claims are dropped; no model → rules', async () => {
  const c = benchCase(0), d = benchData(c, TODAY), pack = evidencePack(d, c.loc);
  const raw = { findings: [
    { cause: 'duplicate_code', item_id: 'I-MOZ', confidence: 0.9, evidence: 'I-MOZ is 100% below its recipes', check: 'Merge the codes' },
    { cause: 'theft', item_id: null, confidence: 0.9, evidence: 'x', check: 'x' },
    { cause: 'local_overuse', item_id: 'I-NOT-THERE', confidence: 0.8, evidence: 'x', check: 'x' },
    { cause: 'missing_recipe', item_id: null, confidence: 0.7, evidence: 'Events sold', check: 'Add recipes' },
  ] };
  const kept = validateFindings(raw, pack, d);
  assert.deepEqual(kept.map((f) => f.cause), ['duplicate_code'], 'only the backed, known cause survives');
  assert.equal(validateFindings(raw, pack, d, false).length, 2, 'without guardrails the unsupported cause is kept');
  assert.ok(numbersBacked('variance of SAR 999999 here', pack) === false);
  const ai = await diagnose(fake(raw), d, c.loc);
  assert.equal(ai.engine, 'ai'); assert.equal(ai.hypotheses[0].items[0], 'I-MOZ');
  const off = await diagnose({ AI_OFF: true } as any, d, c.loc);
  assert.equal(off.engine, 'rules'); assert.ok(off.hypotheses.length > 0);
  assert.deepEqual(scoreCase(c.truth, kept).cause_hit, 1);
});

test('AI matching: the pick must come from the shortlist; "none" is allowed; no model → embeddings or rules', async () => {
  const d = seed(TODAY);
  const vec = (t: string) => Array.from({ length: 8 }, (_, i) => (t.toLowerCase().includes('mozz') ? (i === 0 ? 1 : 0) : t.includes('طماطم') || t.toLowerCase().includes('tomato') ? (i === 1 ? 1 : 0) : (i === 7 ? 1 : 0.1)));
  const env = { FAKE_EMBED: async (xs: string[]) => xs.map(vec), FAKE_LLM: async () => ({ text: JSON.stringify({ matches: [{ line: 1, item_id: 'I-MOZ', confidence: 0.9 }, { line: 2, item_id: 'I-HACKED', confidence: 0.9 }, { line: 3, item_id: null, confidence: 0.8 }] }), model: 'fake' }) } as any;
  const r = await aiMatch(env, d, ['MOZZ SHRED 2KG', 'TOMATO LOCAL', 'MAYONNAISE 4L']);
  assert.equal(r.results[0].item_id, 'I-MOZ'); assert.equal(r.results[0].via, 'ai');
  assert.notEqual(r.results[1].item_id, 'I-HACKED', 'an id outside the shortlist is never accepted');
  assert.equal(r.results[2].item_id, null); assert.equal(r.results[2].via, 'ai');
  const off = await aiMatch({ AI_OFF: true } as any, d, ['MOZZ BLOCK 2KG X6']);
  assert.ok(['rules', 'none'].includes(off.results[0].via));
});

test('Numbers read by a model: units, Arabic-Indic digits, separators and currency are handled; nonsense is empty', () => {
  assert.equal(num('8 kg'), 8); assert.equal(num('١٢ ctn'), 12); assert.equal(num('1,137.51'), 1137.51); assert.equal(num('٤٥٫٥٠'), 45.5);
  assert.equal(num('SAR 45.5'), 45.5); assert.equal(num(12), 12); assert.equal(num('abc'), null); assert.equal(num('3 - 4'), null); assert.equal(num(NaN), null);
});

test('envWith keeps settings the env inherits (a spread copy lost the AI keys and chains on every AI route)', async () => {
  const { envWith } = await import('../src/llm.ts');
  const base = { GROQ_API_KEY: 'k', LLM_CHAIN: 'groq' };
  const wrapped = Object.create(base); wrapped.METER = () => {};
  const e: any = envWith(wrapped, { AI_OFF: false });
  assert.equal(e.GROQ_API_KEY, 'k'); assert.equal(e.LLM_CHAIN, 'groq'); assert.equal(e.AI_OFF, false); assert.equal(typeof e.METER, 'function');
  assert.equal(({ ...wrapped } as any).GROQ_API_KEY, undefined, 'the old spread really did drop it');
});
