// Profit studio: analytics that turn the cost engine's numbers into ranked, quantified actions to grow sales, cut cost
// and waste, while guarding quality. Every estimate states its method and a confidence; nothing is promised. All figures
// are monthly (the 28-day period scaled to 30 days) and come from records, recipes and approved prices.
import { breakEven, cachedRuns, canonical, costRun, unitCosts, versionOn } from '../cost.ts';
import { addDays, daysBetween, weekday } from '../dates.ts';
import { dailyUsage } from '../forecast.ts';
import { positions } from '../ledger.ts';
import type { LlmEnv } from '../llm.ts';
import type { Data } from '../types.ts';
import { nearExpiry } from './expiry.ts';
import { dishCosts } from './menu.ts';
import { portionSummary } from './portion.ts';
import { seasonalForecast } from './seasonal.ts';
import { benchmark } from './suppliers.ts';
import { grounded } from './write.ts';

const r0 = (n: number) => Math.round(n), r1 = (n: number) => Math.round(n * 10) / 10, r2 = (n: number) => Math.round(n * 100) / 100;
const month = (d: Data) => 30 / (daysBetween(d.period_from, d.period_to) + 1);
const branches = (d: Data) => d.locations.filter((l) => l.kind === 'branch').map((l) => l.id);
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAINS = new Set(['burgers', 'pizza', 'pasta', 'shawarma']);

/** Per-dish economics for one branch: net price, cost per portion, margin, quantity, contribution. */
export function dishEconomics(d: Data, loc: string) {
  const costs = dishCosts(d);
  const qty: Record<string, number> = {};
  for (const s of d.sales) if (s.location_id === loc && s.flag === 'normal' && s.sale_date >= d.period_from && s.sale_date <= d.period_to) qty[s.menu_item_id] = (qty[s.menu_item_id] || 0) + s.qty;
  return d.menu.map((m) => {
    const r = d.recipes.find((x) => x.menu_item_id === m.id && x.kind !== 'prep'), v = r ? versionOn(r, d.today) : null;
    if (!v) return null;
    const cost = v.lines.reduce((s, l) => s + l.qty_base * (costs[canonical(d, l.item_id)] || 0), 0), net = m.price / 1.15;
    return { id: m.id, name_en: m.name_en, name_ar: m.name_ar, category: m.category, price: m.price, net: r2(net), cost: r2(cost), margin: r2(net - cost), qty: qty[m.id] || 0, contribution: r2((net - cost) * (qty[m.id] || 0)) };
  }).filter(Boolean) as { id: string; name_en: string; name_ar: string; category: string; price: number; net: number; cost: number; margin: number; qty: number; contribution: number }[];
}

/** Gross profit view per branch, by weekday, and its best and weakest dishes. */
export function branchPnl(d: Data, loc: string) {
  const run = costRun(d, loc), dishes = dishEconomics(d, loc), k = month(d);
  const byDay: number[] = Array(7).fill(0), days: number[] = Array(7).fill(0), seen = new Set<string>();
  for (const s of d.sales) if (s.location_id === loc && s.sale_date >= d.period_from && s.sale_date <= d.period_to && s.flag === 'normal') { byDay[weekday(s.sale_date)] += s.net; if (!seen.has(s.sale_date)) { seen.add(s.sale_date); days[weekday(s.sale_date)]++; } }
  const avgDay = run.net_sales / Math.max(1, seen.size);
  const weekdays = byDay.map((v, i) => ({ day: WD[i], avg_sales: r0(v / Math.max(1, days[i])), vs_average_pct: r1(((v / Math.max(1, days[i])) / avgDay - 1) * 100) }));
  const gp = run.net_sales - run.totals.actual_value;
  return { location: loc, net_sales_month: r0(run.net_sales * k), food_cost_month: r0(run.totals.actual_value * k), gross_profit_month: r0(gp * k), gp_pct: r1((gp / run.net_sales) * 100), food_cost_pct: run.totals.actual_pct,
    weekdays, top_contributors: [...dishes].sort((a, b) => b.contribution - a.contribution).slice(0, 3), break_even: breakEven(d, run) };
}

