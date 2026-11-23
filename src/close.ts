// Month-end close (assessment F-1, F-2): a checklist before the close, the close itself (final cost runs and stock
// positions per location, written in one transaction), the lock that follows (enforced by database triggers), and an
// audited reopen. After a close, every number up to the locked date is final and comes from the stored runs.
import { costRun, type CostRun } from './cost.ts';
import { addDays, daysBetween } from './dates.ts';
import { positions } from './ledger.ts';
import type { Data, PeriodClose } from './types.ts';

export interface CloseCheck { code: string; severity: 'block' | 'warn'; location?: string | null; en: string; ar: string; count?: number; refs?: string[] }
export interface Readiness { from: string; to: string; locked_through: string | null; checks: CloseCheck[]; blocking: number; warnings: number; ready: boolean }

const endOfMonth = (day: string) => { const [y, m] = day.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The period the next close should cover: the day after the last close to the end of that month (or the working period). */
export function suggestedPeriod(d: Data): { from: string; to: string } {
  const yesterday = addDays(d.today, -1);
  if (!d.locked_through) return { from: d.period_from, to: [d.period_to, yesterday].sort()[0] };
  const from = addDays(d.locked_through, 1);
  return { from, to: [endOfMonth(from), yesterday].sort()[0] };
}

/** Everything that would make the close wrong (block) or the results less certain (warn), per location. */
export function closeReadiness(d: Data, from: string, to: string, extra: { pendingCounts?: { id: string; location_id: string; count_date: string }[] } = {}): Readiness {
  const checks: CloseCheck[] = [];
  const add = (c: CloseCheck) => checks.push(c);
  const name = (id?: string | null) => d.locations.find((l) => l.id === id)?.name_en || id || '';
  if (!DAY.test(from) || !DAY.test(to) || from > to) add({ code: 'period_invalid', severity: 'block', en: 'Choose a valid period (start on or before the end).', ar: 'اختر فترة صحيحة.' });
  else {
    if (to >= d.today) add({ code: 'period_open_day', severity: 'block', en: `The period must end before today (${d.today}).`, ar: `يجب أن تنتهي الفترة قبل اليوم (${d.today}).` });
    if (d.locked_through && from !== addDays(d.locked_through, 1)) add({ code: 'period_gap', severity: 'block', en: `The next close must start on ${addDays(d.locked_through, 1)}, the day after the last close.`, ar: `يجب أن يبدأ الإقفال التالي في ${addDays(d.locked_through, 1)}.` });
    if (daysBetween(from, to) > 62) add({ code: 'period_long', severity: 'block', en: 'Close at most two months at a time.', ar: 'أقفل شهرين كحد أقصى في كل مرة.' });
  }
  if (checks.some((c) => c.severity === 'block')) return summary(d, from, to, checks);
  const end = `${to}T23:59:59`;
  // Blocking: work that changes the numbers and must be finished first.
  for (const l of d.locations) {
    const inv = d.invoices.filter((i) => i.status === 'review' && i.location_id === l.id && (i.invoice_date || i.created_at.slice(0, 10)) <= to);
    if (inv.length) add({ code: 'invoices_in_review', severity: 'block', location: l.id, count: inv.length, refs: inv.map((i) => i.id).slice(0, 20), en: `${name(l.id)}: ${inv.length} invoice(s) dated in the period still in review. Approve or reject them.`, ar: `${l.name_ar}: ${inv.length} فاتورة في الفترة ما زالت قيد المراجعة.` });
    const counts = (extra.pendingCounts || []).filter((c) => c.location_id === l.id && c.count_date.slice(0, 10) <= to);
    if (counts.length) add({ code: 'counts_pending', severity: 'block', location: l.id, count: counts.length, refs: counts.map((c) => c.id), en: `${name(l.id)}: ${counts.length} count(s) waiting for approval.`, ar: `${l.name_ar}: ${counts.length} جرد بانتظار الاعتماد.` });
  }
  // Warnings: the close can go ahead, and the results say what was missing.
  for (const l of d.locations) {
    const transit = d.transfers.filter((t) => t.to_loc === l.id && ['dispatched', 'partially_received'].includes(t.status) && (t.dispatched_at || t.created_at) <= end);
    if (transit.length) add({ code: 'in_transit', severity: 'warn', location: l.id, count: transit.length, refs: transit.map((t) => t.code), en: `${name(l.id)}: ${transit.length} delivery(ies) still in transit; they carry forward as in-transit stock.`, ar: `${l.name_ar}: ${transit.length} تحويل ما زال في الطريق؛ يُرحّل كمخزون في الطريق.` });
    const closing = d.counts.some((k) => k.location_id === l.id && k.kind === 'closing' && k.count_date === to && k.status === 'approved');
    if (!closing) add({ code: 'no_closing_count', severity: 'warn', location: l.id, en: `${name(l.id)}: no approved closing count on ${to}. Actual food cost will be marked incomplete.`, ar: `${l.name_ar}: لا يوجد جرد إقفال معتمد في ${to}. ستُعلَّم التكلفة الفعلية بأنها غير مكتملة.` });
    if (l.kind === 'branch') {
      const days = new Set(d.sales.filter((s) => s.location_id === l.id && s.sale_date >= from && s.sale_date <= to).map((s) => s.sale_date));
      const missing: string[] = []; for (let x = from; x <= to; x = addDays(x, 1)) if (!days.has(x)) missing.push(x);
      if (missing.length) add({ code: 'pos_days_missing', severity: 'warn', location: l.id, count: missing.length, refs: missing.slice(0, 31), en: `${name(l.id)}: no POS sales on ${missing.length} day(s).`, ar: `${l.name_ar}: لا توجد مبيعات نقاط البيع في ${missing.length} يوم.` });
    }
  }
  return summary(d, from, to, checks);
}
const summary = (d: Data, from: string, to: string, checks: CloseCheck[]): Readiness => {
  const blocking = checks.filter((c) => c.severity === 'block').length, warnings = checks.length - blocking;
  return { from, to, locked_through: d.locked_through ?? null, checks, blocking, warnings, ready: blocking === 0 };
};

/** A cost run made small enough to store: the per-line source lists are dropped (the lineage stays in the ledger). */
export const storable = (r: CostRun) => ({ ...r, lines: r.lines.map(({ sources, ...x }) => x) });

/** Builds the close: the final cost run and the stock positions at the end of the period for every location. */
export function buildClose(d: Data, id: string, from: string, to: string, by: string, at: string, note: string | null, warnings: CloseCheck[]) {
  const pos = positions(d, `${to}T23:59:59`);
  const snapshots = d.locations.map((l) => ({
    location_id: l.id,
    positions: pos.filter((p) => p.location === l.id && (Math.abs(p.on_hand) > 1e-9 || Math.abs(p.in_transit) > 1e-9)).map((p) => ({ item_id: p.item_id, on_hand: p.on_hand, in_transit: p.in_transit })),
    cost_run: storable(costRun(d, l.id, from, to)),
  }));
  const close: PeriodClose = { id, period_from: from, period_to: to, status: 'closed', closed_by: by, closed_at: at, note, warnings: warnings.map((w) => w.en) };
  return { close, snapshots };
}

/** Is a date inside a closed period? (The database triggers enforce it; screens use this to explain before submitting.) */
export const isLocked = (d: Pick<Data, 'locked_through'>, day: string | null | undefined) => !!(d.locked_through && day && day.slice(0, 10) <= d.locked_through);

/** How final and how fresh the numbers are, for every financial screen (F-2). */
export function finality(d: Data, from = d.period_from, to = d.period_to) {
  const branches = d.locations.filter((l) => l.kind === 'branch');
  const lastSale = Object.fromEntries(branches.map((b) => [b.id, d.sales.filter((s) => s.location_id === b.id).map((s) => s.sale_date).sort().pop() ?? null]));
  const lastInvoice = d.invoices.filter((i) => i.status === 'approved').map((i) => i.approved_at || '').sort().pop() || null;
  const stale = branches.filter((b) => !lastSale[b.id] || lastSale[b.id]! < addDays(d.today, -2)).map((b) => b.id);
  const final = !!(d.locked_through && to <= d.locked_through);
  return {
    status: final ? 'final' as const : 'provisional' as const, locked_through: d.locked_through ?? null, period: [from, to],
    last_pos_sale: lastSale, last_invoice_approved: lastInvoice, stale_pos: stale,
    en: final ? `Final: the period is closed (through ${d.locked_through}).` : `Provisional: the period is open${d.locked_through ? ` (closed through ${d.locked_through})` : ''}; numbers change as data arrives.${stale.length ? ` POS data is older than 2 days for ${stale.join(', ')}.` : ''}`,
    ar: final ? `نهائي: الفترة مقفلة (حتى ${d.locked_through}).` : `مؤقت: الفترة مفتوحة؛ تتغير الأرقام مع وصول البيانات.${stale.length ? ` بيانات نقاط البيع أقدم من يومين لـ ${stale.join('، ')}.` : ''}`,
  };
}
