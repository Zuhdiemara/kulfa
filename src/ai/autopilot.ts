// Autopilot: every morning it reads the whole operation and prepares a task inbox for each role: what to confirm,
// count, cook, order, review, fix or look at. It never posts stock or money; it prepares, reminds and offers one-tap
// actions that go through the normal checked routes. Each automation can be switched off in Settings.
// The run is split into short stages so each fits a free-plan request; in production it would be a scheduled job.
import { cachedRuns, costRun } from '../cost.ts';
import { recommendations } from '../forecast.ts';
import { duplicateProposals } from '../matching.ts';
import { blocking, validate } from '../invoice.ts';
import { overdue } from '../transfers.ts';
import type { Data, Role } from '../types.ts';
import { countPlan } from './countplan.ts';
import { nearExpiry } from './expiry.ts';
import { posPatterns } from './pos.ts';
import { opportunities, productionPlan } from './profit.ts';
import { benchmark } from './suppliers.ts';

export type TaskKind = 'dispatch' | 'confirm_receipt' | 'overdue_receipt' | 'review_invoices' | 'missing_inputs' | 'count_today' | 'production_plan' | 'use_before_expiry'
  | 'approve_purchases' | 'supplier_price' | 'merge_duplicates' | 'recipe_missing' | 'investigate_variance' | 'profit_digest' | 'pos_patterns' | 'agent_action';
export interface Task {
  id: string; kind: TaskKind; roles: Role[]; location: string | null; priority: 1 | 2 | 3;
  title_en: string; title_ar: string; detail_en: string; detail_ar: string; link: string; quick?: 'receive_all' | 'approve_clean_invoices' | null; data?: unknown;
}
export const KINDS: { kind: TaskKind; en: string; ar: string; stage: string }[] = [
  { kind: 'dispatch', en: 'Deliveries to dispatch', ar: 'تحويلات جاهزة للإرسال', stage: 'operations' },
  { kind: 'confirm_receipt', en: 'Deliveries to confirm', ar: 'استلامات بانتظار التأكيد', stage: 'operations' },
  { kind: 'overdue_receipt', en: 'Overdue receipts', ar: 'استلامات متأخرة', stage: 'operations' },
  { kind: 'review_invoices', en: 'Invoices waiting', ar: 'فواتير بانتظار المراجعة', stage: 'operations' },
  { kind: 'missing_inputs', en: 'Missing policy inputs', ar: 'مدخلات سياسات ناقصة', stage: 'operations' },
  { kind: 'count_today', en: 'Today’s spot counts', ar: 'جرد اليوم', stage: 'counts' },
  { kind: 'production_plan', en: 'Kitchen production plan', ar: 'خطة إنتاج المطبخ', stage: 'kitchen' },
  { kind: 'use_before_expiry', en: 'Use before expiry', ar: 'استخدم قبل الانتهاء', stage: 'expiry' },
  { kind: 'approve_purchases', en: 'Purchase drafts', ar: 'مسودات الشراء', stage: 'purchases' },
  { kind: 'supplier_price', en: 'Supplier prices to review', ar: 'أسعار موردين للمراجعة', stage: 'suppliers' },
  { kind: 'merge_duplicates', en: 'Duplicate items', ar: 'أصناف مكررة', stage: 'suppliers' },
  { kind: 'recipe_missing', en: 'Sales without a recipe', ar: 'مبيعات بلا وصفة', stage: 'suppliers' },
  { kind: 'investigate_variance', en: 'Variance above threshold', ar: 'فرق فوق الحد', stage: 'insight' },
  { kind: 'pos_patterns', en: 'POS patterns', ar: 'أنماط نقاط البيع', stage: 'insight' },
  { kind: 'profit_digest', en: 'Profit plan digest', ar: 'ملخص خطة الأرباح', stage: 'profit' },
];
export const STAGES = ['operations', 'counts', 'kitchen', 'expiry', 'purchases', 'suppliers', 'insight', 'profit'] as const;
export type Stage = (typeof STAGES)[number];
const name = (d: Data, id: string | null) => (id ? d.locations.find((l) => l.id === id)?.name_en || id : 'Group');
const nameAr = (d: Data, id: string | null) => (id ? d.locations.find((l) => l.id === id)?.name_ar || id : 'المجموعة');
const itemAr = (d: Data, id: string) => d.items.find((i) => i.id === id)?.name_ar || id;
const menuAr = (d: Data, id: string) => d.menu.find((m) => m.id === id)?.name_ar || id;
/** Arabic counted nouns: 1, 2, 3–10 (plural), 11+ (singular accusative). */
const cnt = (n: number, one: string, two: string, few: string, many: string) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
const itemsAr = (n: number) => cnt(n, 'صنف واحد', 'صنفان', 'أصناف', 'صنفًا');
const portionsAr = (n: number) => cnt(n, 'حصة واحدة', 'حصتان', 'حصص', 'حصة');
const UNIT_AR: Record<string, string> = { kg: 'كغ', L: 'لتر', pcs: 'قطعة' };
const n0 = (v: number) => Math.round(v).toLocaleString('en-GB');
const STATUS_AR: Record<string, string> = { dispatched: 'مُرسلة', partially_received: 'مستلمة جزئيًا' };
const AREA_AR: Record<string, string> = { sales: 'مبيعات', cost: 'تكلفة', waste: 'هدر', quality: 'جودة' };
const on = (d: Data, k: TaskKind) => d.policy.autopilot?.[k] !== false;

