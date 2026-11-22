// Demand forecasts and purchase recommendations. Transparent baselines first (7-day moving average and
// same-weekday average); the better one on the last week is used. Recommendations are drafts: nothing is ordered,
// sent or paid until an authorised person approves, and approval only creates an approved purchase order record.
import { addDays, daysBetween, weekday } from './dates.ts';
import { canonical, unitCosts, versionOn } from './cost.ts';
import { positions } from './ledger.ts';
import type { Data } from './types.ts';
import { seasonalForecast } from './ai/seasonal.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Expected daily usage per item at a location, from POS sales × recipes (branches) or batches × recipes (kitchen). */
export function dailyUsage(d: Data, loc: string): Record<string, number[]> {
  const days = daysBetween(d.period_from, d.period_to) + 1, out: Record<string, number[]> = {};
  const add = (item: string, di: number, q: number) => { const c = canonical(d, item); (out[c] ||= Array(days).fill(0))[di] += q; };
  for (const s of d.sales) {
    if (s.location_id !== loc || s.sale_date < d.period_from || s.sale_date > d.period_to) continue;
    const r = d.recipes.find((x) => x.menu_item_id === s.menu_item_id && x.kind !== 'prep'), v = r ? versionOn(r, s.sale_date) : null;
    if (v) for (const l of v.lines) add(l.item_id, daysBetween(d.period_from, s.sale_date), l.qty_base * Math.abs(s.qty) / v.output_qty);
  }
  for (const b of d.batches) {
    if (b.location_id !== loc || b.batch_date < d.period_from || b.batch_date > d.period_to) continue;
    const r = d.recipes.find((x) => x.id === b.recipe_id), v = r ? versionOn(r, b.batch_date) : null;
    if (v) for (const l of v.lines) add(l.item_id, daysBetween(d.period_from, b.batch_date), l.qty_base * b.output_qty / v.output_qty);
  }
  return out;
}

export interface Forecast { method: 'moving_average_7' | 'same_weekday_4'; mape: number | null; daily: number[]; sd: number }
/** Forecast the next `h` days from a daily series; picks the baseline with the lower error on the last 7 days. */
export function forecast(series: number[], startDay: string, h: number): Forecast {
  const n = series.length;
  const ma = (end: number) => series.slice(Math.max(0, end - 7), end).reduce((s, x) => s + x, 0) / Math.min(7, Math.max(1, end));
  const wk = (end: number, day: string) => { const v: number[] = []; for (let k = end - 7; k >= 0 && v.length < 4; k -= 7) v.push(series[k]); void day; return v.length ? v.reduce((s, x) => s + x, 0) / v.length : ma(end); };
  const err = (f: (i: number) => number) => { let e = 0, c = 0; for (let i = n - 7; i < n; i++) if (series[i] > 0) { e += Math.abs(f(i) - series[i]) / series[i]; c++; } return c ? e / c : null; };
  const eMa = err((i) => ma(i)), eWk = err((i) => wk(i, ''));
  const useWk = eWk != null && eMa != null && eWk < eMa;
  const daily = Array.from({ length: h }, (_, k) => {
    if (!useWk) return ma(n);
    const target = n + k; const v: number[] = []; for (let j = target - 7; j >= 0 && v.length < 4; j -= 7) if (j < n) v.push(series[j]);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : ma(n);
  });
  const last = series.slice(-14), mean = last.reduce((s, x) => s + x, 0) / Math.max(1, last.length);
  const sd = Math.sqrt(last.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, last.length - 1));
  void startDay; void weekday;
  return { method: useWk ? 'same_weekday_4' : 'moving_average_7', mape: r2(((useWk ? eWk : eMa) ?? 0) * 100), daily: daily.map(r2), sd: r2(sd) };
}

export interface Recommendation {
  id: string; location_id: string; supplier_id: string; item_id: string; name_en: string; unit: string; qty_base: number; packs: number; unit_cost: number; value: number;
  reason: string; assumptions: string[]; range: [number, number]; cover_days_now: number | null; cover_days_after: number | null;
  method: string; mape: number | null; status: 'draft' | 'deferred_cash'; terms: 'credit' | 'cash';
}