/** Add-on sales: sides, drinks and desserts per main, benchmarked across branches. The best branch is the target. */
export function attachGaps(d: Data) {
  const k = month(d), out: any[] = [];
  const econ = Object.fromEntries(branches(d).map((b) => [b, dishEconomics(d, b)]));
  const mains = (b: string) => econ[b].filter((x) => MAINS.has(x.category)).reduce((s, x) => s + x.qty, 0);
  for (const add of econ[branches(d)[0]].filter((x) => !MAINS.has(x.category) && x.category !== 'events')) {
    const rates = branches(d).map((b) => ({ b, rate: (econ[b].find((x) => x.id === add.id)?.qty || 0) / Math.max(1, mains(b)) }));
    const best = rates.sort((a, b) => b.rate - a.rate)[0];
    for (const r of rates) {
      if (r.b === best.b || r.rate >= best.rate * 0.93) continue;
      const extra = (best.rate - r.rate) * mains(r.b), margin = econ[r.b].find((x) => x.id === add.id)!.margin;
      out.push({ location: r.b, menu_item_id: add.id, name_en: add.name_en, rate: r2(r.rate), best_rate: r2(best.rate), best_location: best.b, extra_units_month: r0(extra * k), gp_month: r0(extra * margin * k),
        how: `Suggest ${add.name_en.toLowerCase()} with every main (menu prompt on the POS, a combo price, staff script); target ${r2(best.rate)} per main, as at the other branch.` });
    }
  }
  return out.sort((a, b) => b.gp_month - a.gp_month);
}

/** Price tests: for the busiest dishes, the gain from +1 and +2 SAR and the volume loss at which the change breaks even. */
export function priceTests(d: Data, loc: string) {
  const k = month(d);
  return dishEconomics(d, loc).filter((x) => x.qty > 0).sort((a, b) => b.qty - a.qty).slice(0, 5).map((x) => ({
    menu_item_id: x.id, name_en: x.name_en, price: x.price, qty_month: r0(x.qty * k), margin: x.margin,
    tests: [1, 2].map((inc) => { const dn = inc / 1.15; return { new_price: x.price + inc, gp_month_if_no_loss: r0(dn * x.qty * k), breakeven_volume_loss_pct: r1((dn / (x.margin + dn)) * 100) }; }),
  }));
}

/** Mix shift: moving a share of orders to a higher-margin dish in the same category (by menu placement or staff suggestion). */
export function mixShift(d: Data, loc: string, share = 0.1) {
  const k = month(d), e = dishEconomics(d, loc), out: any[] = [];
  for (const cat of new Set(e.filter((x) => MAINS.has(x.category)).map((x) => x.category))) {
    const items = e.filter((x) => x.category === cat && x.qty > 0);
    const best = [...items].sort((a, b) => b.margin - a.margin)[0];
    for (const x of items) if (x.id !== best.id && best.margin > x.margin + 0.5) out.push({ category: cat, from: x.name_en, to: best.name_en, share_pct: share * 100, gp_month: r0(share * x.qty * (best.margin - x.margin) * k),
      how: `Feature ${best.name_en} first on the menu and in staff suggestions; ${r0(share * 100)}% of ${x.name_en} orders moving is the assumption.` });
  }
  return out.sort((a, b) => b.gp_month - a.gp_month);
}

