// Purchase orders, goods receipts, suppliers (master data, balances, payments) and returns to suppliers.
import { can, Denied, require, sees } from '../auth.ts';
import { drainOutbox } from '../integrations.ts';
import { balances, draftPo, draftReturn, OPEN_PO, poAct, receivedFor, returnAct, type BalanceSums, type PoAction } from '../procurement.ts';
import { audit, putMovement, putOutbox, putPayment, putPo, putReceipt, putReturn, putSupplier, uid } from '../store.ts';
import { body } from '../shared.ts';
import { supplierLink } from '../supplierlink.ts';
import type { Data, Supplier } from '../types.ts';
import type { Ctx } from './ctx.ts';

/** Sums the in-memory window cannot see: invoices older than the window, every payment and every credit note. */
async function balanceSums(db: D1Database, S: string, d: Data): Promise<BalanceSums> {
  const [older, paid, cred] = (await db.batch([
    db.prepare("SELECT supplier_id, SUM(COALESCE(total_halalas, ROUND(total * 100))) AS h FROM invoices WHERE sb = ? AND status = 'approved' AND COALESCE(invoice_date, substr(created_at, 1, 10)) < ? GROUP BY supplier_id").bind(S, d.history_from || '0000-00-00'),
    db.prepare('SELECT supplier_id, SUM(amount_halalas) AS h FROM supplier_payments WHERE sb = ? GROUP BY supplier_id').bind(S),
    db.prepare("SELECT supplier_id, SUM(credit_halalas) AS h FROM supplier_returns WHERE sb = ? AND status = 'credited' GROUP BY supplier_id").bind(S),
  ])).map((r) => Object.fromEntries((r.results as any[]).map((x) => [x.supplier_id, (x.h || 0) / 100])));
  return { invoiced_before: older, paid, credited: cred };
}

