// Item-matching benchmark: AI (embeddings shortlist + model pick) vs embeddings alone vs the word rules, on 60
// hand-labelled supplier descriptions the system has never seen (eval/ai-bench/match-cases.json).
//   node eval/ai-bench/match.mjs http://127.0.0.1:8831
// About 5 model calls and 60 embedding calls. Results: eval/ai-bench/results/match.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { client } from '../lib.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:8831';
const { cases } = JSON.parse(readFileSync(new URL('./match-cases.json', import.meta.url), 'utf8'));
const c = client(BASE);
await c.as('U-CC');
const r = { model: null, results: [] };
for (let i = 0; i < cases.length; i += 12) {
  const part = await c.call('/api/ai/bench/match', { descs: cases.slice(i, i + 12).map((x) => x.desc) });
  r.model = part.model || r.model; r.results.push(...part.results);
  console.log(`matched ${r.results.length}/${cases.length}`);
}
// A method answers "none" when it has no confident pick: the AI's own null, embeddings below 0.6 or a margin under 0.03,
// and the word rules below 0.5 (the thresholds the app uses).
const pickOf = {
  ai: (x) => (x.ai.via === 'ai' ? x.ai.item_id : null),
  ai_with_fallback: (x) => x.ai.item_id,
  embedding: (x) => (x.embedding && x.embedding.score >= 0.6 && (x.embedding_margin ?? 0) >= 0.03 ? x.embedding.item_id : null),
  rules: (x) => (x.rules.item_id && x.rules.score >= 0.5 ? x.rules.item_id : null),
};
const out = {};
for (const [m, f] of Object.entries(pickOf)) {
  let right = 0, wrong = 0, none_missed = 0, known = 0, unknown = 0, unknown_right = 0;
  const errors = [];
  r.results.forEach((x, k) => {
    const want = cases[k].accept, got = f(x);
    if (want.length) { known++; if (got && want.includes(got)) right++; else if (got) { wrong++; errors.push(`${x.desc} → ${got}`); } else { none_missed++; errors.push(`${x.desc} → none`); } }
    else { unknown++; if (!got) unknown_right++; else { wrong++; errors.push(`${x.desc} → ${got} (should be none)`); } }
  });
  out[m] = { accuracy: +((right + unknown_right) / cases.length * 100).toFixed(1), known_correct: `${right}/${known}`, unknown_correct: `${unknown_right}/${unknown}`, wrong_picks: wrong, left_for_a_person: none_missed, errors };
}
const fellBack = r.results.filter((x) => x.ai.via !== 'ai').length;
const summary = { model: r.model, cases: cases.length, ai_answered: cases.length - fellBack, ...Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { ...v, errors: undefined }])) };
console.log(JSON.stringify(summary, null, 1));
for (const [k, v] of Object.entries(out)) console.log(`\n${k} errors:\n  ${v.errors.join('\n  ')}`);
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL('./results/match.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), summary, detail: out, raw: r.results }, null, 1));
