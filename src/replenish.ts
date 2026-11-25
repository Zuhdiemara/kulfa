// Automatic transfer orders and the gaps the client's journey leaves between the warehouse and purchasing.
//  - Transfer plan (the client's wish 6): every morning, what each branch and the kitchen needs from the warehouse (raw
//    items) and from the central kitchen (sauces, cooked meats), from forecast use × days of cover, less what the site has
//    and what is already on the way. Warehouse stock is shared out across all sites at once, so two branches can never
//    both count on the same stock (journey step 1).
//  - Shortfall to purchasing (journey step 2.1): what the warehouse cannot cover goes to purchasing as draft orders to
//    each item's usual supplier, linked to the branch that needs it.
//  - Items to close (challenge 7): active codes with no use, no recipe and no supplier mapping, proposed for closing.
// Everything here is a draft: people approve transfers and orders through the normal checked routes.
import { canonical, recipeFor, versionOn } from './cost.ts';
import { addDays } from './dates.ts';
import { dailyUsage, forecast } from './forecast.ts';
import { positions } from './ledger.ts';
import type { Data, Item } from './types.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
const roundUp = (q: number, unit: string) => (unit === 'pcs' ? Math.ceil(q - 1e-9) : Math.ceil(q * 2 - 1e-9) / 2);
/** Days of cover per category: meat and poultry are ordered for several days at a time (as the client does today). */
export const DEFAULT_COVER: Record<string, number> = { meat: 3, poultry: 2, default: 1 };
const OPEN = ['submitted', 'approved', 'allocated'];

export interface PlanLine { item_id: string; name_en: string; name_ar: string; unit: string; cover_days: number; forecast: number; on_hand: number; on_the_way: number;
  need: number; from_stock: number; shortfall: number; reason: string }
export interface SitePlan { location_id: string; name_en: string; from_loc: string; lines: PlanLine[] }
export interface ShortfallLine { item_id: string; name_en: string; unit: string; qty: number; supplier_id: string | null; for_locations: string[] }

/** Where a site gets an item from: kitchen items from the central kitchen, everything else the warehouse stocks from the warehouse. */
function sourceOf(d: Data, it: Item): string | null {
  if (it.kind === 'prep') return d.locations.find((l) => l.kind === 'kitchen')?.id ?? null;
  const sup = d.suppliers.find((s) => s.id === it.default_supplier);
  if (sup?.direct) return null; // bought direct by the site (vegetables): not a transfer
  return d.locations.find((l) => l.kind === 'warehouse')?.id ?? null;
}

