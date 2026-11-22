// Idea 8 — Menu engineering when prices move. Every dish gets its cost per portion at current prices, its food cost %,
// its contribution margin and its popularity, and the classic four classes (star, plowhorse, puzzle, dog). A price
// scenario ("chicken +15%") shows which dishes fall below target and drafts options: a new menu price, a smaller
// portion of the affected ingredient, or absorbing the cost. The numbers are rules; people choose.
import { canonical, unitCosts, versionOn } from '../cost.ts';
import type { Data } from '../types.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
export interface DishRow { menu_item_id: string; name_en: string; name_ar: string; price: number; net_price: number; cost: number; food_cost_pct: number; margin: number; qty: number; mix_pct: number; class: 'star' | 'plowhorse' | 'puzzle' | 'dog'; uses_item?: number }

export function dishCosts(d: Data, overrides: Record<string, number> = {}) {
  const uc = { ...unitCosts(d, d.period_from, d.period_to, d.policy.valuation) };
  for (const [k, v] of Object.entries(overrides)) uc[canonical(d, k)] = v;
  // Kitchen items are re-costed from their recipes so a raw price change flows through.
  for (const r of d.recipes.filter((x) => x.kind === 'prep' && x.output_item_id)) { const v = versionOn(r, d.today); if (v) uc[r.output_item_id!] = v.lines.reduce((s, l) => s + l.qty_base * (uc[canonical(d, l.item_id)] || 0), 0) / v.output_qty; }
  return uc;
}

export function menuEngineering(d: Data, loc: string | null, scenario?: { item_id: string; pct: number }) {
  const base = dishCosts(d);
  const item = scenario ? canonical(d, scenario.item_id) : null;
  const after = scenario ? dishCosts(d, { [item!]: (base[item!] || 0) * (1 + scenario.pct / 100) }) : base;
  const qty: Record<string, number> = {};
  for (const s of d.sales) if ((!loc || s.location_id === loc) && s.flag === 'normal' && s.sale_date >= d.period_from && s.sale_date <= d.period_to) qty[s.menu_item_id] = (qty[s.menu_item_id] || 0) + s.qty;
  const target = d.policy.event_food_cost_pct;
  const rows: (DishRow & { after_cost: number; after_pct: number })[] = [];
  for (const m of d.menu) {
    const r = d.recipes.find((x) => x.menu_item_id === m.id && x.kind !== 'prep'), v = r ? versionOn(r, d.today) : null;
    if (!v) continue;
    const cost = v.lines.reduce((s, l) => s + l.qty_base * (base[canonical(d, l.item_id)] || 0), 0), cost2 = v.lines.reduce((s, l) => s + l.qty_base * (after[canonical(d, l.item_id)] || 0), 0);
    const net = m.price / 1.15;
    rows.push({ menu_item_id: m.id, name_en: m.name_en, name_ar: m.name_ar, price: m.price, net_price: r2(net), cost: r2(cost), food_cost_pct: r2((cost / net) * 100), margin: r2(net - cost), qty: qty[m.id] || 0, mix_pct: 0, class: 'dog', after_cost: r2(cost2), after_pct: r2((cost2 / net) * 100) });
  }
  const total = rows.reduce((s, x) => s + x.qty, 0) || 1, avgMargin = rows.reduce((s, x) => s + x.margin * x.qty, 0) / total, popular = (1 / Math.max(1, rows.length)) * 0.7;
  for (const x of rows) { x.mix_pct = r2((x.qty / total) * 100); const hp = x.qty / total >= popular, hm = x.margin >= avgMargin; x.class = hp && hm ? 'star' : hp ? 'plowhorse' : hm ? 'puzzle' : 'dog'; }
  const options = scenario ? rows.filter((x) => x.after_cost > x.cost + 0.005).map((x) => {
    const r = d.recipes.find((y) => y.menu_item_id === x.menu_item_id)!, v = versionOn(r, d.today)!;
    const lineQ = v.lines.filter((l) => canonical(d, l.item_id) === item).reduce((s, l) => s + l.qty_base, 0);
    const prepQ = v.lines.filter((l) => d.items.find((i) => i.id === l.item_id)?.kind === 'prep').length;
    const priceForTarget = Math.ceil((x.after_cost / (target / 100)) * 1.15 * 2) / 2;
    const extra = x.after_cost - x.cost;
    const portionCut = lineQ ? Math.min(100, (extra / (lineQ * (after[item!] || 1))) * 100) : null;
    return { menu_item_id: x.menu_item_id, name_en: x.name_en, cost_before: x.cost, cost_after: x.after_cost, pct_before: x.food_cost_pct, pct_after: x.after_pct, over_target: x.after_pct > target,
      monthly_absorb: r2(extra * x.qty / ((Date.parse(d.period_to) - Date.parse(d.period_from)) / 86_400_000 + 1) * 30),
      options: [
        x.after_pct > target ? `Raise the menu price to SAR ${priceForTarget} (incl. VAT) to bring it back to ${target}%` : `Keep the price: still within the ${target}% target (${x.after_pct}%)`,
        portionCut != null && portionCut <= 15 ? `Or reduce the ${d.items.find((i) => i.id === item)?.name_en} portion by ${r2(portionCut)}% to keep the cost unchanged` : prepQ ? 'The ingredient reaches this dish through a kitchen recipe: review the kitchen yield first' : 'A portion change would have to be large: prefer price or menu position',
        `Or absorb it: about SAR ${r2(extra * x.qty / ((Date.parse(d.period_to) - Date.parse(d.period_from)) / 86_400_000 + 1) * 30)} a month at current sales`,
      ] };
  }).sort((a, b) => b.monthly_absorb - a.monthly_absorb) : [];
  return { location: loc, target_pct: target, rows: rows.sort((a, b) => b.qty - a.qty), scenario: scenario ? { item_id: item, name_en: d.items.find((i) => i.id === item)?.name_en, pct: scenario.pct, options } : null,
    method: 'Cost per portion from the current recipe at current valuation; classes by the menu-engineering rule (popularity ≥ 70% of an even share; margin vs the weighted average).' };
}
