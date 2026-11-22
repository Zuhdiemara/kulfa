// Idea 12 — Use before expiry. Stock age is estimated first-in-first-out from the receipts into each location; items
// past 60% of their shelf life get two suggestions: a dish that uses them up, or a transfer to where they move fastest.
import { canonical, versionOn } from '../cost.ts';
import { addDays, daysBetween } from '../dates.ts';
import { dailyUsage } from '../forecast.ts';
import { positions } from '../ledger.ts';
import type { Data } from '../types.ts';

export interface ExpiryFlag { location_id: string; item_id: string; name_en: string; name_ar: string; unit: string; on_hand: number; surplus: number; daily_use: number; age_days: number; shelf_days: number; days_left: number;
  dishes: { menu_item_id: string; name_en: string; per_portion: number; portions_to_use: number }[]; transfer: { to: string; daily_use: number } | null; basis: string }
const r2 = (n: number) => Math.round(n * 100) / 100;

export function nearExpiry(d: Data, loc?: string, threshold = 0.6): ExpiryFlag[] {
  const out: ExpiryFlag[] = [];
  const usageBy: Record<string, Record<string, number>> = {};
  for (const l of d.locations.filter((x) => x.kind !== 'warehouse')) { const u = dailyUsage(d, l.id); usageBy[l.id] = Object.fromEntries(Object.entries(u).map(([k, s]) => [k, s.slice(-7).reduce((a, b) => a + b, 0) / 7])); }
  for (const p of positions(d)) {
    if (loc && p.location !== loc) continue;
    const it = d.items.find((i) => i.id === p.item_id);
    if (!it || !it.shelf_days || it.shelf_days > 30 || p.on_hand <= 0.01) continue;
    // FIFO: the newest receipts make up today's stock; the oldest receipt still needed tells the age.
    const ins = d.movements.filter((m) => m.item_id === it.id && m.to_loc === p.location && ['purchase_receipt', 'transfer_receipt', 'production_output'].includes(m.type)).sort((a, b) => b.event_at.localeCompare(a.event_at));
    let left = p.on_hand, oldest: string | null = null;
    for (const m of ins) { oldest = m.event_at.slice(0, 10); left -= m.qty_base; if (left <= 0.001) break; }
    if (left > 0.001) oldest = d.period_from; // older than everything received in the period
    const age = oldest ? daysBetween(oldest, d.today) : 0;
    if (age < it.shelf_days * threshold) continue;
    const c = canonical(d, it.id);
    // Only stock that will not be used in time: on hand beyond (daily use here × days left).
    const left_days = Math.max(0, it.shelf_days - age);
    const useHere = d.locations.find((l) => l.id === p.location)?.kind !== 'branch'
      ? d.movements.filter((m) => (m.type === 'transfer_dispatch' || m.type === 'production_consumption') && m.from_loc === p.location && canonical(d, m.item_id) === c && m.event_at >= `${addDays(d.today, -7)}T00:00:00`).reduce((s, m) => s + m.qty_base, 0) / 7
      : usageBy[p.location]?.[c] || 0;
    const surplus = p.on_hand - useHere * left_days;
    if (surplus <= Math.max(0.1 * p.on_hand, 0.01)) continue;
    const dishesAll = d.recipes.filter((r) => r.kind === 'menu').map((r) => {
      const v = versionOn(r, d.today); const q = v?.lines.filter((l) => canonical(d, l.item_id) === c).reduce((s, l) => s + l.qty_base, 0) || 0;
      return q ? { menu_item_id: r.menu_item_id!, name_en: d.menu.find((m) => m.id === r.menu_item_id)?.name_en || r.name_en, per_portion: q, portions_to_use: Math.ceil(surplus / q) } : null;
    }).filter(Boolean).sort((a, b) => b!.per_portion - a!.per_portion).slice(0, 3) as ExpiryFlag['dishes'];
    const dishes = dishesAll;
    const elsewhere = Object.entries(usageBy).filter(([l]) => l !== p.location).map(([l, u]) => ({ to: l, daily_use: r2(u[c] || 0) })).sort((a, b) => b.daily_use - a.daily_use)[0];
    out.push({ location_id: p.location, item_id: it.id, name_en: it.name_en, name_ar: it.name_ar, unit: it.base_unit, on_hand: r2(p.on_hand), surplus: r2(surplus), daily_use: r2(useHere), age_days: age, shelf_days: it.shelf_days, days_left: left_days, dishes,
      transfer: elsewhere && elsewhere.daily_use * Math.max(1, left_days) >= surplus * 0.5 ? elsewhere : null, basis: 'Age estimated first-in-first-out from receipts; shelf life from the item master' });
  }
  return out.sort((a, b) => a.days_left - b.days_left);
}
