// Idea 6 — Variance investigator. Goes beyond "which items": cross-checks the variance against the dishes that use
// each item, the other branch, recorded waste, events without recipes, deliveries, duplicate codes, kitchen yield,
// portion checks, price moves and POS adjustments. Every hypothesis carries its evidence and the check that would
// confirm or rule it out. Nothing here is a finding until a person checks it.
import { canonical, costRun, drivers, versionOn } from '../cost.ts';
import type { Data } from '../types.ts';
import { portionSummary } from './portion.ts';
import { duplicateProposals } from '../matching.ts';

export interface Hypothesis { rank: number; title: string; strength: 'strong' | 'moderate' | 'weak'; evidence: string[]; check: string; items: string[] }
const r1 = (n: number) => Math.round(n * 10) / 10, r0 = (n: number) => Math.round(n);

export function investigate(d: Data, loc: string) {
  const run = costRun(d, loc), top = drivers(d, run, 6).filter((x) => x.variance_value > 0);
  const others = d.locations.filter((l) => l.kind === 'branch' && l.id !== loc).map((l) => costRun(d, l.id));
  const H: Omit<Hypothesis, 'rank'>[] = [];
  const portions = portionSummary(d, loc);
  const dishesFor = (item: string) => {
    const qty: Record<string, number> = {};
    for (const s of d.sales) if (s.location_id === loc && s.sale_date >= run.period_from && s.sale_date <= run.period_to) qty[s.menu_item_id] = (qty[s.menu_item_id] || 0) + s.qty;
    const use = d.recipes.filter((r) => r.kind !== 'prep').map((r) => { const v = versionOn(r, run.period_to); const q = v?.lines.filter((l) => canonical(d, l.item_id) === item).reduce((a, l) => a + l.qty_base, 0) || 0; return { name: d.menu.find((m) => m.id === r.menu_item_id)?.name_en || r.name_en, use: q * (qty[r.menu_item_id!] || 0) }; }).filter((x) => x.use > 0);
    const tot = use.reduce((a, x) => a + x.use, 0);
    return use.sort((a, b) => b.use - a.use).slice(0, 3).map((x) => `${x.name} ${r0((x.use / tot) * 100)}%`);
  };
  for (const x of top.slice(0, 4)) {
    const line = run.lines.find((l) => l.item_id === x.item_id)!;
    const pct = line.theo_qty ? ((line.actual_qty - line.theo_qty) / line.theo_qty) * 100 : 0;
    // Compare like with like: an open duplicate-code pair counts as one item at the other branch.
    const twins = new Set([x.item_id, ...duplicateProposals(d).filter((m) => m.keep_id === x.item_id || m.drop_id === x.item_id).flatMap((m) => [m.keep_id, m.drop_id])]);
    const elsewhere = others.map((o) => { const ls = o.lines.filter((y) => twins.has(y.item_id)); const a = ls.reduce((s, y) => s + y.actual_qty, 0), t = ls.reduce((s, y) => s + y.theo_qty, 0); return t ? { loc: o.location_id, pct: ((a - t) / t) * 100, merged: ls.length > 1 } : null; }).filter(Boolean) as { loc: string; pct: number; merged: boolean }[];
    const localOnly = elsewhere.length && elsewhere.every((e) => e.pct < pct / 3);
    const pc = portions.find((p) => canonical(d, p.item_id) === x.item_id);
    const ev = [`${x.name_en}: ${r1(pct)}% above the recipes here (SAR ${r0(x.variance_value)})`, ...elsewhere.map((e) => `${d.locations.find((l) => l.id === e.loc)?.name_en}: ${r1(e.pct)}% on the same item${e.merged ? ' (its duplicate codes counted together)' : ''}`), `Mostly used in: ${dishesFor(x.item_id).join(', ') || '—'}`];
    if (pc) ev.push(`Portion checks: ${pc.n} weighed, average ${r1(pc.avg_pct)}% of standard`);
    if (x.waste_value) ev.push(`Recorded waste explains SAR ${r0(x.waste_value)} of it`);
    H.push({ title: localOnly ? `${x.name_en}: a local handling or portioning issue at this branch` : `${x.name_en}: above recipe at every branch, so the recipe standard may be wrong`,
      strength: pc && pc.avg_pct > 110 ? 'strong' : localOnly && pct > 10 ? 'strong' : pct > 5 ? 'moderate' : 'weak', evidence: ev,
      check: localOnly ? `Weigh 5 portions of ${dishesFor(x.item_id)[0]?.replace(/ \d+%$/, '') || 'the main dish'} at the pass this week, and spot-count ${x.name_en} daily for 3 days` : `Re-test the recipe standard for ${x.name_en} with the head chef (yield test), then update the recipe version`, items: [x.item_id] });
  }
  if (run.uncovered.length) H.push({ title: 'Events and party menus without recipes', strength: run.sales.uncovered_net > run.net_sales * 0.005 ? 'moderate' : 'weak', items: [],
    evidence: run.uncovered.map((u) => `${u.name_en}: ${u.qty} sold for SAR ${r0(u.net)} on ${u.dates.join(', ')}; its ingredients count as variance`), check: 'Add a recipe for each event menu (Recipes → draft from a card), backdated with a reason' });
  const short = d.transfers.filter((t) => t.to_loc === loc && ['partially_received', 'closed_short'].includes(t.status));
  const late = d.transfers.filter((t) => t.to_loc === loc && t.received_at && t.dispatched_at && (Date.parse(t.received_at + 'Z') - Date.parse(t.dispatched_at + 'Z')) / 3.6e6 > 24);
  if (short.length || late.length) H.push({ title: 'Deliveries: shortages and late confirmations blur the receipts', strength: short.length ? 'moderate' : 'weak', items: [],
    evidence: [short.length ? `${short.length} transfer(s) short: ${short.map((t) => t.code).join(', ')}` : '', late.length ? `${late.length} receipt(s) confirmed more than 24 hours after arrival` : ''].filter(Boolean), check: 'Confirm every delivery at the door on the phone; close shortages the same day' });
  const recorded = run.totals.waste_value, unexplained = run.totals.unexplained_value;
  if (unexplained > 0 && recorded < unexplained * 0.05) H.push({ title: 'Waste is probably under-recorded', strength: 'moderate', items: [],
    evidence: [`Recorded waste SAR ${r0(recorded)} against SAR ${r0(unexplained)} unexplained (${r1((recorded / unexplained) * 100)}%)`, ...others.map((o) => `${d.locations.find((l) => l.id === o.location_id)?.name_en}: recorded ${r0(o.totals.waste_value)} vs unexplained ${r0(o.totals.unexplained_value)}`)],
    check: 'Make waste logging a closing-shift routine (voice logging takes seconds) and compare next week' });
  const dup = d.merges.filter((m) => m.status === 'open');
  if (run.gaps.some((g) => g.code === 'duplicate_codes') || dup.length) H.push({ title: 'Duplicate item codes split usage between two items', strength: 'moderate', items: dup.map((m) => m.drop_id), evidence: run.gaps.filter((g) => g.code === 'duplicate_codes').map((g) => g.en), check: 'Review the merge proposals in Items & suppliers' });
  const voids = d.posEvents.filter((e) => e.location_id === loc && e.kind === 'void').reduce((a, e) => a + e.value, 0);
  const voidsOther = others.map((o) => d.posEvents.filter((e) => e.location_id === o.location_id && e.kind === 'void').reduce((a, e) => a + e.value, 0));
  if (voidsOther.length && voids > Math.max(...voidsOther) * 1.5) H.push({ title: 'More voided orders than the other branch', strength: 'weak', items: [], evidence: [`Voids SAR ${r0(voids)} here vs SAR ${r0(Math.max(...voidsOther))} at the other branch`], check: 'Look at void reasons by shift (POS pattern alerts need an agreed HR policy first)' });
  if (run.totals.price_effect_pts && Math.abs(run.totals.price_effect_pts) >= 0.2) H.push({ title: 'Supplier price changes raised the theoretical cost', strength: 'weak', items: [], evidence: [`Price moves added ${run.totals.price_effect_pts} pts to the theoretical food cost this period`], check: 'See Supplier benchmark and Menu engineering for the affected dishes' });
  const ord = { strong: 0, moderate: 1, weak: 2 };
  return { location: loc, period: [run.period_from, run.period_to], gap_to_target_pts: run.totals.gap_to_target_pts, variance_pts: run.totals.variance_pts, note: 'Hypotheses ranked by the strength of their evidence. None is a finding until checked.',
    hypotheses: H.sort((a, b) => ord[a.strength] - ord[b.strength]).map((h, i) => ({ rank: i + 1, ...h })) as Hypothesis[] };
}
