// Purchasing (assessment F-3, F-4, F-5): purchase orders from draft to receipt, goods receipts that post stock at the
// order's cost, three-way matching of the supplier invoice (order, receipt, invoice), supplier balances and returns.
// Every step is checked here on the server; stock moves only at a confirmed receipt or an approved return.
import { can, sees, separate } from './auth.ts';
import { canonical, unitCosts } from './cost.ts';
import { positions } from './ledger.ts';
import type { Data, GoodsReceipt, Invoice, Movement, PoLine, PoStatus, PurchaseOrder, Supplier, SupplierReturn, User } from './types.ts';

const r2 = (n: number) => Math.round(n * 100) / 100, r3 = (n: number) => Math.round(n * 1000) / 1000;
export type PoAction = 'approve' | 'reject' | 'send' | 'receive' | 'close' | 'cancel' | 'supplier_confirm' | 'supplier_decline';
const FROM: Record<PoAction, PoStatus[]> = {
  approve: ['draft'], reject: ['draft'], send: ['approved'], receive: ['approved', 'sent', 'confirmed', 'partially_received'],
  close: ['sent', 'confirmed', 'partially_received'], cancel: ['draft', 'approved', 'sent', 'confirmed'],
  supplier_confirm: ['sent'], supplier_decline: ['sent'],
};
export const OPEN_PO: PoStatus[] = ['draft', 'approved', 'sent', 'confirmed', 'partially_received'];
/** Over-delivery tolerance on a receipt, and the invoice-to-receipt quantity tolerance in the three-way match. */
export const RECEIPT_TOLERANCE = 0.1, MATCH_TOLERANCE = 0.02;

export const poTotal = (lines: PoLine[]) => r2(lines.reduce((a, l) => a + l.qty_base * l.unit_cost, 0));
const latest = (d: Data) => unitCosts(d, d.period_from, d.today, 'latest_price');

export interface DraftInput { supplier_id: string; location_id: string; expected_date?: string; lines: { item_id: string; qty: number; unit_cost?: number }[] }
export function draftPo(d: Data, b: DraftInput, user: User, at: string, id: string): { ok: true; po: PurchaseOrder } | { ok: false; error: string } {
  if (!can(user, 'po_create')) return { ok: false, error: 'Your role cannot create purchase orders.' };
  const sup = d.suppliers.find((s) => s.id === b.supplier_id);
  if (!sup || !sup.active) return { ok: false, error: 'Choose an active supplier.' };
  const loc = d.locations.find((l) => l.id === b.location_id);
  if (!loc) return { ok: false, error: 'Choose the delivery location.' };
  if (!sees(user, loc.id)) return { ok: false, error: 'This location is outside your access.' };
  if (loc.kind !== 'warehouse' && !sup.direct) return { ok: false, error: `${sup.name_en} does not deliver directly to ${loc.name_en}; order to the warehouse.` };
  if (b.expected_date && (!/^\d{4}-\d{2}-\d{2}$/.test(b.expected_date) || b.expected_date < d.today)) return { ok: false, error: 'The expected date must be today or later (YYYY-MM-DD).' };
  const uc = latest(d), lines: PoLine[] = [];
  for (const l of (Array.isArray(b.lines) ? b.lines : []).slice(0, 60)) {
    const it = d.items.find((i) => i.id === l.item_id && i.status === 'active' && i.kind === 'raw');
    const qty = Number(l.qty), cost = l.unit_cost == null || l.unit_cost === ('' as any) ? uc[canonical(d, l.item_id)] : Number(l.unit_cost);
    if (!it) return { ok: false, error: `Unknown or inactive item ${l.item_id}` };
    if (!(qty > 0) || qty > 100_000) return { ok: false, error: `Enter a quantity for ${it.name_en}` };
    if (cost == null || !(cost >= 0)) return { ok: false, error: `No known price for ${it.name_en}: enter the unit cost` };
    if (lines.some((x) => x.item_id === it.id)) return { ok: false, error: `${it.name_en} is listed twice` };
    lines.push({ item_id: it.id, qty_base: r3(qty), unit_cost: r3(cost), qty_received: 0 });
  }
  if (!lines.length) return { ok: false, error: 'Add at least one item.' };
  return { ok: true, po: { id, supplier_id: sup.id, location_id: loc.id, status: 'draft', total: poTotal(lines), created_by: user.id, created_at: at, expected_date: b.expected_date || null, lines } };
}

