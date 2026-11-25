// Root-cause benchmark: AI diagnosis vs the rules investigator on generated cases with planted causes (src/bench.ts).
// Needs a local server with BENCH=1 and an AI model (launch config "kulfa-ai").
//   node eval/ai-bench/diagnose.mjs http://127.0.0.1:8831 [cases=20] [first=0] [label=dev]
// Development cases are 0-19 (used while building); the held-out test set is 100-139 (never used for tuning).
// Each case is one model call. Results are saved to eval/ai-bench/results/diagnose.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { client } from '../lib.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:8831', N = Number(process.argv[3] || 20), FIRST = Number(process.argv[4] || 0), LABEL = process.argv[5] || 'dev';
const c = client(BASE);
await c.as('U-CC');
const rows = [];
const sum = () => ({ cases: 0, truth: 0, cause_hit: 0, exact_hit: 0, claimed: 0, false_causes: 0, top1: 0 });
const agg = { ai: sum(), ai_unguarded: sum(), rules_all: sum(), rules_moderate_up: sum() };
const add = (a, s) => { if (!s) return; a.cases++; for (const k of ['truth', 'cause_hit', 'exact_hit', 'claimed', 'false_causes']) a[k] += s[k]; a.top1 += s.top1 ? 1 : 0; };
let model = null;
for (let n = FIRST; n < FIRST + N; n++) {
  const t0 = Date.now(), r = await c.call('/api/ai/bench/diagnose', { n });
  if (r.engine !== 'ai') { console.log(`case ${n}: no AI answer (${r.engine}); stopping so rules results are not counted as AI.`); break; }
  model = r.model;
  rows.push({ ...r, ms: Date.now() - t0 });
  add(agg.ai, r.ai_score); add(agg.ai_unguarded, r.ai_unguarded_score); add(agg.rules_all, r.rules_score); add(agg.rules_moderate_up, r.rules_strong_score);
  const f = (xs) => xs.map((x) => x.cause + (x.item_id ? ':' + x.item_id : '')).join(' ');
  console.log(`case ${n} ${r.loc} truth[${f(r.truth)}] ai[${f(r.ai)}] ${r.model} ${Date.now() - t0}ms`);
  if (process.env.PACE_MS) await new Promise((ok) => setTimeout(ok, Number(process.env.PACE_MS))); // free-tier rate limits
}
const rate = (a) => ({ cases: a.cases, recall_cause: a.truth ? +(a.cause_hit / a.truth * 100).toFixed(1) : null, recall_cause_and_item: a.truth ? +(a.exact_hit / a.truth * 100).toFixed(1) : null,
  precision_cause: a.claimed ? +((a.claimed - a.false_causes) / a.claimed * 100).toFixed(1) : null, top1_correct: a.cases ? +(a.top1 / a.cases * 100).toFixed(1) : null });
const summary = { model, ai: rate(agg.ai), ai_unguarded: rate(agg.ai_unguarded), rules_all: rate(agg.rules_all), rules_moderate_up: rate(agg.rules_moderate_up) };
if (!rows.length) { console.log('No AI answers (check the daily AI allowance); nothing saved.'); process.exit(1); }
console.log(JSON.stringify(summary, null, 1));
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL(`./results/diagnose-${LABEL}.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), cases: [FIRST, FIRST + rows.length - 1], summary, rows }, null, 1));
