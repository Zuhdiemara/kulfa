// Idea 11 — Supplier price benchmarking and negotiation drafts. Two signals the rules can prove: a cheaper supplier
// for the same item (their latest purchase price or quote), and slow price creep (a steady rise across several
// invoices, none big enough to trigger a price alert alone). A negotiation message is drafted for procurement to edit.
import { canonical } from '../cost.ts';
import { daysBetween } from '../dates.ts';
import { dailyUsage } from '../forecast.ts';
import type { LlmEnv } from '../llm.ts';
import type { Data } from '../types.ts';
import { grounded } from './write.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
export function benchmark(d: Data) {
  const usage: Record<string, number> = {};
  for (const l of d.locations.filter((x) => x.kind !== 'warehouse')) for (const [k, s] of Object.entries(dailyUsage(d, l.id))) usage[k] = (usage[k] || 0) + s.reduce((a, b) => a + b, 0) / s.length;
  const items = [...new Set(d.prices.map((p) => canonical(d, p.item_id)))];
  const alternatives: any[] = [], creep: any[] = [];
  for (const id of items) {
    const it = d.items.find((i) => i.id === id); if (!it || it.kind !== 'raw') continue;
    const all = [...d.prices.filter((p) => canonical(d, p.item_id) === id && p.qty_base > 0).map((p) => ({ ...p, source: 'purchase' })), ...d.quotes.filter((q) => canonical(d, q.item_id) === id).map((q) => ({ ...q, source: 'quote' }))];
    const latest: Record<string, (typeof all)[0]> = {};
    for (const p of all.sort((a, b) => a.effective.localeCompare(b.effective))) latest[p.supplier_id] = p;
    const sups = Object.values(latest);
    const current = sups.filter((s) => s.source === 'purchase').sort((a, b) => b.effective.localeCompare(a.effective))[0];
    const cheaper = current && sups.filter((s) => s.supplier_id !== current.supplier_id && s.price_base < current.price_base).sort((a, b) => a.price_base - b.price_base)[0];
    if (current && cheaper) alternatives.push({ item_id: id, name_en: it.name_en, unit: it.base_unit, current: { supplier_id: current.supplier_id, price: current.price_base, on: current.effective }, alternative: { supplier_id: cheaper.supplier_id, price: cheaper.price_base, on: cheaper.effective, source: cheaper.source },
      saving_per_unit: r2(current.price_base - cheaper.price_base), saving_month: r2((current.price_base - cheaper.price_base) * (usage[id] || 0) * 30), note: cheaper.source === 'quote' ? 'A quote, not yet a delivered price: check quality, delivery and credit terms.' : 'A recent purchase price from another supplier.' });
    // Creep: least-squares slope of the main supplier's purchase prices, as % per 30 days, with no single jump ≥ the alert threshold.
    const bySup: Record<string, typeof all> = {};
    for (const p of all.filter((x) => x.source === 'purchase' && x.effective >= d.period_from)) (bySup[p.supplier_id] ||= []).push(p);
    for (const [sup, ps] of Object.entries(bySup)) {
      if (ps.length < 4) continue;
      const xs = ps.map((p) => daysBetween(d.period_from, p.effective)), ys = ps.map((p) => p.price_base), mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
      const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / (xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1);
      const per30 = (slope * 30) / ys[0] * 100;
      const maxJump = Math.max(...ys.slice(1).map((y, i) => Math.abs(y / ys[i] - 1) * 100));
      if (per30 >= 2 && ys[ys.length - 1] / ys[0] >= 1.02 && maxJump < d.policy.price_alert_pct) creep.push({ item_id: id, name_en: it.name_en, supplier_id: sup, from: ys[0], to: ys[ys.length - 1], invoices: ps.length, pct_per_30_days: r2(per30), largest_single_step_pct: r2(maxJump), cost_month: r2((ys[ys.length - 1] - ys[0]) * (usage[id] || 0) * 30) });
    }
  }
  return { alternatives: alternatives.sort((a, b) => b.saving_month - a.saving_month), creep: creep.sort((a, b) => b.cost_month - a.cost_month), basis: 'Approved purchase prices and recorded supplier quotes; monthly figures at the current usage rate.' };
}

export async function negotiationDraft(env: LlmEnv & { AI_OFF?: boolean }, d: Data, itemId: string, lang: 'en' | 'ar') {
  const b = benchmark(d), alt = b.alternatives.find((a) => a.item_id === itemId), cr = b.creep.find((c) => c.item_id === itemId);
  if (!alt && !cr) return null;
  const supId = alt?.current.supplier_id || cr!.supplier_id, sup = d.suppliers.find((s) => s.id === supId)!, it = d.items.find((i) => i.id === itemId)!;
  const facts = [alt ? `Our latest price from you for ${it.name_en}: SAR ${alt.current.price}/${it.base_unit} (${alt.current.on}); we have a ${alt.alternative.source} at SAR ${alt.alternative.price}/${it.base_unit}` : '', cr ? `${it.name_en} rose from SAR ${cr.from} to SAR ${cr.to} over ${cr.invoices} invoices` : ''].filter(Boolean);
  const en = `Dear ${sup.name_en} team,\n\nWe value our work together. ${facts.join('. ')}.\n\nCould you review your price for ${it.name_en} for our next orders? We would like to keep ordering from you on the same terms.\n\nBest regards,\nProcurement`;
  const ar = `السادة ${sup.name_ar} المحترمين،\n\nنقدّر تعاوننا معكم. ${alt ? `آخر سعر لدينا منكم لـ${it.name_ar}: ${alt.current.price} ريال، ولدينا عرض بسعر ${alt.alternative.price} ريال` : ''}${alt && cr ? '. ' : ''}${cr ? `ارتفع سعر ${it.name_ar} من ${cr.from} إلى ${cr.to} ريال خلال ${cr.invoices} فواتير` : ''}.\n\nنرجو مراجعة السعر لطلباتنا القادمة، ونرغب في الاستمرار معكم بنفس الشروط.\n\nمع التحية،\nإدارة المشتريات`;
  const w = await grounded(env, facts, lang === 'ar' ? ar : en, lang, 'Write a short, polite supplier price-review email.');
  return { supplier_id: supId, item_id: itemId, text: w.text, by: w.by, note: 'Draft for procurement to edit and send. Nothing is sent by the system.' };
}