export interface ActInput { lines?: { item_id: string; received?: number; damaged?: number; qty?: number }[]; reason?: string; override_cash?: boolean; override_credit?: boolean; headroom?: number | null; note?: string; delivery_date?: string; grn_id?: string }
export type ActResult = { ok: true; po: PurchaseOrder; movements: Movement[]; receipt?: GoodsReceipt; warning?: string } | { ok: false; error: string; status?: number };

/** One step of the order's life. `user` is null for the supplier's own confirmation through its signed link. */
export function poAct(d: Data, po0: PurchaseOrder, action: PoAction, user: User | null, at: string, input: ActInput = {}): ActResult {
  const po: PurchaseOrder = structuredClone(po0), sup = d.suppliers.find((s) => s.id === po.supplier_id) as Supplier | undefined;
  if (!FROM[action].includes(po.status)) return { ok: false, status: 409, error: `An order that is ${po.status.replace('_', ' ')} cannot be ${action.replace('supplier_', '')}${action.endsWith('e') ? 'd' : 'ed'}.` };
  const need = (ok: boolean, msg: string): ActResult | null => (ok ? null : { ok: false, status: 403, error: msg });
  const mv: Movement[] = [];
  if (action.startsWith('supplier_')) {
    if (user) return { ok: false, status: 403, error: 'Only the supplier confirms through its link.' };
    if (action === 'supplier_decline') { po.status = 'declined'; po.supplier_note = (input.note || '').slice(0, 500) || null; po.confirmed_at = at; return { ok: true, po, movements: [] }; }
    for (const l of po.lines) { const x = input.lines?.find((y) => y.item_id === l.item_id); const q = x?.qty == null ? l.qty_base : Number(x.qty); if (!(q >= 0) || q > l.qty_base * (1 + RECEIPT_TOLERANCE)) return { ok: false, status: 400, error: 'A confirmed quantity is not valid.' }; l.qty_confirmed = r3(q); }
    po.status = 'confirmed'; po.confirmed_at = at; po.supplier_note = (input.note || '').slice(0, 500) || null;
    if (input.delivery_date && /^\d{4}-\d{2}-\d{2}$/.test(input.delivery_date)) po.expected_date = input.delivery_date;
    return { ok: true, po, movements: [] };
  }
  if (!user) return { ok: false, status: 401, error: 'Sign in first.' };
  if (action === 'approve' || action === 'reject') {
    const e = need(can(user, 'recommend_approve'), 'Your role cannot approve purchase orders.') || need(!separate(user.id, po.created_by), separate(user.id, po.created_by) || ''); if (e) return e;
    if (action === 'reject') { po.status = 'rejected'; po.approved_by = user.id; po.approved_at = at; po.close_reason = (input.reason || '').slice(0, 300) || null; return { ok: true, po, movements: [] }; }
    if (sup?.terms === 'cash' && po.total > d.policy.cash_cap_daily && !input.override_cash) return { ok: false, status: 409, error: `This cash order (SAR ${po.total}) is above today’s cash limit (SAR ${d.policy.cash_cap_daily}). Confirm to approve above the limit.` };
    if (sup?.terms === 'credit' && input.headroom != null && po.total > input.headroom && !input.override_credit) return { ok: false, status: 409, error: `This order (SAR ${po.total}) is above the supplier’s remaining credit (SAR ${r2(input.headroom)}). Confirm to approve anyway.` };
    po.status = 'approved'; po.approved_by = user.id; po.approved_at = at; return { ok: true, po, movements: [] };
  }
  if (action === 'send') {
    const e = need(can(user, 'recommend_approve') || can(user, 'po_create'), 'Your role cannot send purchase orders.'); if (e) return e;
    po.status = 'sent'; po.sent_at = at; po.sent_by = user.id; return { ok: true, po, movements: [] };
  }
  if (action === 'cancel') {
    const e = need(can(user, 'recommend_approve') || po.created_by === user.id, 'Only purchasing or the person who created it can cancel this order.'); if (e) return e;
    if (po.lines.some((l) => (l.qty_received || 0) > 0)) return { ok: false, status: 409, error: 'Part of this order was received; close it short instead.' };
    po.status = 'cancelled'; po.closed_at = at; po.closed_by = user.id; po.close_reason = (input.reason || '').slice(0, 300) || null; return { ok: true, po, movements: [] };
  }
  if (action === 'close') {
    const e = need(can(user, 'recommend_approve'), 'Only purchasing can close an order short.'); if (e) return e;
    if (!(input.reason || '').trim()) return { ok: false, status: 400, error: 'Say why the rest will not be delivered.' };
    po.status = 'closed'; po.closed_at = at; po.closed_by = user.id; po.close_reason = input.reason!.slice(0, 300); return { ok: true, po, movements: [] };
  }
  // receive: a goods receipt at the order's location; only accepted quantities enter stock, at the order's unit cost.
  const e = need(can(user, 'po_receive') && sees(user, po.location_id), 'Only someone at the delivery location can receive this order.'); if (e) return e;
  const grnId = input.grn_id!, lines: GoodsReceipt['lines'] = [];
  for (const x of input.lines || []) {
    const l = po.lines.find((y) => y.item_id === x.item_id); if (!l) return { ok: false, status: 400, error: `${x.item_id} is not on this order.` };
    const rec = Number(x.received || 0), dmg = Number(x.damaged || 0);
    if (!(rec >= 0) || !(dmg >= 0) || dmg > rec) return { ok: false, status: 400, error: 'Received and damaged quantities must be zero or more, and damaged cannot exceed received.' };
    const remaining = l.qty_base - (l.qty_received || 0);
    if (rec - dmg > remaining * (1 + RECEIPT_TOLERANCE) + 1e-9) return { ok: false, status: 409, error: `More ${x.item_id} than ordered (${r3(remaining)} left on the order). Refuse the extra or ask purchasing to amend the order.` };
    if (rec > 0) lines.push({ item_id: l.item_id, qty_received: r3(rec), qty_damaged: r3(dmg) });
  }
  if (!lines.length) return { ok: false, status: 400, error: 'Enter what arrived.' };
  for (const x of lines) {
    const l = po.lines.find((y) => y.item_id === x.item_id)!, accepted = r3(x.qty_received - x.qty_damaged);
    l.qty_received = r3((l.qty_received || 0) + accepted);
    if (accepted > 0) mv.push({ id: `MV-${grnId}-${x.item_id}`, type: 'purchase_receipt', item_id: x.item_id, qty_base: accepted, to_loc: po.location_id, unit_cost: l.unit_cost, event_at: at, recorded_at: at, ref_type: 'goods_receipt', ref_id: grnId, actor: user.id, approved_by: user.id, idem_key: `grn:${grnId}:${x.item_id}` });
  }
  po.status = po.lines.every((l) => (l.qty_received || 0) >= l.qty_base * (1 - MATCH_TOLERANCE)) ? 'received' : 'partially_received';
  const receipt: GoodsReceipt = { id: grnId, po_id: po.id, location_id: po.location_id, received_by: user.id, received_at: at, note: (input.note || '').slice(0, 300) || null, lines };
  const shortDamaged = lines.filter((x) => x.qty_damaged > 0).length;
  return { ok: true, po, movements: mv, receipt, warning: shortDamaged ? `${shortDamaged} line(s) had damaged goods; they were not taken into stock. Raise a return or ask for a credit.` : undefined };
}

