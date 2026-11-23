// Measured forecasts and what-if scenarios (assessment AI-2, AI-3). Both are rules: the forecast backtest replays the
// forecaster on past days it did not see, and a what-if recomputes the cost engine with changed prices. No model
// produces a number here; the assistant only explains these results.
import { costRun } from './cost.ts';
import { dailyUsage, forecast } from './forecast.ts';
import type { Data, Item } from './types.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;

// --- AI-2: rolling-origin backtest --------------------------------------------------------------------------------------
export interface BacktestRow { item_id: string; name_en: string; name_ar: string; unit: string; days: number; mean_daily: number; wape_chosen: number | null; wape_naive: number | null; bias_pct: number | null; beats_naive: boolean | null; method: string }
/**
 * For each of the last `origins` days, forecast that day from the days before it only, and compare with what was used.
 * WAPE (sum of absolute errors ÷ sum of actuals) is robust to days with zero use. The naive baseline is "same as yesterday";
 * a forecaster that does not beat it should not be trusted for ordering.
 */
export function backtestSeries(series: number[], start: string, origins = 14) {
  const n = series.length, from = Math.max(8, n - origins);
  let eC = 0, eN = 0, sum = 0, bias = 0, k = 0, method = '';
  for (let t = from; t < n; t++) {
    const f = forecast(series.slice(0, t), start, 1); method = f.method;
    const actual = series[t], fc = f.daily[0], naive = series[t - 1];
    eC += Math.abs(fc - actual); eN += Math.abs(naive - actual); bias += fc - actual; sum += actual; k++;
  }
  return { days: k, wape_chosen: sum > 0 ? r2((eC / sum) * 100) : null, wape_naive: sum > 0 ? r2((eN / sum) * 100) : null, bias_pct: sum > 0 ? r2((bias / sum) * 100) : null, method };
}
export function backtest(d: Data, loc: string, top = 8, origins = 14): { location: string; rows: BacktestRow[]; summary: { wape: number | null; naive: number | null; beats_naive: number; items: number }; method: string[] } {
  const usage = dailyUsage(d, loc), item = (id: string) => d.items.find((i) => i.id === id) as Item | undefined;
  const ranked = Object.entries(usage).map(([id, s]) => ({ id, s, total: s.reduce((a, x) => a + x, 0) })).filter((x) => x.total > 0).sort((a, b) => b.total - a.total).slice(0, top);
  const rows: BacktestRow[] = ranked.map(({ id, s, total }) => {
    const b = backtestSeries(s, d.period_from, origins), it = item(id);
    return { item_id: id, name_en: it?.name_en || id, name_ar: it?.name_ar || id, unit: it?.base_unit || '', days: b.days, mean_daily: r2(total / s.length),
      wape_chosen: b.wape_chosen, wape_naive: b.wape_naive, bias_pct: b.bias_pct, beats_naive: b.wape_chosen != null && b.wape_naive != null ? b.wape_chosen <= b.wape_naive : null, method: b.method };
  });
  const scored = rows.filter((r) => r.wape_chosen != null);
  const w = (k: 'wape_chosen' | 'wape_naive') => (scored.length ? r2(scored.reduce((a, r) => a + (r[k] as number) * r.mean_daily, 0) / scored.reduce((a, r) => a + r.mean_daily, 0)) : null);
  return { location: loc, rows, summary: { wape: w('wape_chosen'), naive: w('wape_naive'), beats_naive: rows.filter((r) => r.beats_naive).length, items: rows.length },
    method: [`Rolling origin: each of the last ${origins} days is forecast from the days before it only, one day ahead.`, 'WAPE = sum of absolute errors ÷ sum of actual use (weighted by volume for the summary).', 'Naive baseline = the same as the day before. Bias > 0 means the forecast runs high (overstock risk).'] };
}

// --- AI-3: what-if on purchase prices -------------------------------------------------------------------------------------
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
/** Items a phrase refers to: an id, a name (English or Arabic) or a category (e.g. "chicken", "دجاج", "dairy"). */
export function itemsFor(d: Data, phrase: string): Item[] {
  const p = norm(phrase); if (!p) return [];
  const raw = d.items.filter((i) => i.status === 'active' && i.kind === 'raw');
  const byId = raw.filter((i) => i.id.toLowerCase() === p); if (byId.length) return byId;
  const words = p.split(' ').filter((w) => w.length >= 3);
  const byName = raw.filter((i) => words.some((w) => norm(i.name_en).split(' ').some((x) => x.startsWith(w)) || norm(i.name_ar).includes(w)));
  if (byName.length) return byName;
  return raw.filter((i) => words.some((w) => i.category.toLowerCase().startsWith(w)));
}
export interface WhatIf { items: { id: string; name_en: string; name_ar: string }[]; pct: number; period: [string, string]; days: number;
  branches: { location: string; name_en: string; net_sales: number; theo_before: number; theo_after: number; actual_pct_before: number | null; actual_pct_after: number | null; delta_period: number; delta_month: number }[];
  group: { delta_period: number; delta_month: number; actual_pct_before: number | null; actual_pct_after: number | null }; method: string[]; uncertainty: string }
/** Recomputes the period with the items' purchase prices changed by `pct` %; the change flows through kitchen recipes. */
export function whatIfPrice(d: Data, items: Item[], pct: number): WhatIf {
  const ids = new Set(items.map((i) => i.id)), f = 1 + pct / 100;
  const d2: Data = { ...d, prices: d.prices.map((p) => (ids.has(p.item_id) ? { ...p, price_base: p.price_base * f } : p)) };
  const days = Math.max(1, Math.round((Date.parse(`${d.period_to}T00:00:00Z`) - Date.parse(`${d.period_from}T00:00:00Z`)) / 86_400_000) + 1);
  const branches = d.locations.filter((l) => l.kind === 'branch').map((l) => {
    const a = costRun(d, l.id), b = costRun(d2, l.id), delta = b.totals.actual_value - a.totals.actual_value;
    return { location: l.id, name_en: l.name_en, net_sales: a.net_sales, theo_before: a.totals.theo_value, theo_after: b.totals.theo_value, actual_pct_before: a.totals.actual_pct, actual_pct_after: b.totals.actual_pct,
      delta_period: r2(delta), delta_month: r2((delta / days) * 30) };
  });
  const net = branches.reduce((x, b) => x + b.net_sales, 0), before = branches.reduce((x, b) => x + (b.actual_pct_before ?? 0) * b.net_sales, 0), dp = branches.reduce((x, b) => x + b.delta_period, 0);
  return { items: items.map((i) => ({ id: i.id, name_en: i.name_en, name_ar: i.name_ar })), pct, period: [d.period_from, d.period_to], days, branches,
    group: { delta_period: r2(dp), delta_month: r2((dp / days) * 30), actual_pct_before: net ? r2(before / net) : null, actual_pct_after: net ? r2((before / 100 + dp) / net * 100) : null },
    method: [`Every purchase price of ${items.map((i) => i.name_en).join(', ')} changed by ${pct}% and the period recomputed by the cost engine (the change flows through kitchen recipes).`, `Monthly figure = period change ÷ ${days} days × 30, at this period’s sales volume and mix.`],
    uncertainty: 'Assumes the same sales, menu mix, portions and waste as this period; supplier alternatives and menu price changes are not included.' };
}