/** Waste: recorded waste by item and reason, kitchen over-production, and stock at risk of expiry. */
export function wasteAnalytics(d: Data) {
  const k = month(d), uc = unitCosts(d, d.period_from, d.period_to, d.policy.valuation);
  const rows: Record<string, { location: string; item_id: string; name_en: string; reason: string; qty: number; value: number }> = {};
  for (const w of d.waste.filter((x) => x.at.slice(0, 10) >= d.period_from && x.at.slice(0, 10) <= d.period_to)) {
    const key = `${w.location_id}|${w.item_id}|${w.reason}`, v = w.qty_base * (uc[canonical(d, w.item_id)] || 0);
    rows[key] ||= { location: w.location_id, item_id: w.item_id, name_en: d.items.find((i) => i.id === w.item_id)?.name_en || w.item_id, reason: w.reason, qty: 0, value: 0 };
    rows[key].qty = r2(rows[key].qty + w.qty_base); rows[key].value = r2(rows[key].value + v);
  }
  const pareto = Object.values(rows).sort((a, b) => b.value - a.value);
  const total = pareto.reduce((s, x) => s + x.value, 0);
  let cum = 0; const top80 = pareto.filter((x) => { const keep = cum < total * 0.8; cum += x.value; return keep; });
  // Kitchen over-production: kitchen items made but neither sent out nor counted (lost at the kitchen).
  const ck = d.locations.find((l) => l.kind === 'kitchen');
  const ckRun = ck ? costRun(d, ck.id) : null;
  const overprod = ckRun ? ckRun.lines.filter((l) => d.items.find((i) => i.id === l.item_id)?.kind === 'prep' && l.actual_qty > 0).map((l) => ({ item_id: l.item_id, name_en: l.name_en, qty: l.actual_qty, value_month: r0(l.actual_value * k), produced: l.production_out })) : [];
  const expiry = nearExpiry(d).map((f) => ({ location: f.location_id, item_id: f.item_id, name_en: f.name_en, surplus: f.surplus, value: r0(f.surplus * (uc[canonical(d, f.item_id)] || 0)), days_left: f.days_left }));
  const purchases = d.movements.filter((m) => m.type === 'purchase_receipt' && m.event_at >= `${d.period_from}T00:00:00` && m.event_at <= `${d.period_to}T23:59:59`).reduce((s, m) => s + m.qty_base * (m.unit_cost || 0), 0);
  return { recorded_month: r0(total * k), recorded_pct_of_purchases: r2((total / Math.max(1, purchases)) * 100), pareto: pareto.slice(0, 8), top80_count: top80.length,
    by_reason: Object.entries(pareto.reduce((a: Record<string, number>, x) => ((a[x.reason] = (a[x.reason] || 0) + x.value), a), {})).map(([reason, v]) => ({ reason, value_month: r0(v * k) })).sort((a, b) => b.value_month - a.value_month),
    kitchen_overproduction: overprod, expiry_at_risk: expiry };
}

/** Tomorrow's kitchen production: what the branches will need (forecast), less what the kitchen and branches already hold. */
export function productionPlan(d: Data, date = d.today) {
  const pos = positions(d), out: any[] = [];
  for (const r of d.recipes.filter((x) => x.kind === 'prep' && x.output_item_id)) {
    const v = versionOn(r, date); if (!v) continue;
    const item = r.output_item_id!;
    let need = 0;
    for (const b of branches(d)) { const series = dailyUsage(d, b)[item]; if (series) need += seasonalForecast(series, d.period_from, daysBetween(d.period_to, date) + 2).daily.slice(-2).reduce((s, x) => s + x.qty, 0); }
    const held = pos.filter((p) => p.item_id === item).reduce((s, p) => s + Math.max(0, p.on_hand), 0);
    const batches = d.batches.filter((b) => b.recipe_id === r.id && b.batch_date >= addDays(d.period_to, -13));
    const shipped = d.movements.filter((m) => m.type === 'transfer_dispatch' && m.item_id === item && m.from_loc === d.locations.find((l) => l.kind === 'kitchen')?.id && m.event_at >= `${addDays(d.period_to, -13)}T00:00:00`).reduce((s, m) => s + m.qty_base, 0);
    const made = batches.reduce((s, b) => s + b.output_qty, 0);
    out.push({ recipe_id: r.id, item_id: item, name_en: d.items.find((i) => i.id === item)?.name_en, need_next_2_days: r1(need), held: r1(held), make: Math.max(0, Math.ceil((need - held) * 2) / 2), batch_size: v.output_qty,
      last_2_weeks: { made: r1(made), shipped: r1(shipped), over_pct: made ? r1(((made - shipped) / made) * 100) : null } });
  }
  return out;
}