/** Quantities already accepted into stock against an order, by canonical item. */
export function receivedFor(d: Data, poId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of (d.receipts || []).filter((x) => x.po_id === poId)) for (const l of g.lines) { const k = canonical(d, l.item_id); out[k] = r3((out[k] || 0) + l.qty_received - l.qty_damaged); }
  return out;
}
/** Quantities already invoiced (approved) against an order, by canonical item, excluding one invoice. */
function invoicedFor(d: Data, poId: string, except: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of d.invoices.filter((x) => x.po_id === poId && x.status === 'approved' && x.id !== except)) for (const l of i.lines) if (l.item_id && l.qty != null && l.factor) { const k = canonical(d, l.item_id); out[k] = r3((out[k] || 0) + l.qty * l.factor); }
  return out;
}

export interface MatchCheck { code: string; severity: 'block' | 'warn'; line?: number; en: string; ar: string }
/** Three-way match: the invoice against its order and what was received. */
export function threeWay(d: Data, inv: Invoice): MatchCheck[] {
  if (!inv.po_id) return [];
  const po = d.orders.find((o) => o.id === inv.po_id), out: MatchCheck[] = [];
  if (!po) return [{ code: 'po_unknown', severity: 'block', en: `Order ${inv.po_id} is not found (or is older than the history kept on screen).`, ar: `أمر الشراء ${inv.po_id} غير موجود.` }];
  if (po.supplier_id !== inv.supplier_id) out.push({ code: 'po_supplier', severity: 'block', en: 'The invoice supplier is not the order’s supplier.', ar: 'مورد الفاتورة ليس مورد أمر الشراء.' });
  if (po.location_id !== inv.location_id) out.push({ code: 'po_location', severity: 'warn', en: 'The invoice location differs from the order’s delivery location.', ar: 'موقع الفاتورة يختلف عن موقع التسليم في أمر الشراء.' });
  const rec = receivedFor(d, po.id), before = invoicedFor(d, po.id, inv.id);
  for (const l of inv.lines) {
    if (l.flags.includes('excluded') || !l.item_id || l.qty == null || !l.factor) continue;
    const k = canonical(d, l.item_id), pl = po.lines.find((x) => canonical(d, x.item_id) === k), q = l.qty * l.factor;
    if (!pl) { out.push({ code: 'po_extra_item', severity: 'warn', line: l.line_no, en: `Line ${l.line_no}: this item is not on order ${po.id}.`, ar: `السطر ${l.line_no}: الصنف غير موجود في أمر الشراء.` }); continue; }
    const open = (rec[k] || 0) - (before[k] || 0);
    if (q > open * (1 + MATCH_TOLERANCE) + 1e-6) out.push({ code: 'po_over_invoiced', severity: 'block', line: l.line_no, en: `Line ${l.line_no}: invoiced ${r3(q)} but only ${r3(Math.max(0, open))} received and not yet invoiced. Receive the goods first, or correct the invoice.`, ar: `السطر ${l.line_no}: الكمية المفوترة أكبر من المستلمة.` });
    else if (q < open * (1 - MATCH_TOLERANCE)) out.push({ code: 'po_under_invoiced', severity: 'warn', line: l.line_no, en: `Line ${l.line_no}: ${r3(open - q)} received but not on this invoice (a later invoice may follow).`, ar: `السطر ${l.line_no}: كمية مستلمة لم تُفوتر بعد.` });
    if (l.unit_price != null) { const cost = l.unit_price / l.factor, pct = pl.unit_cost ? (cost / pl.unit_cost - 1) * 100 : 0; if (Math.abs(pct) >= d.policy.price_alert_pct) out.push({ code: 'po_price', severity: 'warn', line: l.line_no, en: `Line ${l.line_no}: price ${r3(cost)} vs order ${pl.unit_cost} (${r2(pct)}%).`, ar: `السطر ${l.line_no}: السعر يختلف عن أمر الشراء بنسبة ${r2(pct)}%.` }); }
  }
  return out;
}

