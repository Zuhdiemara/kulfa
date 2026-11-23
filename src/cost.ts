// The food-cost engine: deterministic, versioned, no model involved.
//   actual qty      = opening count + purchase receipts + transfers in + production output − transfers out − returns − closing count
//   theoretical qty = POS quantities × the recipe version effective on the sale date (branches),
//                     or batch output × the kitchen recipe (central kitchen)
//   food cost %     = cost ÷ net food sales × 100;  variance = actual − theoretical
// Every result carries its method, its data gaps and the source records behind it.
import type { Data, Item, Recipe, RecipeVersion } from './types.ts';

export const ENGINE_VERSION = 'cost-1.0';
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const START = (d: string) => `${d}T00:00:00`, END = (d: string) => `${d}T23:59:59`;

/** Follow merges to the canonical item (a merged code reports under the item it was merged into). */
const canonCache = new WeakMap<object, Map<string, string>>();
export function canonical(d: Pick<Data, 'items'>, id: string): string {
  // Memoised per items list (a merge replaces the item, so the list identity or content changes with it).
  let m = canonCache.get(d.items);
  if (!m || m.size === 0 && d.items.length) {
    m = new Map(); const byId = new Map(d.items.map((x) => [x.id, x]));
    for (const it of d.items) { let cur = it.id; for (let i = 0; i < 5; i++) { const x = byId.get(cur); if (!x?.merged_into || x.status !== 'merged') break; cur = x.merged_into; } m.set(it.id, cur); }
    canonCache.set(d.items, m);
  }
  return m.get(id) ?? id;
}
export const versionOn = (r: Recipe, day: string): RecipeVersion | null =>
  r.versions.filter((v) => v.effective_from <= day && (!v.effective_to || v.effective_to >= day)).sort((a, b) => b.version - a.version)[0] || null;

// --- Indexes (performance): sales by location and the selling recipe by dish, built once per list -------------------
// Lists only grow during a request (pushes), so an index is rebuilt when the list's length changes.
const salesIdx = new WeakMap<object, { n: number; by: Map<string, Data['sales']> }>();
export function salesAt(d: Pick<Data, 'sales'>, loc: string): Data['sales'] {
  let x = salesIdx.get(d.sales);
  if (!x || x.n !== d.sales.length) { const by = new Map<string, Data['sales']>(); for (const s of d.sales) { let a = by.get(s.location_id); if (!a) by.set(s.location_id, (a = [])); a.push(s); } x = { n: d.sales.length, by }; salesIdx.set(d.sales, x); }
  return x.by.get(loc) || [];
}
const recipeIdx = new WeakMap<object, { n: number; by: Map<string, Recipe> }>();
/** The selling (non-prep) recipe of a dish. */
export function recipeFor(d: Pick<Data, 'recipes'>, menuId: string): Recipe | undefined {
  let x = recipeIdx.get(d.recipes);
  if (!x || x.n !== d.recipes.length) { const by = new Map<string, Recipe>(); for (const r of d.recipes) if (r.kind !== 'prep' && r.menu_item_id && !by.has(r.menu_item_id)) by.set(r.menu_item_id, r); x = { n: d.recipes.length, by }; recipeIdx.set(d.recipes, x); }
  return x.by.get(menuId);
}

export type Valuation = Data['policy']['valuation'];
export const VALUATION_LABEL: Record<Valuation, string> = {
  weighted_average: 'Weighted average cost over the period (opening stock at the last known price plus every approved purchase), group-wide',
  latest_price: 'Latest approved purchase price on or before the period end, group-wide',
};