/** Quality guardrails: signals that a saving is hurting the guest experience. */
export function quality(d: Data, loc: string) {
  const items = d.sales.filter((s) => s.location_id === loc && s.flag === 'normal' && s.sale_date >= d.period_from && s.sale_date <= d.period_to).reduce((s, x) => s + x.qty, 0) || 1;
  const pe = d.posEvents.filter((e) => e.location_id === loc);
  const per1000 = (n: number) => r2((n / items) * 1000);
  const refunds = pe.filter((e) => e.kind === 'refund').reduce((s, e) => s + e.qty, 0), voids = pe.filter((e) => e.kind === 'void').reduce((s, e) => s + e.qty, 0);
  const comps = d.sales.filter((s) => s.location_id === loc && s.flag === 'comp').reduce((s, x) => s + x.qty, 0);
  const checks = d.portionChecks.filter((c) => c.location_id === loc && (c.method === 'scale' || c.confidence >= 0.6));
  const within = checks.filter((c) => Math.abs(c.measured_g / c.standard_g - 1) <= 0.1).length;
  const under = portionSummary(d, loc).filter((p) => p.flag === 'under');
  const spoil = d.waste.filter((w) => w.location_id === loc && w.reason === 'spoilage').length, allW = d.waste.filter((w) => w.location_id === loc).length;
  return { location: loc, refunds_per_1000: per1000(refunds), comps_per_1000: per1000(comps), voids_per_1000: per1000(voids), portion_compliance_pct: checks.length ? r1((within / checks.length) * 100) : null, portion_checks: checks.length,
    under_portioned: under.map((u) => u.name), spoilage_share_pct: allW ? r1((spoil / allW) * 100) : null,
    guardrails: ['Never cut a portion below the recipe standard to save cost: fix over-portioning back to standard only.', 'Watch refunds and complimentary items per 1,000 sold after any change; a rise means quality slipped.', 'A cheaper supplier is trialled on one branch with a taste test before switching.'] };
}

export interface Opportunity { id: string; area: 'sales' | 'cost' | 'waste' | 'quality'; title: string; location: string | null; gp_month: number; one_off?: boolean; confidence: 'high' | 'medium' | 'low'; effort: 'low' | 'medium' | 'high'; owner: string; method: string; actions: string[]; kpi: string; guardrail: string; overlaps?: string }