/** One stage of the morning run. Task ids are stable for the day, so running a stage twice changes nothing. */
export function runStage(d: Data, stage: Stage): Task[] { return cachedRuns(() => runStageRaw(d, stage)); }
function runStageRaw(d: Data, stage: Stage): Task[] {
  const day = d.today, T: Task[] = [], id = (k: TaskKind, s: string) => `${day}:${k}:${s}`;
  const add = (t: Task) => { if (on(d, t.kind)) T.push(t); };
  if (stage === 'operations') {
    for (const t of d.transfers.filter((x) => ['dispatched', 'partially_received'].includes(x.status))) {
      const late = overdue({ transfers: [t] }, `${day}T12:00:00`, d.policy.transfer_sla_hours).length > 0;
      add({ id: id(late ? 'overdue_receipt' : 'confirm_receipt', t.id), kind: late ? 'overdue_receipt' : 'confirm_receipt', roles: late ? ['warehouse', 'branch_manager', 'receiver', 'kitchen'] : ['receiver', 'branch_manager', 'kitchen'], location: t.to_loc, priority: 1,
        title_en: `${late ? 'Overdue: confirm' : 'Confirm'} delivery ${t.code} from ${name(d, t.from_loc)}`, title_ar: `${late ? 'متأخر: ' : ''}أكّد استلام ${t.code} من ${nameAr(d, t.from_loc)}`,
        detail_en: `${t.lines.length} item(s) ${t.status.replace('_', ' ')} since ${t.dispatched_at?.replace('T', ' ').slice(0, 16)}. If everything arrived, confirm it in one tap; otherwise enter what arrived.`,
        detail_ar: `${itemsAr(t.lines.length)}، ${STATUS_AR[t.status] || t.status} منذ ${t.dispatched_at?.replace('T', ' ').slice(0, 16)}. إن وصل كل شيء فأكّده بلمسة واحدة؛ وإلا فأدخل ما وصل.`, link: '#transfers', quick: t.status === 'dispatched' ? 'receive_all' : null, data: { transfer_id: t.id } });
    }
    for (const t of d.transfers.filter((x) => x.status === 'allocated')) add({ id: id('dispatch', t.id), kind: 'dispatch', roles: ['driver', 'warehouse'], location: t.from_loc, priority: 1,
      title_en: `Dispatch ${t.code}: ${name(d, t.from_loc)} → ${name(d, t.to_loc)}`, title_ar: `أرسل ${t.code}: ${nameAr(d, t.from_loc)} ← ${nameAr(d, t.to_loc)}`, detail_en: `${t.lines.length} item(s) picked and reserved${t.urgent ? '; marked urgent' : ''}.`, detail_ar: `${itemsAr(t.lines.length)}، مجهّزة ومحجوزة${t.urgent ? '؛ مُعلَّم كعاجل' : ''}.`, link: '#transfers' });
    const waiting = d.invoices.filter((i) => i.status === 'review');
    if (waiting.length) {
      const clean = waiting.filter((i) => validate(d, i).filter((c) => c.severity !== 'info').length === 0);
      add({ id: id('review_invoices', String(waiting.length)), kind: 'review_invoices', roles: ['cost_controller', 'procurement'], location: null, priority: 1,
        title_en: `${waiting.length} invoice(s) waiting; ${clean.length} pass every check`, title_ar: `${waiting.length} فاتورة بانتظار المراجعة؛ ${clean.length} تجتاز كل الفحوص`,
        detail_en: clean.length ? 'Clean invoices can be approved together (never by the person who uploaded them). The rest need a look.' : 'Each one has a check to resolve.',
        detail_ar: clean.length ? 'يمكن اعتماد الفواتير السليمة معًا (وليس من قِبل من رفعها). والباقي يحتاج مراجعة.' : 'لكل فاتورة فحص يحتاج إلى معالجة.', link: '#invoices', quick: clean.length ? 'approve_clean_invoices' : null, data: { clean: clean.map((i) => i.id), blocked: waiting.filter((i) => blocking(validate(d, i)).length).map((i) => i.id) } });
    }
    const noFixed = d.locations.filter((l) => l.kind === 'branch' && d.policy.fixed_costs[l.id] == null);
    const missing = [!d.policy.vat_confirmed ? 'input VAT rule' : '', ...noFixed.map((l) => `fixed costs for ${l.name_en}`)].filter(Boolean);
    const missingAr = [!d.policy.vat_confirmed ? 'قاعدة ضريبة المدخلات' : '', ...noFixed.map((l) => `التكاليف الثابتة (${l.name_ar})`)].filter(Boolean);
    if (missing.length) add({ id: id('missing_inputs', String(missing.length)), kind: 'missing_inputs', roles: ['cost_controller', 'admin'], location: null, priority: 3, title_en: `${missing.length} policy input(s) still missing`, title_ar: `${missing.length} من مدخلات السياسات ما زالت ناقصة`, detail_en: `Missing: ${missing.join(', ')}. Reports say so until they are set.`, detail_ar: `الناقص: ${missingAr.join('، ')}. تشير التقارير إلى ذلك حتى تُستكمل.`, link: '#settings' });
  }
  if (stage === 'counts') {
    for (const l of d.locations.filter((x) => x.kind !== 'warehouse')) {
      const picks = countPlan(d, l.id, 5);
      if (picks.length) add({ id: id('count_today', l.id), kind: 'count_today', roles: l.kind === 'kitchen' ? ['kitchen'] : ['branch_manager'], location: l.id, priority: 2,
        title_en: `Count ${picks.length} items at ${l.name_en}`, title_ar: `اجرد ${itemsAr(picks.length)} في ${l.name_ar}`, detail_en: picks.map((p) => `${p.name_en} (${p.reasons[0] || 'routine'})`).join('; '), detail_ar: picks.map((p) => `${p.name_ar} (${p.reasons_ar[0] || 'روتيني'})`).join('؛ '), link: `#inventory/${l.id}`, data: { items: picks.map((p) => p.item_id) } });
    }
  }
  if (stage === 'kitchen') {
    const all = productionPlan(d), plan = all.filter((x) => x.make > 0 || (x.last_2_weeks.over_pct ?? 0) > 5);
    const ck = d.locations.find((l) => l.kind === 'kitchen')?.id;
    if (ck) add({ id: id('production_plan', ck), kind: 'production_plan', roles: ['kitchen'], location: ck, priority: 2, title_en: plan.some((x) => x.make > 0) ? `Make today: ${plan.filter((x) => x.make > 0).map((x) => `${x.name_en} ${x.make} kg`).join(', ')}` : 'No batch needed today: use the stock you hold',
      title_ar: plan.some((x) => x.make > 0) ? `أنتج اليوم: ${plan.filter((x) => x.make > 0).map((x) => `${itemAr(d, x.item_id)} ${x.make} كغ`).join('، ')}` : 'لا حاجة لدفعة اليوم: استخدم المخزون الموجود', detail_en: all.map((x) => `${x.name_en}: need ${x.need_next_2_days}, held ${x.held}, make ${x.make}`).join('; '),
      detail_ar: all.map((x) => `${itemAr(d, x.item_id)}: المطلوب ${x.need_next_2_days}، المتوفر ${x.held}، يُنتج ${x.make}`).join('؛ '), link: '#production' });
  }
  if (stage === 'expiry') {
    for (const f of nearExpiry(d)) add({ id: id('use_before_expiry', `${f.location_id}:${f.item_id}`), kind: 'use_before_expiry', roles: ({ kitchen: ['kitchen'], warehouse: ['warehouse'], branch: ['branch_manager'] } as Record<string, Role[]>)[d.locations.find((l) => l.id === f.location_id)?.kind || 'branch'], location: f.location_id, priority: f.days_left <= 1 ? 1 : 2,
      title_en: `Use ${f.name_en} within ${f.days_left} day(s): ${f.surplus} ${f.unit} surplus`, title_ar: `استخدم ${f.name_ar} خلال ${f.days_left} يوم: فائض ${f.surplus} ${UNIT_AR[f.unit] || f.unit}`,
      detail_en: [f.dishes[0] ? `Special: ${f.dishes[0].name_en} (${f.dishes[0].portions_to_use} portions)` : '', f.transfer ? `or transfer to ${name(d, f.transfer.to)}` : '', !f.dishes.length && !f.transfer ? 'No dish uses this code: likely dead stock under an old item code' : ''].filter(Boolean).join('; '),
      detail_ar: [f.dishes[0] ? `عرض خاص: ${menuAr(d, f.dishes[0].menu_item_id)} (${portionsAr(f.dishes[0].portions_to_use)})` : '', f.transfer ? `أو حوّله إلى ${nameAr(d, f.transfer.to)}` : '', !f.dishes.length && !f.transfer ? 'لا يستخدم أي طبق هذا الكود: غالبًا مخزون راكد تحت كود صنف قديم' : ''].filter(Boolean).join('؛ '), link: '#ai/expiry' });
  }
  if (stage === 'purchases') {
    const recs = recommendations(d), drafts = recs.filter((r) => r.status === 'draft'), urgent = drafts.filter((r) => (r.cover_days_now ?? 9) < 2);
    if (drafts.length) add({ id: id('approve_purchases', String(drafts.length)), kind: 'approve_purchases', roles: ['procurement'], location: 'WH', priority: urgent.length ? 1 : 2,
      title_en: `${drafts.length} purchase draft(s) ready; ${urgent.length} cover less than 2 days`, title_ar: `${drafts.length} مسودة شراء جاهزة؛ ${urgent.length} تغطي أقل من يومين`, detail_en: `Most urgent: ${urgent.slice(0, 4).map((r) => r.name_en).join(', ') || drafts[0].name_en}. Approval creates a purchase order record; nothing is sent.`,
      detail_ar: `الأكثر إلحاحًا: ${urgent.slice(0, 4).map((r) => itemAr(d, r.item_id)).join('، ') || itemAr(d, drafts[0].item_id)}. الاعتماد يُنشئ سجل أمر شراء؛ ولا يُرسل شيء.`, link: '#purchasing' });
  }
  if (stage === 'suppliers') {
    const b = benchmark(d);
    for (const a of b.alternatives) add({ id: id('supplier_price', a.item_id), kind: 'supplier_price', roles: ['procurement'], location: null, priority: 2, title_en: `${a.name_en}: about SAR ${a.saving_month}/month cheaper elsewhere`, title_ar: `${itemAr(d, a.item_id)}: أرخص بحوالي ${n0(a.saving_month)} ريال شهريًا لدى مورد آخر`, detail_en: `${a.note} A price-review email is drafted in AI tools.`,
      detail_ar: `${a.alternative.source === 'quote' ? 'عرض سعر وليس سعر توريد فعلي بعد: تحقق من الجودة والتوصيل وشروط الائتمان.' : 'سعر شراء حديث من مورد آخر.'} رسالة مراجعة السعر مُعدّة في أدوات الذكاء الاصطناعي.`, link: '#ai/suppliers' });
    for (const c of b.creep) add({ id: id('supplier_price', `creep:${c.item_id}`), kind: 'supplier_price', roles: ['procurement'], location: null, priority: 3, title_en: `${c.name_en}: price creeping +${c.pct_per_30_days}% a month`, title_ar: `${itemAr(d, c.item_id)}: السعر يرتفع ${c.pct_per_30_days}% شهريًا`, detail_en: `${c.from} → ${c.to} over ${c.invoices} invoices.`, detail_ar: `من ${c.from} إلى ${c.to} في ${cnt(c.invoices, 'فاتورة واحدة', 'فاتورتين', 'فواتير', 'فاتورة')}.`, link: '#ai/suppliers' });
    const dup = duplicateProposals(d);
    if (dup.length) add({ id: id('merge_duplicates', String(dup.length)), kind: 'merge_duplicates', roles: ['cost_controller'], location: null, priority: 2, title_en: `${dup.length} possible duplicate item code(s)`, title_ar: `${dup.length} كود صنف مكرر محتمل`, detail_en: dup.slice(0, 3).map((m) => `${m.drop_id} → ${m.keep_id}`).join('; '), detail_ar: dup.slice(0, 3).map((m) => `دمج ${m.drop_id} في ${m.keep_id}`).join('؛ ') + '. لا يُدمج شيء قبل اعتماد مراقب التكاليف.', link: '#master' });
    const uncAll = d.locations.filter((l) => l.kind === 'branch').flatMap((l) => costRun(d, l.id).uncovered), unc = uncAll.map((u) => u.name_en);
    const uncAr = [...new Set(uncAll.map((u) => menuAr(d, u.menu_item_id)))];
    if (unc.length) add({ id: id('recipe_missing', [...new Set(unc)].join(',')), kind: 'recipe_missing', roles: ['cost_controller'], location: null, priority: 2, title_en: `Add a recipe for ${[...new Set(unc)].join(', ')}`, title_ar: `أضف وصفة لـ ${uncAr.join('، ')}`, detail_en: 'Its ingredients count as variance until it has one. Draft it from a recipe card in AI tools.', detail_ar: 'تُحسب مكوناته فرقًا حتى تكون له وصفة. اكتب مسودتها من صورة بطاقة الوصفة في أدوات الذكاء الاصطناعي.', link: '#ai/recipe' });
  }
  if (stage === 'insight') {
    for (const l of d.locations.filter((x) => x.kind === 'branch')) {
      const r = costRun(d, l.id), gap = r.totals.gap_to_target_pts;
      if (gap != null && gap >= d.policy.variance_alert_pts) add({ id: id('investigate_variance', l.id), kind: 'investigate_variance', roles: ['cost_controller', 'branch_manager', 'ceo'], location: l.id, priority: 1,
        title_en: `${l.name_en} is ${gap} pts above its ${r.totals.target_pct}% target`, title_ar: `${l.name_ar} أعلى من المستهدف بـ ${gap} نقطة`, detail_en: `Usage above recipes accounts for ${r.totals.variance_pts} pts. The investigator ranks the likely causes and the checks.`,
        detail_ar: `الاستهلاك فوق الوصفات مسؤول عن ${r.totals.variance_pts} نقطة. يرتّب المحقق الأسباب المرجّحة والفحوص اللازمة.`, link: '#ai/investigate' });
    }
    const pp = posPatterns(d, { id: 'autopilot', name: 'Autopilot', role: 'cost_controller', locations: ['*'] });
    if (pp.enabled && pp.patterns.length) for (const p of pp.patterns) add({ id: id('pos_patterns', `${p.location_id}:${p.code}:${p.kind}`), kind: 'pos_patterns', roles: ['ceo', 'cost_controller'], location: p.location_id, priority: 3, title_en: `POS pattern to review at ${name(d, p.location_id)}`, title_ar: `نمط في نقاط البيع للمراجعة في ${nameAr(d, p.location_id)}`, detail_en: p.wording,
      detail_ar: `الرمز ${p.code} سجّل ${p.count} عملية ${p.kind === 'void' ? 'إلغاء' : 'استرداد'} في وردية ${p.shift === 'day' ? 'النهار' : 'المساء'} مقابل متوسط ${p.peer_average} لدى الزملاء. نمط للمراجعة مع أسباب الإلغاء، وليس حكمًا على أحد.`, link: '#ai/pos' });
  }
  if (stage === 'profit') {
    const top = opportunities(d).filter((o) => o.gp_month > 0 && !o.one_off).slice(0, 5);
    if (top.length) add({ id: id('profit_digest', 'group'), kind: 'profit_digest', roles: ['ceo', 'cost_controller'], location: null, priority: 3, title_en: `Profit plan: top ${top.length} moves worth about SAR ${top.reduce((s, o) => s + o.gp_month, 0)} a month`, title_ar: `خطة الأرباح: أهم ${top.length} خطوات بحوالي ${n0(top.reduce((s, o) => s + o.gp_month, 0))} ريال شهريًا`,
      detail_en: top.map((o) => `${o.title} (~SAR ${o.gp_month})`).join('; ') + '. Estimates.',
      detail_ar: top.map((o) => `${AREA_AR[o.area] || o.area}${o.location ? ` · ${nameAr(d, o.location)}` : ''}: ~${n0(o.gp_month)} ريال`).join('؛ ') + '. تقديرات؛ التفاصيل في استوديو الأرباح.', link: '#profit' });
  }
  return T;
}

/** Who sees a task: their role is listed, and its location is one of theirs (or it has none). */
export const visibleTo = (t: Pick<Task, 'roles' | 'location'>, u: { role: Role; locations: string[] }) =>
  t.roles.includes(u.role) && (!t.location || u.locations.includes('*') || u.locations.includes(t.location));