/** Unit cost per canonical item for the period. Kitchen items are costed from their recipe at the raw items' cost. */
export function unitCosts(d: Data, from: string, to: string, method: Valuation): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  const byItem = new Map<string, Data['prices']>();
  for (const p of d.prices) { const c = canonical(d, p.item_id); if (!byItem.has(c)) byItem.set(c, []); byItem.get(c)!.push(p); }
  for (const it of d.items.filter((i) => i.kind === 'raw')) {
    const c = canonical(d, it.id); if (c !== it.id) continue;
    const ps = (byItem.get(c) || []).filter((p) => p.effective <= to).sort((a, b) => a.effective.localeCompare(b.effective));
    if (!ps.length) { out[c] = null; continue; }
    if (method === 'latest_price') { out[c] = r3(ps[ps.length - 1].price_base); continue; }
    const before = ps.filter((p) => p.effective < from), inside = ps.filter((p) => p.effective >= from && p.qty_base > 0);
    const openPrice = before.length ? before[before.length - 1].price_base : inside[0]?.price_base;
    const openQty = d.counts.filter((k) => k.kind === 'opening' && k.count_date === from).reduce((s, k) => s + Object.entries(k.lines).filter(([i]) => canonical(d, i) === c).reduce((a, [, q]) => a + q, 0), 0);
    const qty = openQty + inside.reduce((s, p) => s + p.qty_base, 0), val = openQty * (openPrice ?? 0) + inside.reduce((s, p) => s + p.qty_base * p.price_base, 0);
    out[c] = qty > 0 ? r3(val / qty) : openPrice != null ? r3(openPrice) : null;
  }
  for (const r of d.recipes.filter((x) => x.kind === 'prep' && x.output_item_id)) {
    const v = versionOn(r, to); if (!v) { out[r.output_item_id!] = null; continue; }
    let total = 0, missing = false;
    for (const l of v.lines) { const uc = out[canonical(d, l.item_id)]; if (uc == null) missing = true; else total += uc * l.qty_base; }
    out[r.output_item_id!] = missing ? null : r3(total / v.output_qty);
  }
  return out;
}

export interface CostLine {
  item_id: string; name_en: string; name_ar: string; unit: string; food: boolean;
  opening: number; receipts: number; transfers_in: number; production_out: number; transfers_out: number; returns: number; closing: number;
  actual_qty: number; theo_qty: number; waste_qty: number; unit_cost: number | null;
  actual_value: number; theo_value: number; variance_value: number; waste_value: number; unexplained_value: number; sources: string[];
}
export interface Gap { code: string; severity: 'high' | 'medium' | 'low'; en: string; ar: string; value?: number; refs?: string[] }
export interface CostRun {
  engine_version: string; location_id: string; kind: string; period_from: string; period_to: string;
  method: { valuation: Valuation; label: string; formulas: string[]; treatments: string[] };
  complete: boolean; confidence: 'high' | 'medium' | 'low';
  net_sales: number; sales: { normal_qty: number; staff_qty: number; comp_qty: number; refund_qty: number; uncovered_net: number };
  totals: { actual_value: number; theo_value: number; variance_value: number; waste_value: number; unexplained_value: number;
    actual_pct: number | null; theo_pct: number | null; variance_pts: number | null; target_pct: number | null; gap_to_target_pts: number | null;
    theo_pct_at_opening_prices: number | null; price_effect_pts: number | null };
  lines: CostLine[]; gaps: Gap[]; uncovered: { menu_item_id: string; name_en: string; qty: number; net: number; dates: string[] }[];
  lineage: { opening_count: string | null; closing_count: string | null; movements: number; sales_lines: number; batches: number; prices: number };
}