/** The ranked profit plan: every quantified opportunity from the analyses above, with its method and confidence. */
export function opportunities(d: Data): Opportunity[] { return cachedRuns(() => opportunitiesRaw(d)); }
function opportunitiesRaw(d: Data): Opportunity[] {
  const k = month(d), out: Opportunity[] = [];
  const name = (id: string | null) => (id ? d.locations.find((l) => l.id === id)?.name_en || id : 'Group');
  for (const b of branches(d)) {
    const run = costRun(d, b), unexplained = Math.max(0, run.totals.unexplained_value);
    if (unexplained > 0) out.push({ id: `usage-${b}`, area: 'cost', title: `Bring usage back to the recipes at ${name(b)}`, location: b, gp_month: r0(unexplained * 0.5 * k), confidence: 'medium', effort: 'medium', owner: 'Branch manager',
      method: `Half of the unexplained usage (SAR ${r0(unexplained * k)} a month) recovered; the first half is usually portioning and recording.`, actions: ['Weigh 5 portions of the top drivers this week', 'Spot-count the count-plan items daily for 2 weeks', 'Log waste every closing shift (voice logging)'], kpi: 'Variance pts (actual − theoretical)', guardrail: 'Portions back to standard, never below it' });
    const ps = portionSummary(d, b).filter((p) => p.flag === 'over');
    for (const p of ps) {
      const used = dailyUsage(d, b)[canonical(d, p.item_id)]?.reduce((s, x) => s + x, 0) || 0;
      const uc = unitCosts(d, d.period_from, d.period_to, d.policy.valuation)[canonical(d, p.item_id)] || 0;
      const dishShare = (dishEconomics(d, b).find((x) => x.id === p.menu_item_id)?.qty || 0) * (p.standard_g / 1000) / Math.max(0.001, used);
      out.push({ id: `portion-${b}-${p.menu_item_id}`, area: 'cost', title: `${p.name}: portion ${p.item} back to ${p.standard_g} g at ${name(b)}`, location: b, gp_month: r0(used * Math.min(1, dishShare) * (p.avg_pct / 100 - 1) * uc * k), confidence: 'high', effort: 'low', owner: 'Head chef',
        method: `${p.n} weighed checks average ${p.avg_pct}% of standard; saving = the excess on this dish's share of ${p.item}.`, actions: ['Portion scoops or scales at the station', 'Re-check 5 portions a week'], kpi: 'Portion compliance %', guardrail: 'Standard portion, checked against refunds', overlaps: `usage-${b}` });
    }
  }
  const ck = d.locations.find((l) => l.kind === 'kitchen');
  if (ck) { const r = costRun(d, ck.id), raw = r.lines.filter((l) => d.items.find((i) => i.id === l.item_id)?.kind === 'raw' && l.unexplained_value > 0).reduce((s, l) => s + l.unexplained_value, 0);
    if (raw > 0) out.push({ id: 'yield-CK', area: 'cost', title: 'Raise kitchen yield to the recipe standard', location: ck.id, gp_month: r0(raw * 0.6 * k), confidence: 'medium', effort: 'medium', owner: 'Kitchen manager',
      method: `Raw ingredients used above the kitchen recipes: SAR ${r0(raw * k)} a month; 60% recovered by a yield test and trimming standard.`, actions: ['Yield test on chicken breast with the supplier’s product', 'Trim and cook-loss standard posted at the station'], kpi: 'Kitchen yield %', guardrail: 'Same cooked weight per portion' }); }
  const b2 = benchmark(d);
  for (const a of b2.alternatives) out.push({ id: `supplier-${a.item_id}`, area: 'cost', title: `${a.name_en}: price review or trial with ${d.suppliers.find((s) => s.id === a.alternative.supplier_id)?.name_en}`, location: null, gp_month: r0(a.saving_month), confidence: a.alternative.source === 'quote' ? 'medium' : 'high', effort: 'low', owner: 'Procurement',
    method: `SAR ${a.saving_per_unit}/${a.unit} lower ${a.alternative.source} × current monthly usage.`, actions: ['Ask the current supplier to match', 'Trial the alternative at one branch with a taste test'], kpi: 'Price per kg', guardrail: 'Same specification and a blind taste test' });
  for (const c of b2.creep) out.push({ id: `creep-${c.item_id}`, area: 'cost', title: `${c.name_en}: stop the slow price creep`, location: null, gp_month: r0(c.cost_month), confidence: 'high', effort: 'low', owner: 'Procurement',
    method: `+${c.pct_per_30_days}% per 30 days over ${c.invoices} invoices; monthly cost of the rise so far.`, actions: ['Agree a fixed price for 3 months'], kpi: 'Price per unit', guardrail: 'Same product and grade' });
  const w = wasteAnalytics(d);
  for (const o of w.kitchen_overproduction.filter((x) => x.value_month > 50)) out.push({ id: `overprod-${o.item_id}`, area: 'waste', title: `Make ${o.name_en} to the forecast, not by habit`, location: ck?.id || null, gp_month: r0(o.value_month * 0.7), confidence: 'medium', effort: 'low', owner: 'Kitchen manager',
    method: `Made but neither sent nor counted: SAR ${o.value_month} a month; 70% avoided by producing to the daily plan.`, actions: ['Use the production plan each morning', 'Smaller, more frequent batches for short-life items'], kpi: 'Kitchen over-production %', guardrail: 'No stock-outs at branches (track urgent requests)' });
  for (const e of w.expiry_at_risk.filter((x) => x.value > 20)) out.push({ id: `expiry-${e.location}-${e.item_id}`, area: 'waste', title: `Use ${e.name_en} before it expires (${name(e.location)})`, location: e.location, gp_month: r0(e.value), one_off: true, confidence: 'high', effort: 'low', owner: 'Branch manager',
    method: `Surplus that won’t be used in ${e.days_left} day(s), at cost (one-off).`, actions: ['Daily special or transfer (see Use before expiry)', 'Lower the par level for this item'], kpi: 'Spoilage waste', guardrail: 'Only within shelf life' });
  for (const a of attachGaps(d)) out.push({ id: `attach-${a.location}-${a.menu_item_id}`, area: 'sales', title: `${a.name_en}: ${a.rate} → ${a.best_rate} per main at ${name(a.location)}`, location: a.location, gp_month: a.gp_month, confidence: 'medium', effort: 'low', owner: 'Branch manager',
    method: `Benchmark: ${name(a.best_location)} already sells ${a.best_rate} per main; gross profit of the extra units at the current margin.`, actions: [a.how], kpi: `${a.name_en} per main`, guardrail: 'Offer, never add without asking' });
  for (const b of branches(d)) {
    const m = mixShift(d, b)[0]; if (m && m.gp_month > 100) out.push({ id: `mix-${b}-${m.category}`, area: 'sales', title: `Steer ${m.category} orders toward ${m.to} at ${name(b)}`, location: b, gp_month: m.gp_month, confidence: 'low', effort: 'low', owner: 'Branch manager', method: `${m.share_pct}% of ${m.from} orders moving to ${m.to} (assumption) × margin difference.`, actions: [m.how], kpi: 'Mix % of the higher-margin dish', guardrail: 'Recommend, never push' });
    const pt = priceTests(d, b)[0]; if (pt) out.push({ id: `price-${b}-${pt.menu_item_id}`, area: 'sales', title: `Test ${pt.name_en} at SAR ${pt.tests[0].new_price} at ${name(b)}`, location: b, gp_month: r0(pt.tests[0].gp_month_if_no_loss * 0.5), confidence: 'low', effort: 'low', owner: 'Executive',
      method: `+SAR 1 on ${pt.qty_month} portions a month; half the no-loss gain assumed. It still pays unless volume falls more than ${pt.tests[0].breakeven_volume_loss_pct}%.`, actions: ['Two-week test at one branch, the other as control'], kpi: 'Portions per day vs control branch', guardrail: `Stop if volume falls more than ${pt.tests[0].breakeven_volume_loss_pct}%` });
    const weak = branchPnl(d, b).weekdays.filter((x) => x.vs_average_pct < -8).sort((a, c) => a.vs_average_pct - c.vs_average_pct)[0];
    if (weak) { const pnl = branchPnl(d, b); const daily = pnl.net_sales_month / 30, gpPct = pnl.gp_pct / 100;
      out.push({ id: `weekday-${b}`, area: 'sales', title: `Lift ${weak.day} sales at ${name(b)} (${weak.vs_average_pct}% vs average)`, location: b, gp_month: r0(daily * 0.05 * gpPct * 4.3), confidence: 'low', effort: 'medium', owner: 'Marketing',
        method: `A 5% lift on ${weak.day}s (assumption) at the branch’s gross-profit rate.`, actions: [`${weak.day} offer on a high-margin dish`, 'Delivery-app promotion on that day'], kpi: `${weak.day} net sales`, guardrail: 'Discount only high-margin dishes' }); }
  }
  for (const b of branches(d)) { const q = quality(d, b); if (q.portion_compliance_pct != null && q.portion_compliance_pct < 70) out.push({ id: `quality-${b}`, area: 'quality', title: `Portion consistency at ${name(b)}: ${q.portion_compliance_pct}% within ±10%`, location: b, gp_month: 0, confidence: 'high', effort: 'low', owner: 'Head chef', method: 'Consistency protects the guest experience and the recipe cost at the same time.', actions: ['Station guides with photos of the standard plate'], kpi: 'Portion compliance %', guardrail: 'Refunds per 1,000 not rising' }); }
  const conf = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => b.gp_month - a.gp_month || conf[a.confidence] - conf[b.confidence]);
}