/** Warehouse purchase recommendations for everything the warehouse supplies (vegetables are bought direct by sites). */
export function recommendations(d: Data): Recommendation[] {
  const p = d.policy, today = d.today, uc = unitCosts(d, d.period_from, d.period_to, p.valuation);
  const demand: Record<string, number[]> = {};
  for (const loc of d.locations.filter((l) => l.kind !== 'warehouse')) for (const [item, s] of Object.entries(dailyUsage(d, loc.id))) {
    const it = d.items.find((i) => i.id === item);
    if (!it || it.kind !== 'raw' || d.suppliers.find((x) => x.id === it.default_supplier)?.direct) continue;
    demand[item] = (demand[item] || Array(s.length).fill(0)).map((x, i) => x + s[i]);
  }
  const pos = positions(d), openPO = d.orders.filter((o) => o.status === 'approved');
  const plannedRaw: Record<string, { date: string; qty: number }[]> = {};
  for (const e of d.plannedEvents.filter((x) => x.status === 'planned')) for (const l of e.lines) {
    const prep = d.recipes.find((r) => r.kind === 'prep' && r.output_item_id === canonical(d, l.item_id)), v = prep ? versionOn(prep, e.date) : null;
    const parts = v ? v.lines.map((x) => ({ item: canonical(d, x.item_id), qty: x.qty_base * l.qty_base / v.output_qty })) : [{ item: canonical(d, l.item_id), qty: l.qty_base }];
    for (const x of parts) (plannedRaw[x.item] ||= []).push({ date: e.date, qty: x.qty });
  }
  const out: Recommendation[] = [];
  for (const [item, series] of Object.entries(demand)) {
    const it = d.items.find((i) => i.id === item)!, sup = d.suppliers.find((s) => s.id === it.default_supplier)!;
    const horizon = sup.lead_days + p.review_days;
    const f = forecast(series, today, horizon + 1);
    // Idea 10: the Saudi-calendar model competes with the baselines and is used only when it wins on the last week.
    const sf = seasonalForecast(series, d.period_from, horizon + 1 + daysBetween(d.period_to, today) - 1);
    const sfDaily = sf.daily.slice(-(horizon + 1)).map((x) => x.qty);
    const daily0 = sf.chosen === 'calendar_regression' ? sfDaily : f.daily;
    // Idea 9: planned events add their ingredients (kitchen items broken down into raw items) on their date.
    const eventNeed = (plannedRaw[item] || []).filter((e) => e.date > today && e.date <= addDays(today, horizon)).reduce((s, e) => s + e.qty, 0);
    const need = daily0.slice(0, horizon).reduce((s, x) => s + x, 0) + eventNeed, safety = p.service_z * f.sd * Math.sqrt(Math.max(1, horizon));
    const group = (id: string) => pos.filter((x) => canonical(d, x.item_id) === id);
    const wh = group(item).filter((x) => x.location === 'WH').reduce((s, x) => s + x.available, 0);
    const transitToWh = group(item).filter((x) => x.location === 'WH').reduce((s, x) => s + x.in_transit, 0);
    const onOrder = openPO.flatMap((o) => o.lines).filter((l) => canonical(d, l.item_id) === item).reduce((s, l) => s + l.qty_base, 0);
    const gap = need + safety - wh - transitToWh - onOrder;
    if (gap <= 0) continue;
    const packs = Math.ceil(Math.max(gap, it.moq) / it.pack_size - 1e-9), qty = r2(packs * it.pack_size), cost = uc[item] ?? 0;
    const daily = f.daily[0] || need / Math.max(1, horizon);
    out.push({ id: `RC-${item}-${today}`, location_id: 'WH', supplier_id: sup.id, item_id: item, name_en: it.name_en, unit: it.base_unit, qty_base: qty, packs, unit_cost: cost, value: r2(qty * cost),
      reason: `Forecast use over ${horizon} days (lead time ${sup.lead_days} + review ${p.review_days}) is ${r2(need)} ${it.base_unit}, plus ${r2(safety)} safety stock; the warehouse has ${r2(wh)} available and ${r2(onOrder)} on order.`,
      assumptions: [sf.chosen === 'calendar_regression' ? `Saudi-calendar model (weekday, Ramadan, Eid, salary days; error on the last week: ${sf.scores.calendar_regression}%)` : `${f.method === 'same_weekday_4' ? 'Same-weekday average of the last 4 weeks' : '7-day moving average'} (error on the last week: ${f.mape}%)`, ...(eventNeed ? [`Includes ${r2(eventNeed)} ${it.base_unit} for planned events`] : []), `Pack size ${it.pack_size} ${it.base_unit}, minimum order ${it.moq} ${it.base_unit}`, `Safety stock = ${p.service_z} × daily spread × √days`, 'Theoretical usage from recipes; actual usage may be higher where variance exists'],
      range: [r2(Math.max(0, need - safety)), r2(need + 2 * safety)], cover_days_now: daily ? r2(wh / daily) : null, cover_days_after: daily ? r2((wh + qty) / daily) : null,
      method: sf.chosen === 'calendar_regression' ? 'calendar_regression' : f.method, mape: sf.chosen === 'calendar_regression' ? sf.scores.calendar_regression : f.mape, status: 'draft', terms: sup.terms });
  }
  // Cash suppliers are paid on delivery: drafts beyond today's cash limit are deferred, most urgent first.
  let cash = p.cash_cap_daily;
  for (const r of out.filter((x) => x.terms === 'cash').sort((a, b) => (a.cover_days_now ?? 0) - (b.cover_days_now ?? 0))) {
    if (r.value <= cash) cash -= r.value; else { r.status = 'deferred_cash'; r.reason += ` Deferred: today’s cash limit (SAR ${p.cash_cap_daily}) is used by more urgent items.`; }
  }
  return out.sort((a, b) => (a.cover_days_now ?? 99) - (b.cover_days_now ?? 99));
}
export const horizonEnd = (d: Data, days: number) => addDays(d.today, days);
