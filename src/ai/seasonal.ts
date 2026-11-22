// Idea 10 — Forecasting with Saudi context. A regression on calendar features (weekday, Ramadan and Eid from the
// Umm al-Qura calendar, the salary days around the 27th) competes with the two transparent baselines on the last
// week. It is used only if it beats them; with too little history the baselines win by default.
import { addDays, weekday } from '../dates.ts';

export interface Flags { date: string; weekday: number; hijri_month: number | null; hijri_day: number | null; ramadan: boolean; eid: boolean; payday: boolean; names: string[] }
let fmt: Intl.DateTimeFormat | null | undefined;
export function calendar(date: string): Flags {
  if (fmt === undefined) { try { fmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', timeZone: 'UTC' }); } catch { fmt = null; } }
  let hm: number | null = null, hd: number | null = null;
  if (fmt) { const parts = fmt.formatToParts(new Date(`${date}T12:00:00Z`)); hm = Number(parts.find((p) => p.type === 'month')?.value) || null; hd = Number(parts.find((p) => p.type === 'day')?.value) || null; }
  const day = Number(date.slice(8, 10));
  const ramadan = hm === 9, eid = (hm === 10 && (hd ?? 9) <= 3) || (hm === 12 && (hd ?? 0) >= 10 && (hd ?? 0) <= 13), payday = day >= 27 || day <= 1;
  return { date, weekday: weekday(date), hijri_month: hm, hijri_day: hd, ramadan, eid, payday, names: [ramadan ? 'Ramadan' : '', eid ? 'Eid' : '', payday ? 'Salary days' : ''].filter(Boolean) };
}
const features = (f: Flags) => [1, ...[1, 2, 3, 4, 5, 6].map((k) => (f.weekday === k ? 1 : 0)), f.ramadan ? 1 : 0, f.eid ? 1 : 0, f.payday ? 1 : 0];

/** Ridge regression (small penalty) by normal equations; columns that never vary are dropped. */
export function fit(X: number[][], y: number[], lambda = 0.5) {
  const p = X[0].length, keep = Array.from({ length: p }, (_, j) => j === 0 || X.some((r) => r[j] !== X[0][j]));
  const idx = keep.map((k, j) => (k ? j : -1)).filter((j) => j >= 0), Xs = X.map((r) => idx.map((j) => r[j])), q = idx.length;
  const A = Array.from({ length: q }, (_, i) => Array.from({ length: q }, (_, j) => Xs.reduce((s, r) => s + r[i] * r[j], 0) + (i === j && i > 0 ? lambda : 0)));
  const b = Array.from({ length: q }, (_, i) => Xs.reduce((s, r, k) => s + r[i] * y[k], 0));
  for (let i = 0; i < q; i++) { let m = i; for (let k = i + 1; k < q; k++) if (Math.abs(A[k][i]) > Math.abs(A[m][i])) m = k; [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]]; const piv = A[i][i] || 1e-9; for (let k = 0; k < q; k++) if (k !== i) { const f = A[k][i] / piv; for (let j = i; j < q; j++) A[k][j] -= f * A[i][j]; b[k] -= f * b[i]; } }
  const w = Array(p).fill(0); idx.forEach((j, i) => (w[j] = b[i] / (A[i][i] || 1e-9)));
  return (x: number[]) => x.reduce((s, v, j) => s + v * w[j], 0);
}
const mape = (pred: number[], act: number[]) => { let e = 0, n = 0; act.forEach((a, i) => { if (a > 0) { e += Math.abs(pred[i] - a) / a; n++; } }); return n ? e / n : null; };

export interface SeasonalForecast { chosen: 'moving_average_7' | 'same_weekday_4' | 'calendar_regression'; scores: Record<string, number | null>; daily: { date: string; qty: number; flags: string[] }[]; note: string }
/** series[i] is usage on addDays(start, i). */
export function seasonalForecast(series: number[], start: string, h: number): SeasonalForecast {
  const n = series.length, dates = series.map((_, i) => addDays(start, i));
  const ma = (end: number) => series.slice(Math.max(0, end - 7), end).reduce((s, x) => s + x, 0) / Math.max(1, Math.min(7, end));
  const wk = (t: number) => { const v: number[] = []; for (let j = t - 7; j >= 0 && v.length < 4; j -= 7) if (j < n) v.push(series[j]); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : ma(Math.min(t, n)); };
  const hold = Math.min(7, Math.max(0, n - 14)), train = n - hold;
  const act = series.slice(train);
  const scores: Record<string, number | null> = { moving_average_7: null, same_weekday_4: null, calendar_regression: null };
  if (hold) {
    scores.moving_average_7 = mape(act.map(() => ma(train)), act);
    scores.same_weekday_4 = mape(act.map((_, k) => wk(train + k)), act);
    if (train >= 21) { const f = fit(dates.slice(0, train).map((d) => features(calendar(d))), series.slice(0, train)); scores.calendar_regression = mape(dates.slice(train).map((d) => Math.max(0, f(features(calendar(d))))), act); }
  }
  const valid = Object.entries(scores).filter(([, v]) => v != null) as [SeasonalForecast['chosen'], number][];
  const chosen = valid.length ? valid.sort((a, b) => a[1] - b[1])[0][0] : 'moving_average_7';
  const reg = chosen === 'calendar_regression' ? fit(dates.map((d) => features(calendar(d))), series) : null;
  const daily = Array.from({ length: h }, (_, k) => { const d = addDays(start, n + k), fl = calendar(d); const q = reg ? Math.max(0, reg(features(fl))) : chosen === 'same_weekday_4' ? wk(n + k) : ma(n); return { date: d, qty: Math.round(q * 100) / 100, flags: fl.names }; });
  for (const k of Object.keys(scores)) if (scores[k] != null) scores[k] = Math.round(scores[k]! * 1000) / 10;
  return { chosen, scores, daily, note: n < 21 ? 'Less than 3 weeks of history: the calendar model is not tried yet.' : `Error on the last ${hold} days decides the method.` };
}