/** Order candidates for an invoice: open or received orders from the same supplier with goods received and not fully invoiced. */
export function poCandidates(d: Data, inv: Pick<Invoice, 'supplier_id' | 'location_id'>) {
  return d.orders.filter((o) => o.supplier_id === inv.supplier_id && ['sent', 'confirmed', 'partially_received', 'received'].includes(o.status) && Object.keys(receivedFor(d, o.id)).length)
    .map((o) => ({ id: o.id, location_id: o.location_id, status: o.status, total: o.total, created_at: o.created_at }));
}

// --- Supplier returns ------------------------------------------------------------------------------------------------
export function draftReturn(d: Data, b: { supplier_id: string; location_id: string; reason: string; invoice_id?: string; lines: { item_id: string; qty: number }[] }, user: User, at: string, id: string): { ok: true; ret: SupplierReturn } | { ok: false; error: string } {
  if (!can(user, 'return_create') || !sees(user, b.location_id)) return { ok: false, error: 'Your role cannot raise a return at this location.' };
  const sup = d.suppliers.find((s) => s.id === b.supplier_id); if (!sup) return { ok: false, error: 'Choose the supplier.' };
  if (!d.locations.some((l) => l.id === b.location_id)) return { ok: false, error: 'Choose the location the goods leave from.' };
  if (!String(b.reason || '').trim()) return { ok: false, error: 'Give the reason (damaged, wrong item, quality, expired…).' };
  const uc = latest(d), pos = positions(d), lines: SupplierReturn['lines'] = [];
  for (const l of (b.lines || []).slice(0, 40)) {
    const it = d.items.find((i) => i.id === l.item_id), q = Number(l.qty);
    if (!it || !(q > 0)) return { ok: false, error: 'Each line needs an item and a quantity.' };
    const onHand = pos.find((p) => p.location === b.location_id && p.item_id === it.id)?.available ?? 0;
    if (q > onHand + 1e-9) return { ok: false, error: `Only ${r3(onHand)} ${it.base_unit} of ${it.name_en} is available at this location.` };
    lines.push({ item_id: it.id, qty_base: r3(q), unit_cost: uc[canonical(d, it.id)] ?? 0 });
  }
  if (!lines.length) return { ok: false, error: 'Add at least one item.' };
  return { ok: true, ret: { id, supplier_id: sup.id, location_id: b.location_id, status: 'draft', reason: String(b.reason).slice(0, 300), invoice_id: b.invoice_id || null, total: r2(lines.reduce((a, l) => a + l.qty_base * l.unit_cost, 0)), created_by: user.id, created_at: at, lines } };
}
export function returnAct(d: Data, r0: SupplierReturn, action: 'approve' | 'cancel' | 'credit', user: User, at: string, input: { credit_note_no?: string; amount?: number } = {}): { ok: true; ret: SupplierReturn; movements: Movement[] } | { ok: false; error: string; status?: number } {
  const r: SupplierReturn = structuredClone(r0);
  if (action === 'approve') {
    if (r.status !== 'draft') return { ok: false, status: 409, error: `This return is already ${r.status}.` };
    if (!can(user, 'return_approve')) return { ok: false, status: 403, error: 'Your role cannot approve returns.' };
    const sod = separate(user.id, r.created_by); if (sod) return { ok: false, status: 403, error: sod };
    const pos = positions(d);
    for (const l of r.lines) { const avail = pos.find((p) => p.location === r.location_id && p.item_id === l.item_id)?.available ?? 0; if (l.qty_base > avail + 1e-9) return { ok: false, status: 409, error: `Stock changed: only ${r3(avail)} of ${l.item_id} is available now.` }; }
    r.status = 'approved'; r.approved_by = user.id; r.approved_at = at;
    const movements: Movement[] = r.lines.map((l) => ({ id: `MV-${r.id}-${l.item_id}`, type: 'return_to_supplier', item_id: l.item_id, qty_base: l.qty_base, from_loc: r.location_id, unit_cost: l.unit_cost, event_at: at, recorded_at: at, ref_type: 'supplier_return', ref_id: r.id, actor: r.created_by, approved_by: user.id, idem_key: `return:${r.id}:${l.item_id}` }));
    return { ok: true, ret: r, movements };
  }
  if (action === 'cancel') {
    if (r.status !== 'draft') return { ok: false, status: 409, error: 'Only a draft return can be cancelled; an approved return has left the stock.' };
    if (!(r.created_by === user.id || can(user, 'return_approve'))) return { ok: false, status: 403, error: 'Only the person who raised it or an approver can cancel it.' };
    r.status = 'cancelled'; return { ok: true, ret: r, movements: [] };
  }
  if (r.status !== 'approved') return { ok: false, status: 409, error: 'Record the credit note after the return is approved.' };
  if (!can(user, 'payment_record')) return { ok: false, status: 403, error: 'Only finance records credit notes.' };
  const amt = Number(input.amount);
  if (!String(input.credit_note_no || '').trim() || !(amt > 0)) return { ok: false, status: 400, error: 'Enter the credit note number and amount.' };
  if (amt > r.total * 1.2 + 1) return { ok: false, status: 409, error: `The credit (SAR ${amt}) is far above the returned value (SAR ${r.total}). Check the amount.` };
  r.status = 'credited'; r.credit_note_no = String(input.credit_note_no).slice(0, 60); r.credit = r2(amt); r.credited_by = user.id; r.credited_at = at;
  return { ok: true, ret: r, movements: [] };
}