/** What-if: the selected opportunities together, with overlaps counted once, against the group's monthly gross profit. */
export function simulate(d: Data, ids: string[]) {
  const all = opportunities(d), chosen = all.filter((o) => ids.includes(o.id));
  const counted = chosen.filter((o) => !o.one_off && !(o.overlaps && ids.includes(o.overlaps)));
  const oneOff = chosen.filter((o) => o.one_off).reduce((s, o) => s + o.gp_month, 0);
  const k = month(d);
  const runs = branches(d).map((b) => costRun(d, b));
  const sales = runs.reduce((s, r) => s + r.net_sales, 0) * k, food = runs.reduce((s, r) => s + r.totals.actual_value, 0) * k;
  const costCut = counted.filter((o) => o.area === 'cost' || o.area === 'waste').reduce((s, o) => s + o.gp_month, 0), salesGp = counted.filter((o) => o.area === 'sales').reduce((s, o) => s + o.gp_month, 0);
  return { selected: chosen.length, counted: counted.length, skipped_overlaps: chosen.filter((o) => !o.one_off && !counted.includes(o)).map((o) => o.id), one_off_saving: r0(oneOff), gp_month_now: r0(sales - food), gp_month_after: r0(sales - food + costCut + salesGp), uplift_month: r0(costCut + salesGp),
    food_cost_pct_now: r1((food / sales) * 100), food_cost_pct_after: r1(((food - costCut) / sales) * 100), note: 'Estimates on the demo’s fictional data, using each opportunity’s stated method; sales opportunities add gross profit, cost and waste ones reduce food cost. Overlapping items are counted once; one-off savings (stock about to expire) are shown separately.' };
}