// Within one scoped computation (an autopilot stage, the profit plan) the same cost run is reused instead of recomputed.
// Outside a scope nothing is cached, so callers that change the data always get fresh results.
let scope: Map<string, CostRun> | null = null;
export function cachedRuns<T>(fn: () => T): T { const prev = scope; scope = scope || new Map(); try { return fn(); } finally { scope = prev; } }
export function costRun(d: Data, loc: string, from = d.period_from, to = d.period_to): CostRun {
  if (scope) { const k = `${loc}|${from}|${to}`; const hit = scope.get(k); if (hit) return hit; const r = costRunRaw(d, loc, from, to); scope.set(k, r); return r; }
  return costRunRaw(d, loc, from, to);
}
function costRunRaw(d: Data, loc: string, from = d.period_from, to = d.period_to): CostRun {
  const p = d.policy, method = p.valuation;
  const L = d.locations.find((l) => l.id === loc)!;
  const opening = d.counts.find((k) => k.location_id === loc && k.count_date === from && k.kind === 'opening' && k.status === 'approved') || null;
  const closing = d.counts.find((k) => k.location_id === loc && k.count_date === to && k.kind === 'closing' && k.status === 'approved') || null;
  const uc = unitCosts(d, from, to, method), ucOpen = unitCosts(d, from, from, 'latest_price');
  const item = (id: string) => d.items.find((i) => i.id === id) as Item | undefined;
  const lines = new Map<string, CostLine>();
  const line = (raw: string) => {
    const id = canonical(d, raw);
    if (!lines.has(id)) { const it = item(id); lines.set(id, { item_id: id, name_en: it?.name_en || id, name_ar: it?.name_ar || id, unit: it?.base_unit || '', food: it?.food !== false, opening: 0, receipts: 0, transfers_in: 0, production_out: 0, transfers_out: 0, returns: 0, closing: 0, actual_qty: 0, theo_qty: 0, waste_qty: 0, unit_cost: uc[id] ?? null, actual_value: 0, theo_value: 0, variance_value: 0, waste_value: 0, unexplained_value: 0, sources: [] }); }
    return lines.get(id)!;
  };
  for (const [i, q] of Object.entries(opening?.lines || {})) line(i).opening += q;
  for (const [i, q] of Object.entries(closing?.lines || {})) line(i).closing += q;
  let nMov = 0;
  for (const m of d.movements) {
    if (m.event_at < START(from) || m.event_at > END(to)) continue;
    const touch = (f: keyof CostLine, q: number) => { const l = line(m.item_id); (l[f] as number) += q; if (l.sources.length < 40) l.sources.push(m.id); nMov++; };
    if (m.type === 'purchase_receipt' && m.to_loc === loc) touch('receipts', m.qty_base);
    else if (m.type === 'transfer_receipt' && m.to_loc === loc) touch('transfers_in', m.qty_base);
    else if (m.type === 'production_output' && m.to_loc === loc) touch('production_out', m.qty_base);
    else if (m.type === 'transfer_dispatch' && m.from_loc === loc) touch('transfers_out', m.qty_base);
    else if (m.type === 'return_to_supplier' && m.from_loc === loc) touch('returns', m.qty_base);
    else if (m.type === 'waste' && m.from_loc === loc) touch('waste_qty', m.qty_base);
  }

  // Theoretical usage.
  const sales = { normal_qty: 0, staff_qty: 0, comp_qty: 0, refund_qty: 0, uncovered_net: 0 };
  const uncovered = new Map<string, { menu_item_id: string; name_en: string; qty: number; net: number; dates: string[] }>();
  let net = 0, nSales = 0, nBatches = 0;
  if (L.kind === 'branch') {
    for (const s of salesAt(d, loc)) {
      if (s.sale_date < from || s.sale_date > to) continue;
      nSales++;
      if (s.flag === 'normal' || s.flag === 'refund') net += s.net;
      if (s.flag === 'normal') sales.normal_qty += s.qty; else if (s.flag === 'staff_meal') sales.staff_qty += s.qty; else if (s.flag === 'comp') sales.comp_qty += s.qty; else sales.refund_qty += Math.abs(s.qty);
      if (s.flag === 'staff_meal' && p.staff_meals === 'excluded') continue;
      if (s.flag === 'refund' && p.refunds === 'consumption_reversed') continue;
      const r = recipeFor(d, s.menu_item_id), v = r ? versionOn(r, s.sale_date) : null;
      if (!v) {
        const m = d.menu.find((x) => x.id === s.menu_item_id);
        const u = uncovered.get(s.menu_item_id) || { menu_item_id: s.menu_item_id, name_en: m?.name_en || s.menu_item_id, qty: 0, net: 0, dates: [] };
        u.qty += s.qty; u.net = r2(u.net + s.net); u.dates.push(s.sale_date); uncovered.set(s.menu_item_id, u); sales.uncovered_net += s.net;
        continue;
      }
      const q = Math.abs(s.qty);
      for (const l of v.lines) line(l.item_id).theo_qty += l.qty_base * q / v.output_qty;
    }
  } else if (L.kind === 'kitchen') {
    for (const b of d.batches) {
      if (b.location_id !== loc || b.batch_date < from || b.batch_date > to) continue;
      nBatches++;
      const r = d.recipes.find((x) => x.id === b.recipe_id), v = r ? versionOn(r, b.batch_date) : null;
      if (!v) continue;
      for (const l of v.lines) line(l.item_id).theo_qty += l.qty_base * b.output_qty / v.output_qty;
    }
  }

  const complete = !!opening && !!closing;
  let tA = 0, tT = 0, tW = 0, tOpenT = 0;
  for (const l of lines.values()) {
    l.actual_qty = complete ? r3(l.opening + l.receipts + l.transfers_in + l.production_out - l.transfers_out - l.returns - l.closing) : 0;
    l.theo_qty = r3(l.theo_qty); l.waste_qty = r3(l.waste_qty);
    for (const f of ['opening', 'receipts', 'transfers_in', 'production_out', 'transfers_out', 'returns', 'closing'] as const) l[f] = r3(l[f]);
    const c = l.unit_cost ?? 0;
    l.actual_value = r2(l.actual_qty * c); l.theo_value = r2(l.theo_qty * c); l.waste_value = r2(l.waste_qty * c);
    l.variance_value = r2(l.actual_value - l.theo_value); l.unexplained_value = r2(l.variance_value - l.waste_value);
    if (!l.food && !p.packaging_in_food_cost) continue;
    tA += l.actual_value; tT += l.theo_value; tW += l.waste_value; tOpenT += l.theo_qty * (ucOpen[l.item_id] ?? c);
  }
  const all = [...lines.values()].filter((l) => l.actual_qty || l.theo_qty || l.waste_qty || l.opening || l.closing)
    .sort((a, b) => Math.abs(b.variance_value) - Math.abs(a.variance_value));
  const pct = (v: number) => (net > 0 ? r2((v / net) * 100) : null);
  const target = p.targets[loc] ?? null, aPct = complete ? pct(tA) : null, tPct = pct(tT), oPct = pct(tOpenT);

  // Data gaps: anything that makes the numbers less certain is named, with its size where it has one.
  const gaps: Gap[] = [];
  if (!opening) gaps.push({ code: 'no_opening_count', severity: 'high', en: `No approved opening count for ${from}: actual usage can't be calculated.`, ar: `لا يوجد جرد افتتاحي معتمد في ${from}: لا يمكن حساب الاستهلاك الفعلي.` });
  if (!closing) gaps.push({ code: 'no_closing_count', severity: 'high', en: `No approved closing count for ${to}: actual usage can't be calculated.`, ar: `لا يوجد جرد ختامي معتمد في ${to}: لا يمكن حساب الاستهلاك الفعلي.` });
  const pendingInv = d.invoices.filter((i) => i.status === 'review' && i.location_id === loc && (i.invoice_date || '') >= from && (i.invoice_date || '') <= to);
  if (pendingInv.length) gaps.push({ code: 'invoices_in_review', severity: 'medium', en: `${pendingInv.length} invoice(s) for this location are still in review and not in the receipts.`, ar: `${pendingInv.length} فاتورة لهذا الموقع ما زالت قيد المراجعة وغير محتسبة.`, value: r2(pendingInv.reduce((s, i) => s + (i.subtotal || 0), 0)), refs: pendingInv.map((i) => i.id) });
  const transit = d.transfers.filter((t) => t.to_loc === loc && ['dispatched', 'partially_received'].includes(t.status) && (t.dispatched_at || '') <= END(to));
  if (transit.length) gaps.push({ code: 'in_transit', severity: 'medium', en: `${transit.length} transfer(s) to this location are not fully received; what is still in transit isn't in the actual figure.`, ar: `${transit.length} تحويل إلى هذا الموقع لم يُستلم بالكامل؛ الكمية التي ما زالت في الطريق غير محتسبة.`, refs: transit.map((t) => t.code) });
  if (uncovered.size) gaps.push({ code: 'uncovered_sales', severity: sales.uncovered_net > net * 0.01 ? 'medium' : 'low', en: `SAR ${r2(sales.uncovered_net).toLocaleString('en')} of sales have no recipe (${[...uncovered.values()].map((u) => u.name_en).join(', ')}); their ingredients appear as variance.`, ar: `مبيعات بقيمة ${r2(sales.uncovered_net).toLocaleString('en')} ريال بلا وصفة؛ تظهر مكوناتها ضمن الفرق.`, value: r2(sales.uncovered_net) });
  const openMerges = d.merges.filter((m) => m.status === 'open' && (lines.has(m.drop_id) || lines.has(m.keep_id)));
  if (openMerges.length) gaps.push({ code: 'duplicate_codes', severity: 'medium', en: `${openMerges.length} possible duplicate item code(s) are active here; usage may be booked under one code and expected under another.`, ar: `${openMerges.length} كود صنف مكرر محتمل نشط هنا؛ قد يُسجل الاستهلاك تحت كود ويُتوقع تحت آخر.`, refs: openMerges.map((m) => m.id) });
  const noCost = all.filter((l) => l.unit_cost == null);
  if (noCost.length) gaps.push({ code: 'no_unit_cost', severity: 'medium', en: `${noCost.length} item(s) have no approved price, so they are valued at zero.`, ar: `${noCost.length} صنف بلا سعر معتمد، فقُيّمت بصفر.`, refs: noCost.map((l) => l.item_id) });
  if (!p.vat_confirmed) gaps.push({ code: 'vat_unconfirmed', severity: 'low', en: 'Input VAT treatment is not confirmed by the client; costs use invoice amounts before VAT.', ar: 'معالجة ضريبة المدخلات غير مؤكدة من العميل؛ التكاليف محسوبة قبل الضريبة.' });
  const confidence = !complete ? 'low' : gaps.some((g) => g.severity === 'medium' || g.severity === 'high') ? 'medium' : 'high';

  return {
    engine_version: ENGINE_VERSION, location_id: loc, kind: L.kind, period_from: from, period_to: to,
    method: {
      valuation: method, label: VALUATION_LABEL[method],
      formulas: [
        'Actual quantity = opening count + purchase receipts + transfers in + production output − transfers out − returns − closing count',
        L.kind === 'kitchen' ? 'Theoretical quantity = batch output × kitchen recipe (effective on the batch date)' : 'Theoretical quantity = POS quantity × recipe version effective on the sale date',
        'Food cost % = cost ÷ net food sales × 100 (net = after discounts, before VAT)',
        'Variance = actual − theoretical; unexplained = variance − recorded waste',
      ],
      treatments: [
        p.staff_meals === 'consumption_only' ? 'Staff meals: ingredients count as expected usage; no sales value' : 'Staff meals: excluded from expected usage (they appear as variance)',
        'Complimentary items: ingredients count as expected usage; no sales value',
        p.refunds === 'consumption_kept' ? 'Refunds: sales value reversed, ingredients still count as used' : 'Refunds: sales value and ingredients reversed',
        p.packaging_in_food_cost ? 'Packaging: included in food cost' : 'Packaging and other non-food items: shown, but excluded from food cost',
        'Internal transfers: an issue at one location is a receipt at another, so group totals do not double-count them',
      ],
    },
    complete, confidence, net_sales: r2(net), sales: { ...sales, uncovered_net: r2(sales.uncovered_net) },
    totals: {
      actual_value: r2(tA), theo_value: r2(tT), variance_value: r2(tA - tT), waste_value: r2(tW), unexplained_value: r2(tA - tT - tW),
      actual_pct: aPct, theo_pct: tPct, variance_pts: aPct != null && tPct != null ? r2(aPct - tPct) : null, target_pct: target,
      gap_to_target_pts: aPct != null && target != null ? r2(aPct - target) : null,
      theo_pct_at_opening_prices: oPct, price_effect_pts: tPct != null && oPct != null ? r2(tPct - oPct) : null,
    },
    lines: all, gaps, uncovered: [...uncovered.values()],
    lineage: { opening_count: opening?.id || null, closing_count: closing?.id || null, movements: nMov, sales_lines: nSales, batches: nBatches, prices: d.prices.filter((x) => x.effective <= to).length },
  };
}