export function transferPlan(d: Data, opts: { cover?: Record<string, number>; buffer?: number } = {}) {
  const cover = { ...DEFAULT_COVER, ...(opts.cover || {}) }, buffer = opts.buffer ?? 0.05;
  const pos = positions(d), at = (loc: string, item: string) => pos.find((p) => p.location === loc && p.item_id === item);
  const sites = d.locations.filter((l) => l.kind === 'branch' || l.kind === 'kitchen');
  // 1. What each site needs.
  const wants: (PlanLine & { site: string; source: string })[] = [];
  for (const site of sites) {
    const usage = dailyUsage(d, site.id);
    for (const [itemId, series] of Object.entries(usage)) {
      const it = d.items.find((i) => i.id === itemId);
      if (!it || it.status !== 'active') continue;
      const source = sourceOf(d, it);
      if (!source || source === site.id) continue;
      const days = cover[it.category] ?? cover.default;
      const f = forecast(series, d.period_from, days).daily.reduce((s, x) => s + x, 0);
      const onHand = Math.max(0, at(site.id, itemId)?.on_hand ?? 0), transit = at(site.id, itemId)?.in_transit ?? 0;
      const requested = d.transfers.filter((t) => t.to_loc === site.id && OPEN.includes(t.status)).flatMap((t) => t.lines).filter((l) => canonical(d, l.item_id) === itemId).reduce((s, l) => s + l.qty_requested, 0);
      const need = roundUp(Math.max(0, f * (1 + buffer) - onHand - transit - requested), it.base_unit);
      if (need <= 0) continue;
      wants.push({ site: site.id, source, item_id: itemId, name_en: it.name_en, name_ar: it.name_ar, unit: it.base_unit, cover_days: days, forecast: r2(f), on_hand: r2(onHand), on_the_way: r2(transit + requested),
        need, from_stock: 0, shortfall: 0, reason: `${days} day(s) of forecast use ${r2(f)} ${it.base_unit} + ${Math.round(buffer * 100)}%, less ${r2(onHand)} on hand and ${r2(transit + requested)} on the way` });
    }
  }
  // 2. Share the source's available stock across sites: the site with the least cover left goes first.
  const avail: Record<string, number> = {};
  for (const w of wants) { const k = `${w.source}|${w.item_id}`; if (!(k in avail)) avail[k] = Math.max(0, at(w.source, w.item_id)?.available ?? 0); }
  wants.sort((a, b) => a.on_hand / Math.max(0.001, a.forecast) - b.on_hand / Math.max(0.001, b.forecast));
  for (const w of wants) {
    const k = `${w.source}|${w.item_id}`, give = Math.min(w.need, avail[k]);
    w.from_stock = w.unit === 'pcs' ? Math.floor(give) : Math.floor(give * 2) / 2;
    avail[k] = r2(avail[k] - w.from_stock); w.shortfall = r2(w.need - w.from_stock);
  }
  // 3. Group per site; shortfalls of warehouse items become purchase drafts per supplier.
  const plans: SitePlan[] = [];
  for (const site of sites) for (const source of [...new Set(wants.filter((w) => w.site === site.id).map((w) => w.source))]) {
    const lines = wants.filter((w) => w.site === site.id && w.source === source).map(({ site: _s, source: _o, ...l }) => l).sort((a, b) => a.name_en.localeCompare(b.name_en));
    plans.push({ location_id: site.id, name_en: site.name_en, from_loc: source, lines });
  }
  const wh = d.locations.find((l) => l.kind === 'warehouse')?.id;
  const short: Record<string, ShortfallLine> = {};
  for (const w of wants.filter((x) => x.shortfall > 0 && x.source === wh)) {
    const it = d.items.find((i) => i.id === w.item_id)!;
    const s = (short[w.item_id] ||= { item_id: w.item_id, name_en: w.name_en, unit: w.unit, qty: 0, supplier_id: it.default_supplier ?? null, for_locations: [] });
    s.qty = r2(s.qty + w.shortfall); if (!s.for_locations.includes(w.site)) s.for_locations.push(w.site);
  }
  const kitchenShort = wants.filter((x) => x.shortfall > 0 && x.source !== wh).map((w) => ({ item_id: w.item_id, name_en: w.name_en, unit: w.unit, qty: w.shortfall, for_location: w.site }));
  return { for_date: d.today, cover_days: cover, plans, shortfall: Object.values(short), kitchen_shortfall: kitchenShort,
    method: ['Forecast use per site and day from POS sales × recipes (the better of a 7-day average and a same-weekday average).', 'Need = forecast for the days of cover + 5%, less stock on hand, in transit and already requested.', 'Warehouse and kitchen stock is shared out across all sites at once, lowest cover first, so no two sites count on the same stock.', 'What the warehouse cannot cover becomes a draft purchase order to the usual supplier; kitchen shortfalls go to the production plan.'] };
}

/** Shortfall of one allocated transfer (journey step 2.1: half available → the rest goes to purchasing). */
export function transferShortfall(d: Data, transferId: string): ShortfallLine[] {
  const t = d.transfers.find((x) => x.id === transferId);
  if (!t) return [];
  const out: ShortfallLine[] = [];
  for (const l of t.lines) {
    const rest = r2(l.qty_requested - l.qty_allocated);
    const it = d.items.find((i) => i.id === l.item_id);
    if (rest <= 0 || !it || it.kind !== 'raw') continue;
    out.push({ item_id: it.id, name_en: it.name_en, unit: it.base_unit, qty: rest, supplier_id: it.default_supplier ?? null, for_locations: [t.to_loc] });
  }
  return out;
}

/** Items to close (challenge 7: stopped items are never closed): active codes with no movement in `days`, used in no
 *  current recipe, and with no supplier mapping. Closing one is a person's decision; history stays. */
export function itemsToClose(d: Data, days = 45) {
  const since = addDays(d.today, -days);
  const moved = new Set(d.movements.filter((m) => m.event_at.slice(0, 10) >= since).map((m) => m.item_id));
  const inRecipe = new Set<string>();
  for (const r of d.recipes) { const v = versionOn(r, d.today); for (const l of v?.lines || []) inRecipe.add(l.item_id); }
  for (const m of d.menu) { const r = recipeFor(d, m.id), v = r ? versionOn(r, d.today) : null; for (const l of v?.lines || []) inRecipe.add(l.item_id); }
  const mapped = new Set(d.supplierItems.map((s) => s.item_id));
  return d.items.filter((i) => i.status === 'active' && i.kind === 'raw' && !moved.has(i.id) && !inRecipe.has(i.id) && !mapped.has(i.id))
    .map((i) => ({ item_id: i.id, name_en: i.name_en, name_ar: i.name_ar, category: i.category, reasons: [`No stock movement in ${days} days`, 'Used in no current recipe', 'No supplier sells it under a mapped description'] }));
}