export async function procurementRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, waitUntil } = c;
  if (!/^\/api\/(purchase-orders|suppliers|returns)/.test(p)) return null;
  const supName = (id: string) => d.suppliers.find((s) => s.id === id)?.name_en || id;
  const seesPo = (o: { location_id: string }) => can(user, 'recommend_view') || can(user, 'po_create') && sees(user, o.location_id) || can(user, 'po_receive') && sees(user, o.location_id);

  // --- Purchase orders --------------------------------------------------------------------------------------------------
  if (p === '/api/purchase-orders' && M === 'GET') {
    if (!can(user, 'recommend_view') && !can(user, 'po_create') && !can(user, 'po_receive')) throw new Denied('Purchase orders are for purchasing, the warehouse and receivers.');
    const status = url.searchParams.get('status');
    const list = d.orders.filter(seesPo).filter((o) => !status || (status === 'open' ? OPEN_PO.includes(o.status) : o.status === status)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200);
    const links = can(user, 'recommend_approve') || can(user, 'po_create');
    return ok({ orders: await Promise.all(list.map(async (o) => ({ ...o, supplier_name: supName(o.supplier_id), received: receivedFor(d, o.id), receipts: (d.receipts || []).filter((g) => g.po_id === o.id),
      supplier_link: links && ['sent', 'confirmed'].includes(o.status) ? await supplierLink(env, url.origin, S, o.id) : null }))),
      suppliers: d.suppliers.filter((s) => s.active).map((s) => ({ id: s.id, name_en: s.name_en, name_ar: s.name_ar, terms: s.terms, direct: !!s.direct, lead_days: s.lead_days })),
      locations: d.locations.filter((l) => sees(user, l.id)).map((l) => ({ id: l.id, name_en: l.name_en, name_ar: l.name_ar, kind: l.kind })),
      items: d.items.filter((i) => i.status === 'active' && i.kind === 'raw').map((i) => ({ id: i.id, name_en: i.name_en, name_ar: i.name_ar, unit: i.base_unit, supplier: i.default_supplier ?? null })),
      can: { create: can(user, 'po_create'), approve: can(user, 'recommend_approve'), receive: can(user, 'po_receive') } });
  }
  if (p === '/api/purchase-orders' && M === 'POST') {
    const r = draftPo(d, await body(req), user, at, uid('PO'));
    if (!r.ok) return bad(r.error, /role|access/.test(r.error) ? 403 : 400);
    await db.batch([...putPo(db, S, r.po), audit(db, S, user, 'po_created', 'purchase_order', r.po.id, { supplier: r.po.supplier_id, location: r.po.location_id, total: r.po.total, lines: r.po.lines.length })]);
    return ok({ order: r.po });
  }
  const poM = p.match(/^\/api\/purchase-orders\/(PO-[A-Z0-9]+)\/(approve|reject|send|receive|close|cancel)$/);
  if (poM && M === 'POST') {
    const po = d.orders.find((o) => o.id === poM[1]);
    if (!po || !seesPo(po)) return bad('No such order', 404);
    const b = await body(req);
    if (b.version != null && Number(b.version) !== Number(po.version || 0)) return bad('This order changed in another session. Reload it before continuing.', 409);
    let headroom: number | null = null;
    if (poM[2] === 'approve') headroom = balances(d, await balanceSums(db, S, d)).find((x) => x.supplier_id === po.supplier_id)?.headroom ?? null;
    const grnId = uid('GRN');
    const r = poAct(d, po, poM[2] as PoAction, user, at, { lines: b.lines, reason: b.reason, override_cash: !!b.override_cash, override_credit: !!b.override_credit, headroom: headroom == null ? null : headroom + (po.status === 'draft' ? 0 : po.total), note: b.note, grn_id: grnId });
    if (!r.ok) return bad(r.error, r.status || 400);
    const stmts = [...putPo(db, S, r.po), ...(r.receipt ? putReceipt(db, S, r.receipt) : []), ...r.movements.map((m) => putMovement(db, S, m)),
      audit(db, S, user, `po_${poM[2]}`, 'purchase_order', po.id, { status: r.po.status, receipt: r.receipt?.id, lines: r.receipt?.lines.length, reason: b.reason || null })];
    if (poM[2] === 'send') stmts.push(putOutbox(db, S, 'po.sent', { po_id: po.id, supplier_id: po.supplier_id, location_id: po.location_id, total: po.total, link: await supplierLink(env, url.origin, S, po.id), summary: `Purchase order ${po.id} sent to ${supName(po.supplier_id)}`, summary_ar: `أُرسل أمر الشراء ${po.id}` }));
    if (poM[2] === 'receive') stmts.push(putOutbox(db, S, 'po.received', { po_id: po.id, receipt_id: r.receipt!.id, status: r.po.status, by: user.id, summary: `Goods received against ${po.id}`, summary_ar: `استُلمت بضاعة أمر الشراء ${po.id}` }));
    await db.batch(stmts);
    if (['send', 'receive'].includes(poM[2])) waitUntil(drainOutbox(db, env));
    return ok({ order: r.po, receipt: r.receipt || null, warning: r.warning || null, supplier_link: poM[2] === 'send' ? await supplierLink(env, url.origin, S, po.id) : null });
  }

  // --- Suppliers: master data, balances, payments --------------------------------------------------------------------------
  if (p === '/api/suppliers' && M === 'GET') {
    if (!can(user, 'supplier_edit') && !can(user, 'view_group') && !can(user, 'recommend_view')) throw new Denied('Supplier balances are for purchasing and finance.');
    const bal = balances(d, await balanceSums(db, S, d));
    return ok({ suppliers: d.suppliers.map((s) => ({ ...s, ...bal.find((x) => x.supplier_id === s.id) })), payments: (d.payments || []).slice(0, 100),
      can: { edit: can(user, 'supplier_edit'), pay: can(user, 'payment_record') }, note: 'Kulfa records payments made in the ERP or bank; it never moves money.' });
  }
  if (p === '/api/suppliers' && M === 'POST') {
    require(user, 'supplier_edit');
    const b = await body(req), cur = d.suppliers.find((s) => s.id === b.id);
    const id = cur ? cur.id : String(b.id || '').trim().toUpperCase();
    if (!cur && !/^S-[A-Z0-9-]{2,30}$/.test(id)) return bad('A new supplier needs an id like S-DAIRY.');
    const txt = (v: unknown, n = 120) => (v == null || v === '' ? null : String(v).slice(0, n));
    const num = (v: unknown, max: number) => (v == null || v === '' ? null : Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Number(v) : NaN);
    const next: Supplier = { ...(cur || { id, active: true, vat_registered: true, terms: 'credit', lead_days: 2 }), id,
      name_en: txt(b.name_en) ?? cur?.name_en ?? '', name_ar: txt(b.name_ar) ?? cur?.name_ar ?? txt(b.name_en) ?? '',
      terms: b.terms === 'cash' ? 'cash' : b.terms === 'credit' ? 'credit' : cur?.terms || 'credit', lead_days: num(b.lead_days, 60) ?? cur?.lead_days ?? 2,
      vat_registered: b.vat_registered == null ? cur?.vat_registered ?? true : !!b.vat_registered, active: b.active == null ? cur?.active ?? true : !!b.active, direct: b.direct == null ? !!cur?.direct : !!b.direct,
      payment_days: b.payment_days === undefined ? cur?.payment_days ?? null : num(b.payment_days, 365), credit_limit: b.credit_limit === undefined ? cur?.credit_limit ?? null : num(b.credit_limit, 100_000_000),
      contact_name: b.contact_name === undefined ? cur?.contact_name ?? null : txt(b.contact_name), phone: b.phone === undefined ? cur?.phone ?? null : txt(b.phone, 30),
      email: b.email === undefined ? cur?.email ?? null : txt(b.email), vat_number: b.vat_number === undefined ? cur?.vat_number ?? null : txt(b.vat_number, 20),
      cr_number: b.cr_number === undefined ? cur?.cr_number ?? null : txt(b.cr_number, 20), notes: b.notes === undefined ? cur?.notes ?? null : txt(b.notes, 500), updated_by: user.id, updated_at: at };
    if (!next.name_en) return bad('Enter the supplier name.');
    if ([next.lead_days, next.payment_days, next.credit_limit].some((x) => Number.isNaN(x))) return bad('Numbers must be zero or more.');
    if (next.vat_number && !/^3\d{13}3$/.test(next.vat_number)) return bad('A Saudi VAT number has 15 digits and starts and ends with 3.');
    if (next.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(next.email)) return bad('Enter a valid email address.');
    await db.batch([putSupplier(db, S, next), audit(db, S, user, cur ? 'supplier_updated' : 'supplier_created', 'supplier', id, { fields: Object.keys(b).filter((k) => k !== 'id') })]);
    return ok({ supplier: next });
  }
  const payM = p.match(/^\/api\/suppliers\/(S-[A-Z0-9-]+)\/payments$/);
  if (payM && M === 'POST') {
    require(user, 'payment_record');
    const sup = d.suppliers.find((s) => s.id === payM[1]); if (!sup) return bad('No such supplier', 404);
    const b = await body(req), amount = Math.round(Number(b.amount) * 100) / 100;
    if (!(amount > 0) || amount > 100_000_000) return bad('Enter the amount paid.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.paid_on || '')) || b.paid_on > d.today) return bad('Enter the payment date (not in the future).');
    const method = ['bank_transfer', 'cheque', 'cash', 'card', 'offset'].includes(b.method) ? b.method : null; if (!method) return bad('Choose how it was paid.');
    const pay = { id: uid('PAY'), supplier_id: sup.id, amount, paid_on: b.paid_on, method, reference: b.reference ? String(b.reference).slice(0, 60) : null, recorded_by: user.id, recorded_at: at };
    await db.batch([putPayment(db, S, pay), audit(db, S, user, 'payment_recorded', 'supplier', sup.id, { amount, paid_on: b.paid_on, method, reference: pay.reference })]);
    return ok({ payment: pay });
  }

  // --- Returns to suppliers ---------------------------------------------------------------------------------------------------
  if (p === '/api/returns' && M === 'GET') {
    if (!can(user, 'return_create') && !can(user, 'return_approve') && !can(user, 'payment_record') && !can(user, 'view_group')) throw new Denied('Returns are for the warehouse, branches, purchasing and finance.');
    return ok({ returns: (d.returns || []).filter((r) => sees(user, r.location_id) || can(user, 'return_approve') || can(user, 'view_group')).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((r) => ({ ...r, supplier_name: supName(r.supplier_id) })),
      can: { create: can(user, 'return_create'), approve: can(user, 'return_approve'), credit: can(user, 'payment_record') } });
  }
  if (p === '/api/returns' && M === 'POST') {
    const r = draftReturn(d, await body(req), user, at, uid('RT'));
    if (!r.ok) return bad(r.error, /role/.test(r.error) ? 403 : 400);
    await db.batch([...putReturn(db, S, r.ret), audit(db, S, user, 'return_created', 'supplier_return', r.ret.id, { supplier: r.ret.supplier_id, location: r.ret.location_id, total: r.ret.total, reason: r.ret.reason })]);
    return ok({ return: r.ret });
  }
  const rtM = p.match(/^\/api\/returns\/(RT-[A-Z0-9]+)\/(approve|cancel|credit)$/);
  if (rtM && M === 'POST') {
    const ret = (d.returns || []).find((x) => x.id === rtM[1]); if (!ret) return bad('No such return', 404);
    const b = await body(req);
    const r = returnAct(d, ret, rtM[2] as 'approve' | 'cancel' | 'credit', user, at, { credit_note_no: b.credit_note_no, amount: b.amount });
    if (!r.ok) return bad(r.error, r.status || 400);
    await db.batch([...putReturn(db, S, r.ret), ...r.movements.map((m) => putMovement(db, S, m)), audit(db, S, user, `return_${rtM[2]}${rtM[2] === 'credit' ? 'ed' : rtM[2] === 'cancel' ? 'led' : 'd'}`, 'supplier_return', ret.id, { status: r.ret.status, credit_note_no: r.ret.credit_note_no ?? null, credit: r.ret.credit ?? null })]);
    return ok({ return: r.ret, movements: r.movements.length });
  }
  return null;
}