export interface Driver { item_id: string; name_en: string; name_ar: string; variance_value: number; pts: number | null; qty_gap: number; unit: string; waste_value: number; unexplained_value: number; facts: string[]; hypotheses: string[]; sources: string[] }
/** The biggest contributors to the variance, each with facts (from records) and hypotheses (labelled, never stated as fact). */
export function drivers(d: Data, run: CostRun, top = 5): Driver[] {
  const dup = (id: string) => d.merges.find((m) => m.status === 'open' && (m.keep_id === id || m.drop_id === id));
  return run.lines.filter((l) => l.food || d.policy.packaging_in_food_cost).slice(0, top).map((l) => {
    const facts = [`Actual ${l.actual_qty} ${l.unit} vs theoretical ${l.theo_qty} ${l.unit} (${l.actual_qty - l.theo_qty >= 0 ? '+' : ''}${r3(l.actual_qty - l.theo_qty)} ${l.unit}) at SAR ${l.unit_cost ?? '—'}/${l.unit}`];
    if (l.waste_qty) facts.push(`Recorded waste ${l.waste_qty} ${l.unit} (SAR ${l.waste_value})`);
    const hypotheses: string[] = [];
    const m = dup(l.item_id);
    if (m) hypotheses.push(`Possible duplicate code: open merge proposal ${m.id} (${m.keep_id} / ${m.drop_id}); usage may sit under the other code`);
    if (l.variance_value > 0 && l.unexplained_value > 0) hypotheses.push('Unexplained usage: could be over-portioning, unrecorded waste, an off-menu use (events) or a count error; not confirmed');
    if (l.variance_value < 0 && !m) hypotheses.push('Usage below the recipe: could be under-portioning, a stale recipe or a count error; not confirmed');
    if (run.uncovered.length && l.variance_value > 0) hypotheses.push(`Some of it may come from sales without a recipe (${run.uncovered.map((u) => u.name_en).join(', ')})`);
    return { item_id: l.item_id, name_en: l.name_en, name_ar: l.name_ar, variance_value: l.variance_value, pts: run.net_sales > 0 ? r2((l.variance_value / run.net_sales) * 100) : null, qty_gap: r3(l.actual_qty - l.theo_qty), unit: l.unit, waste_value: l.waste_value, unexplained_value: l.unexplained_value, facts, hypotheses, sources: l.sources.slice(0, 8) };
  });
}

