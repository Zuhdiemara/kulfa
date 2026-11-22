// Idea 4 — The morning brief as a short message (Arabic or English) for each branch manager: yesterday's expected
// cost, the top driver, and what to do today. Rules write it; a model may reword it only with the same numbers.
// Delivery in the free demo: copy, or open an email. WhatsApp Business is a paid production channel.
import { costRun, drivers } from '../cost.ts';
import type { LlmEnv } from '../llm.ts';
import type { Data } from '../types.ts';
import { countPlan } from './countplan.ts';
import { nearExpiry } from './expiry.ts';
import { grounded } from './write.ts';

const r1 = (n: number | null) => (n == null ? '—' : String(Math.round(n * 10) / 10));
export async function briefMessage(env: LlmEnv & { AI_OFF?: boolean }, d: Data, loc: string, lang: 'en' | 'ar') {
  const L = d.locations.find((l) => l.id === loc)!, r = costRun(d, loc), top = drivers(d, r, 1)[0];
  const toReceive = d.transfers.filter((t) => t.to_loc === loc && ['dispatched', 'partially_received'].includes(t.status));
  const count = countPlan(d, loc, 3), exp = nearExpiry(d, loc).slice(0, 1)[0];
  const gap = r.totals.gap_to_target_pts;
  const facts = [
    `${L.name_en}: food cost ${r1(r.totals.actual_pct)}% vs target ${r1(r.totals.target_pct)}% (${gap != null && gap >= 0 ? '+' : ''}${r1(gap)} pts), period ${r.period_from} to ${r.period_to}`,
    top ? `Top driver: ${top.name_en}, SAR ${Math.round(top.variance_value)} above recipes` : 'No driver above recipes',
    toReceive.length ? `Confirm delivery ${toReceive.map((t) => t.code).join(', ')}` : 'No delivery waiting',
    count.length ? `Count today: ${count.map((c) => c.name_en).join(', ')}` : '',
    exp ? `Use soon: ${exp.name_en} ${exp.on_hand} ${exp.unit}, ${exp.days_left} day(s) left` : '',
  ].filter(Boolean);
  const en = [`Good morning. ${L.name_en}: food cost ${r1(r.totals.actual_pct)}% (target ${r1(r.totals.target_pct)}%).`,
    top ? `Watch ${top.name_en}: SAR ${Math.round(top.variance_value)} used above the recipes.` : '',
    `Today: ${[toReceive.length ? `confirm ${toReceive.map((t) => t.code).join(', ')}` : '', count.length ? `count ${count.map((c) => c.name_en).join(', ')}` : '', exp ? `use ${exp.name_en} first (${exp.days_left} day(s) left)` : ''].filter(Boolean).join('; ') || 'nothing urgent'}.`].filter(Boolean).join('\n');
  const ar = [`صباح الخير. ${L.name_ar}: تكلفة الطعام ${r1(r.totals.actual_pct)}٪ (المستهدف ${r1(r.totals.target_pct)}٪).`,
    top ? `انتبه إلى ${top.name_ar}: استهلاك فوق الوصفات بقيمة ${Math.round(top.variance_value)} ريال.` : '',
    `اليوم: ${[toReceive.length ? `أكّد استلام ${toReceive.map((t) => t.code).join('، ')}` : '', count.length ? `اجرد ${count.map((c) => c.name_ar).join('، ')}` : '', exp ? `استخدم ${exp.name_ar} أولًا (متبقٍ ${exp.days_left} يوم)` : ''].filter(Boolean).join('؛ ') || 'لا شيء عاجل'}.`].filter(Boolean).join('\n');
  const w = await grounded(env, facts, lang === 'ar' ? ar : en, lang, 'Write a three-line morning message to a restaurant branch manager.');
  return { location: loc, lang, text: w.text, by: w.by, facts, channel_note: 'Free demo: copy it or send it by email. WhatsApp Business delivery is a paid production option.' };
}
