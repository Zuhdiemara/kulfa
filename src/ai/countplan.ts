// Idea 3 — Which items to count today. A short daily list per location, ranked by where a count is most likely to
// change a decision: unexplained usage, value on the shelf, time since the last count, open anomalies and risky
// categories. Counting a few items often is what makes a daily actual food cost possible without a full stock-take.
import { canonical, costRun, unitCosts } from '../cost.ts';
import { positions } from '../ledger.ts';
import type { Data } from '../types.ts';

export interface CountPick { item_id: string; name_en: string; name_ar: string; unit: string; on_hand: number; score: number; reasons: string[]; reasons_ar: string[] }
const RISKY = new Set(['meat', 'poultry', 'dairy', 'kitchen']);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function countPlan(d: Data, loc: string, n = 8): CountPick[] {
  const run = d.locations.find((l) => l.id === loc)?.kind === 'warehouse' ? null : costRun(d, loc);
  const uc = unitCosts(d, d.period_from, d.period_to, d.policy.valuation);
  const pos = positions(d).filter((p) => p.location === loc && p.on_hand > 0.001);
  const totalUnexplained = run ? run.lines.reduce((s, l) => s + Math.max(0, l.unexplained_value), 0) : 0;
  const totalValue = pos.reduce((s, p) => s + p.on_hand * (uc[canonical(d, p.item_id)] || 0), 0) || 1;
  const lastCount = (item: string) => d.movements.filter((m) => m.type === 'count_adjustment' && m.from_loc === loc && m.item_id === item && m.ref_type === 'spot_count').map((m) => m.event_at).sort().pop();
  const picks: CountPick[] = [];
  for (const p of pos) {
    const it = d.items.find((i) => i.id === p.item_id);
    if (!it || it.status !== 'active' || !it.food) continue;
    const line = run?.lines.find((l) => l.item_id === canonical(d, it.id));
    const unexplained = totalUnexplained ? Math.max(0, line?.unexplained_value || 0) / totalUnexplained : 0;
    const value = (p.on_hand * (uc[canonical(d, it.id)] || 0)) / totalValue;
    const last = lastCount(it.id), days = last ? (Date.parse(d.today) - Date.parse(last.slice(0, 10))) / 86_400_000 : 14;
    const reasons: string[] = [], reasons_ar: string[] = [];
    let score = 0;
    if (unexplained > 0.05) { score += 3 * unexplained; reasons.push(`${Math.round(unexplained * 100)}% of the unexplained usage here`); reasons_ar.push(`${Math.round(unexplained * 100)}% من الاستهلاك غير المفسّر هنا`); }
    if (value > 0.05) { score += 1.5 * value; reasons.push(`${Math.round(value * 100)}% of the stock value on the shelf`); reasons_ar.push(`${Math.round(value * 100)}% من قيمة المخزون على الرف`); }
    score += 0.4 * Math.min(1, days / 14);
    if (days >= 7) { reasons.push(last ? `not counted for ${Math.round(days)} days` : 'not spot-counted this period'); reasons_ar.push(last ? `لم يُجرد منذ ${Math.round(days)} يومًا` : 'لم يُجرد جردًا مفاجئًا هذه الفترة'); }
    if (RISKY.has(it.category)) { score += 0.3; reasons.push(`${it.category} (high value, short shelf life)`); reasons_ar.push('قيمة عالية وصلاحية قصيرة'); }
    if (line && line.theo_qty > 0 && (line.actual_qty - line.theo_qty) / line.theo_qty > 0.08) { score += 0.5; reasons.push('usage above recipe last period'); reasons_ar.push('استهلاك فوق الوصفة في الفترة الماضية'); }
    picks.push({ item_id: it.id, name_en: it.name_en, name_ar: it.name_ar, unit: it.base_unit, on_hand: r2(p.on_hand), score: r2(score), reasons, reasons_ar });
  }
  return picks.sort((a, b) => b.score - a.score).slice(0, n);
}