// --- Supplier balances -----------------------------------------------------------------------------------------------
export interface BalanceSums { invoiced_before: Record<string, number>; paid: Record<string, number>; credited: Record<string, number> }
/** What the company owes each supplier: approved invoices − payments − credit notes; overdue by the supplier's payment days. */
export function balances(d: Data, sums: BalanceSums) {
  return d.suppliers.map((s) => {
    const inv = d.invoices.filter((i) => i.supplier_id === s.id && i.status === 'approved' && i.adapter !== 'quote');
    const invoiced = r2((sums.invoiced_before[s.id] || 0) + inv.reduce((a, i) => a + (i.total || 0), 0));
    const balance = r2(invoiced - (sums.paid[s.id] || 0) - (sums.credited[s.id] || 0));
    const days = s.payment_days ?? (s.terms === 'cash' ? 0 : 30);
    const dueBefore = new Date(Date.parse(`${d.today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
    const overdueInv = inv.filter((i) => (i.invoice_date || '') < dueBefore).reduce((a, i) => a + (i.total || 0), 0);
    const overdue = r2(Math.max(0, Math.min(balance, overdueInv + (sums.invoiced_before[s.id] || 0) - (sums.paid[s.id] || 0) - (sums.credited[s.id] || 0))));
    const open = d.orders.filter((o) => o.supplier_id === s.id && ['approved', 'sent', 'confirmed', 'partially_received'].includes(o.status)).reduce((a, o) => a + o.total, 0);
    const pendingCredit = (d.returns || []).filter((r) => r.supplier_id === s.id && r.status === 'approved').reduce((a, r) => a + r.total, 0);
    return { supplier_id: s.id, name_en: s.name_en, name_ar: s.name_ar, terms: s.terms, payment_days: days, credit_limit: s.credit_limit ?? null,
      invoiced, paid: r2(sums.paid[s.id] || 0), credited: r2(sums.credited[s.id] || 0), balance, overdue, open_orders: r2(open), credit_expected: r2(pendingCredit),
      headroom: s.credit_limit != null ? r2(s.credit_limit - balance - open) : null };
  });
}