/** A short advisory note on the top opportunities (rules-written; a model may reword it with the same numbers). */
export async function advisor(env: LlmEnv & { AI_OFF?: boolean }, d: Data, lang: 'en' | 'ar', visible: (o: Opportunity) => boolean = () => true) {
  const top = opportunities(d).filter((o) => o.gp_month > 0 && !o.one_off && visible(o)).slice(0, 5);
  const facts = top.map((o) => `${o.title}: about SAR ${o.gp_month} a month (${o.confidence} confidence, ${o.effort} effort, owner ${o.owner})`);
  const en = `Five moves for this month, largest first:\n${top.map((o, i) => `${i + 1}. ${o.title} — about SAR ${o.gp_month}/month (${o.confidence} confidence). ${o.actions[0].replace(/\.$/, '')}.`).join('\n')}\nGuardrail: savings come from bringing usage back to standard and from better buying, never from smaller portions.`;
  const ar = `خمس خطوات لهذا الشهر، الأكبر أولًا:\n${top.map((o, i) => `${i + 1}. ${o.title} — حوالي ${o.gp_month} ريال شهريًا (ثقة ${o.confidence === 'high' ? 'عالية' : o.confidence === 'medium' ? 'متوسطة' : 'منخفضة'}).`).join('\n')}\nضابط الجودة: الوفر يأتي من إعادة الاستهلاك إلى المعيار ومن الشراء الأفضل، لا من تصغير الحصص.`;
  const w = await grounded(env, facts, lang === 'ar' ? ar : en, lang, 'Write a short profit-improvement note for a restaurant group owner: a numbered list of moves and one quality guardrail.');
  return { text: w.text, by: w.by, top };
}
