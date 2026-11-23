// Forecast quality and price what-ifs through the API and the assistant (assessment AI-2, AI-3).
import { client, ok, runner } from './lib.mjs';
const BASE = process.argv[2] || 'http://127.0.0.1:8812';
const { raw, call, as } = client(BASE), { step, done } = runner();
await call('/api/sandbox/new', { user: 'U-PROC' });
await step('F-1. Forecast backtest per item: error against a naive baseline, with the method', async () => {
  await as('U-PROC');
  const b = await call('/api/ai/backtest?loc=B1');
  ok(b.rows.length && b.rows.every((r) => 'wape_chosen' in r && 'wape_naive' in r && 'bias_pct' in r), 'rows');
  ok(b.method.length === 3 && typeof b.summary.beats_naive === 'number', 'method and summary');
  await as('U-DRV'); ok((await raw('/api/ai/backtest?loc=B1')).status === 403, 'a driver cannot');
});
await step('W-1. What-if: a 10% chicken rise costs money in every branch; the assistant explains it with a chart', async () => {
  await as('U-CEO');
  const w = await call('/api/ai/what-if', { phrase: 'chicken', pct: 10 });
  ok(w.group.delta_month > 0 && w.branches.length >= 1 && w.uncertainty, `+SAR ${w.group.delta_month}/month`);
  ok((await raw('/api/ai/what-if', { phrase: 'unicorn', pct: 10 })).status === 400, 'unknown item');
  ok((await raw('/api/ai/what-if', { phrase: 'chicken', pct: 900 })).status === 400, 'absurd change');
  const a = await call('/api/assistant', { question: 'What if chicken prices rise by 10%?' });
  ok(a.intent === 'what_if' && a.card && a.card.rows.length >= 1 && a.uncertainty, 'assistant answer with card');
  const ar = await call('/api/assistant', { question: 'إذا ارتفع سعر الدجاج بنسبة 10%', lang: 'ar' });
  ok(ar.intent === 'what_if', 'Arabic what-if');
});
done();