/** Group view, consolidated: internal transfers and kitchen production are not counted twice.
 *  Raw items: opening (all locations, plus in transit) + external purchases − returns − closing (all, plus in transit).
 *  Kitchen items: only the change in their stock counts, because the raw items they are made from are already counted.
 *  Expected usage: the branches' theoretical usage (the kitchen's own recipe usage is internal). */
export function groupRun(d: Data) {
  const runs = d.locations.map((l) => costRun(d, l.id));
  const from = d.period_from, to = d.period_to;
  const uc = unitCosts(d, from, to, d.policy.valuation);
  const transit = (t: string) => {
    const out: Record<string, number> = {};
    for (const m of d.movements) {
      if (m.event_at > t) continue;
      const q = m.type === 'transfer_dispatch' ? m.qty_base : m.type === 'transfer_receipt' || m.type === 'transfer_loss' ? -m.qty_base : 0;
      if (q) { const c = canonical(d, m.item_id); out[c] = (out[c] || 0) + q; }
    }
    return out;
  };
  const t0 = transit(`${from}T00:00:00`), t1 = transit(END(to));
  const qty: Record<string, number> = {};
  const addQ = (i: string, q: number) => { const c = canonical(d, i); qty[c] = (qty[c] || 0) + q; };
  for (const k of d.counts) { if (k.kind === 'opening' && k.count_date === from) for (const [i, q] of Object.entries(k.lines)) addQ(i, q); if (k.kind === 'closing' && k.count_date === to) for (const [i, q] of Object.entries(k.lines)) addQ(i, -q); }
  for (const [i, q] of Object.entries(t0)) addQ(i, q);
  for (const [i, q] of Object.entries(t1)) addQ(i, -q);
  for (const m of d.movements) {
    if (m.event_at < START(from) || m.event_at > END(to)) continue;
    if (m.type === 'purchase_receipt') addQ(m.item_id, m.qty_base);
    if (m.type === 'return_to_supplier') addQ(m.item_id, -m.qty_base);
    if (m.type === 'production_output') addQ(m.item_id, m.qty_base); // kitchen output: with the line below, only the stock change remains
  }
  let actual = 0;
  for (const [i, q] of Object.entries(qty)) {
    const it = d.items.find((x) => x.id === i);
    if (it && !it.food && !d.policy.packaging_in_food_cost) continue;
    const v = q * (uc[i] ?? 0);
    actual += it?.kind === 'prep' ? v - d.movements.filter((m) => m.type === 'production_output' && canonical(d, m.item_id) === i && m.event_at >= START(from) && m.event_at <= END(to)).reduce((s, m) => s + m.qty_base * (uc[i] ?? 0), 0) : v;
  }
  const branches = runs.filter((r) => r.kind === 'branch');
  const net = branches.reduce((s, r) => s + r.net_sales, 0), theo = branches.reduce((s, r) => s + r.totals.theo_value, 0);
  return { runs, net_sales: r2(net), actual_value: r2(actual), theo_value: r2(theo), variance_value: r2(actual - theo),
    actual_pct: net ? r2((actual / net) * 100) : null, theo_pct: net ? r2((theo / net) * 100) : null,
    note: 'Consolidated: transfers between locations and kitchen production are internal and are not double-counted.' };
}

