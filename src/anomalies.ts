// Anomalies: deterministic thresholds first. Each one states the evidence; causes are hypotheses, never conclusions.
import { costRun } from './cost.ts';
import { positions } from './ledger.ts';
import { runTool } from './assistant.ts';
import { overdue } from './transfers.ts';
import type { Data, User } from './types.ts';

export interface Anomaly { kind: string; severity: 'high' | 'medium' | 'low'; location_id: string | null; item_id?: string | null; title: string; evidence: string[]; note: string; refs: string[] }
const r2 = (n: number) => Math.round(n * 100) / 100;

export function anomalies(d: Data, user: User): Anomaly[] {
  const out: Anomaly[] = [];
  const name = (id: string) => d.locations.find((l) => l.id === id)?.name_en || id;
  for (const loc of d.locations.filter((l) => l.kind !== 'warehouse')) {
    const r = costRun(d, loc.id);
    for (const l of r.lines) {
      if (!l.food || l.theo_qty <= 0) continue;
      const over = (l.actual_qty - l.theo_qty) / l.theo_qty;
      const material = Math.max(150, r.net_sales * 0.001);
      if (over > 0.05 && l.unexplained_value > material)
        out.push({ kind: loc.kind === 'kitchen' ? 'low_yield' : 'usage_above_recipe', severity: l.unexplained_value > material * 5 ? 'high' : 'medium', location_id: loc.id, item_id: l.item_id,
          title: loc.kind === 'kitchen' ? `${l.name_en}: kitchen used ${r2(over * 100)}% more than its recipes` : `${l.name_en}: ${r2(over * 100)}% above the recipes at ${name(loc.id)}`,
          evidence: [`Actual ${l.actual_qty} vs theoretical ${l.theo_qty} ${l.unit}`, `Unexplained SAR ${l.unexplained_value} after SAR ${l.waste_value} recorded waste`],
          note: 'Not confirmed as waste or loss: portioning, off-menu use, yield or a count error are all possible.', refs: l.sources.slice(0, 5) });
      if (over < -0.08 && Math.abs(l.variance_value) > material)
        out.push({ kind: 'usage_below_recipe', severity: 'medium', location_id: loc.id, item_id: l.item_id, title: `${l.name_en}: ${r2(-over * 100)}% below the recipes at ${name(loc.id)}`,
          evidence: [`Actual ${l.actual_qty} vs theoretical ${l.theo_qty} ${l.unit}`], note: 'Often a sign of stock booked under another item code, a stale recipe or a count error.', refs: l.sources.slice(0, 5) });
    }
    // Unusual waste days: more than twice the average daily recorded waste value (with at least 4 recording days).
    const byDay: Record<string, number> = {};
    for (const w of d.waste.filter((x) => x.location_id === loc.id)) byDay[w.at.slice(0, 10)] = (byDay[w.at.slice(0, 10)] || 0) + w.qty_base * (r.lines.find((l) => l.item_id === w.item_id)?.unit_cost || 0);
    const vals = Object.values(byDay);
    if (vals.length >= 4) { const avg = vals.reduce((s, x) => s + x, 0) / vals.length; for (const [day, v] of Object.entries(byDay)) if (v > avg * 2 && v > 50) out.push({ kind: 'waste_spike', severity: 'low', location_id: loc.id, title: `Waste on ${day} at ${name(loc.id)} was ${r2(v / avg)}× the average`, evidence: [`SAR ${r2(v)} vs average SAR ${r2(avg)}`], note: 'Check the reasons recorded that day.', refs: [] }); }
  }
  const P = runTool(d, user, 'price_changes', {});
  for (const c of P.changes || []) out.push({ kind: 'price_change', severity: Math.abs(c.pct) >= 10 ? 'high' : 'medium', location_id: null, item_id: c.item_id, title: `${c.name_en}: price ${c.pct >= 0 ? 'up' : 'down'} ${Math.abs(c.pct)}%`, evidence: [`SAR ${c.from} → ${c.to} from ${c.supplier_id} on ${c.on}`], note: 'An approved price, from an approved invoice.', refs: [c.invoice_id].filter(Boolean) });
  for (const t of overdue(d, `${d.today}T12:00:00`, d.policy.transfer_sla_hours)) out.push({ kind: 'late_receipt', severity: 'medium', location_id: t.to_loc, title: `${t.code} to ${name(t.to_loc)} not fully confirmed`, evidence: [`Dispatched ${t.dispatched_at}; status ${t.status.replace('_', ' ')}`], note: 'Stock stays in transit until it is confirmed or closed as a loss.', refs: [t.code] });
  for (const p of positions(d)) if (p.on_hand < -0.01) out.push({ kind: 'negative_stock', severity: 'high', location_id: p.location, item_id: p.item_id, title: `Negative stock: ${p.item_id} at ${name(p.location)}`, evidence: [`On hand ${p.on_hand}`], note: 'A receipt is probably missing or was booked to another location.', refs: [] });
  const adj: Record<string, number> = {};
  for (const m of d.movements) if (m.type === 'count_adjustment' && m.ref_type === 'spot_count') adj[`${m.from_loc}|${m.item_id}`] = (adj[`${m.from_loc}|${m.item_id}`] || 0) + 1;
  for (const [k, n] of Object.entries(adj)) if (n >= 3) { const [loc, item] = k.split('|'); out.push({ kind: 'repeated_adjustments', severity: 'medium', location_id: loc, item_id: item, title: `${item} adjusted ${n} times at ${name(loc)}`, evidence: [`${n} spot-count adjustments`], note: 'Repeated corrections point to a process problem.', refs: [] }); }
  const sev = { high: 0, medium: 1, low: 2 };
  return out.filter((a) => !a.location_id || user.locations.includes('*') || user.locations.includes(a.location_id)).sort((a, b) => sev[a.severity] - sev[b.severity]);
}