/** Monthly break-even sales. Needs client-approved fixed costs and other variable costs: without them, says what is missing. */
export function breakEven(d: Data, run: CostRun) {
  const fixed = d.policy.fixed_costs[run.location_id], other = d.policy.other_variable_pct[run.location_id];
  const missing: string[] = [];
  if (fixed == null) missing.push('Monthly fixed costs (rent, salaries, utilities…) approved by finance');
  if (other == null) missing.push('Other variable costs as % of net sales (delivery fees, card fees, packaging…)');
  if (run.totals.actual_pct == null) missing.push('A complete actual food-cost figure (opening and closing counts)');
  if (missing.length) return { available: false as const, missing };
  const cm = 1 - run.totals.actual_pct! / 100 - other! / 100;
  if (cm <= 0) return { available: false as const, missing: ['Contribution margin is zero or negative with these inputs'] };
  const days = (Date.parse(run.period_to) - Date.parse(run.period_from)) / 86_400_000 + 1;
  const monthlySales = run.net_sales / days * 30;
  return { available: true as const, fixed: fixed!, other_pct: other!, food_pct: run.totals.actual_pct!, contribution_margin_pct: r2(cm * 100),
    break_even_monthly: r2(fixed! / cm), current_monthly_run_rate: r2(monthlySales), headroom_pct: r2((monthlySales / (fixed! / cm) - 1) * 100) };
}
