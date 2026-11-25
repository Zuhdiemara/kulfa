// Automatic transfer orders, the shortfall to purchasing, warehouse pick lists, items to close and the closing-count
// export for the POS (the client's case: journey steps 1, 2.1 and 5, wish 6, challenges 3 and 7).
import { can, Denied, require, sees } from '../auth.ts';
import { addDays } from '../dates.ts';
import { draftPo } from '../procurement.ts';
import { itemsToClose, transferPlan, transferShortfall, type ShortfallLine } from '../replenish.ts';
import { audit, putItem, putPo, putTransfer, uid } from '../store.ts';
import { receiptCode } from '../transfers.ts';
import { body, r2 } from '../shared.ts';
import type { Transfer } from '../types.ts';
import type { Ctx } from './ctx.ts';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function replenishRoutes(c: Ctx): Promise<Response | null> {
  const { req, p, M, d, user, db, S, at, ok, bad, url, name } = c;

  // Drafts purchase orders (one per supplier, delivered to the warehouse) for a shortfall. Returns what was drafted.
  const draftShortfall = async (lines: ShortfallLine[], why: string) => {
    const wh = d.locations.find((l) => l.kind === 'warehouse')?.id;
    if (!wh || !lines.length) return [];
    const bySup: Record<string, ShortfallLine[]> = {};
    for (const l of lines) if (l.supplier_id) (bySup[l.supplier_id] ||= []).push(l);
    const made: ({ supplier_id: string; error: string } | { id: string; supplier_id: string; lines: number; total: number })[] = [];
    for (const [sup, ls] of Object.entries(bySup)) {
      const r = draftPo(d, { supplier_id: sup, location_id: wh, expected_date: addDays(d.today, 1), lines: ls.map((l) => ({ item_id: l.item_id, qty: l.qty })) }, user, at, uid('PO'));
      if (!r.ok) { made.push({ supplier_id: sup, error: r.error }); continue; }
      await db.batch([...putPo(db, S, r.po), audit(db, S, user, 'po_created', 'purchase_order', r.po.id, { supplier: sup, from: why, for: [...new Set(ls.flatMap((l) => l.for_locations))], lines: ls.length })]);
      d.orders.push(r.po);
      made.push({ id: r.po.id, supplier_id: sup, lines: r.po.lines.length, total: r.po.total });
    }
    return made;
  };

  // --- Transfer plan (automatic transfer orders) --------------------------------------------------------------------------
  if (p === '/api/transfer-plan' && M === 'GET') {
    if (!can(user, 'transfer_allocate') && !can(user, 'recommend_view') && !can(user, 'transfer_request')) throw new Denied('The transfer plan is for the warehouse, purchasing and site managers.');
    const plan = transferPlan(d);
    const mine = plan.plans.filter((s) => sees(user, s.location_id) || sees(user, s.from_loc));
    return ok({ ...plan, plans: mine.map((s) => ({ ...s, from_name: name(s.from_loc) })), can_apply: can(user, 'transfer_approve'), can_order: can(user, 'po_create') });
  }
  if (p === '/api/transfer-plan/apply' && M === 'POST') {
    require(user, 'transfer_approve');
    const b = await body(req), only = Array.isArray(b.sites) ? new Set(b.sites.map(String)) : null;
    const plan = transferPlan(d), made: { id: string; code: string; to: string; lines: number }[] = [];
    for (const s of plan.plans.filter((x) => (!only || only.has(x.location_id)) && sees(user, x.from_loc))) {
      const lines = s.lines.filter((l) => l.from_stock > 0);
      if (!lines.length) continue;
      const t: Transfer = { id: uid('TR'), code: receiptCode(d.transfers), from_loc: s.from_loc, to_loc: s.location_id, status: 'approved', requested_by: user.id, approved_by: user.id, created_at: at,
        sla_due: `${addDays(d.today, 1)}T12:00:00`, urgent: false, lines: lines.map((l) => ({ item_id: l.item_id, qty_requested: l.from_stock, qty_allocated: 0, qty_dispatched: 0, qty_received: 0, qty_damaged: 0 })) };
      await db.batch([...putTransfer(db, S, t), audit(db, S, user, 'transfer_planned', 'transfer', t.id, { from: t.from_loc, to: t.to_loc, lines: t.lines.length, source: 'transfer_plan' })]);
      d.transfers.push(t);
      made.push({ id: t.id, code: t.code, to: s.location_id, lines: t.lines.length });
    }
    const orders = b.order_shortfall !== false && can(user, 'po_create') ? await draftShortfall(only ? plan.shortfall.filter((l) => l.for_locations.some((x) => only.has(x))) : plan.shortfall, 'transfer_plan') : [];
    return ok({ transfers: made, purchase_drafts: orders, kitchen_shortfall: plan.kitchen_shortfall,
      note: 'Transfers are approved and wait for the warehouse to pick (allocate) them. Purchase drafts wait for approval by someone other than their creator.' });
  }

  // --- The rest of a partly available request goes to purchasing (journey step 2.1) -----------------------------------------
  const shM = p.match(/^\/api\/transfers\/(TR-[A-Z0-9]+)\/shortfall$/);
  if (shM) {
    const t = d.transfers.find((x) => x.id === shM[1]);
    if (!t || !(sees(user, t.from_loc) || sees(user, t.to_loc))) return bad('No such transfer', 404);
    const lines = transferShortfall(d, t.id);
    if (M === 'GET') return ok({ transfer_id: t.id, lines });
    require(user, 'po_create');
    if (t.status !== 'allocated' && t.status !== 'dispatched') return bad('Send the rest to purchasing after the warehouse has picked what it has.', 409);
    if (!lines.length) return bad('Everything requested was picked; nothing is short.', 409);
    return ok({ purchase_drafts: await draftShortfall(lines, t.code) });
  }

  // --- Pick list to print (journey step 5) --------------------------------------------------------------------------------
  const plM = p.match(/^\/api\/transfers\/(TR-[A-Z0-9]+)\/picklist$/);
  if (plM && M === 'GET') {
    const t = d.transfers.find((x) => x.id === plM[1]);
    if (!t || !(sees(user, t.from_loc) || sees(user, t.to_loc))) return bad('No such transfer', 404);
    const it = (id: string) => d.items.find((i) => i.id === id);
    const rows = t.lines.map((l, k) => `<tr><td>${k + 1}</td><td>${esc(it(l.item_id)?.name_en)}<br><span dir="rtl">${esc(it(l.item_id)?.name_ar)}</span></td><td>${esc(it(l.item_id)?.base_unit)}</td><td class="n">${r2(l.qty_requested)}</td><td class="n"><b>${r2(l.qty_allocated || l.qty_requested)}</b></td><td></td><td></td></tr>`).join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Pick list ${esc(t.code)}</title><style>body{font:14px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin:16px 0}td,th{border:1px solid #999;padding:6px;text-align:left}.n{text-align:right}.code{font:700 28px monospace;letter-spacing:3px;border:2px solid #111;padding:6px 12px;display:inline-block}.sig{display:flex;gap:24px;margin-top:32px}.sig div{flex:1;border-top:1px solid #111;padding-top:4px}@media print{button{display:none}}</style></head>
<body><button onclick="print()">Print</button><h1>Pick list · قائمة التجهيز</h1><p>${esc(name(t.from_loc))} → <b>${esc(name(t.to_loc))}</b> · ${esc(t.created_at.slice(0, 16).replace('T', ' '))}${t.urgent ? ' · <b>URGENT</b>' : ''}</p>
<p>Receipt code (the branch enters it on arrival) · رمز الاستلام: <span class="code">${esc(t.code)}</span></p>
<table><tr><th>#</th><th>Item · الصنف</th><th>Unit</th><th class="n">Requested</th><th class="n">To pick</th><th>Picked ✓</th><th>Note</th></tr>${rows}</table>
<div class="sig"><div>Warehouse · المستودع</div><div>Driver · السائق</div><div>Received by · المستلم</div></div><p style="margin-top:24px;font-size:12px">Fictional demo data.</p></body></html>`;
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }

  // --- Items to close (challenge 7) ----------------------------------------------------------------------------------------
  if (p === '/api/items/to-close' && M === 'GET') {
    if (!can(user, 'mapping_edit') && !can(user, 'policy_edit')) throw new Denied('Closing items is for the cost controller.');
    return ok({ items: itemsToClose(d, Number(url.searchParams.get('days')) || 45) });
  }
  const clM = p.match(/^\/api\/items\/([A-Z0-9-]+)\/close$/);
  if (clM && M === 'POST') {
    if (!can(user, 'mapping_edit') && !can(user, 'policy_edit')) throw new Denied('Closing items is for the cost controller.');
    const item = d.items.find((i) => i.id === clM[1]);
    if (!item || item.status !== 'active') return bad('Only an active item can be closed', 409);
    const reason = String((await body(req)).reason || '').trim().slice(0, 200);
    if (!reason) return bad('Give a reason (for example: no longer bought)');
    await db.batch([putItem(db, S, { ...item, status: 'discontinued', effective_to: d.today }), audit(db, S, user, 'item_closed', 'item', item.id, { reason })]);
    return ok({ item_id: item.id, status: 'discontinued' });
  }

  // --- Closing counts for the POS (challenge 3: today's Excel to the warehouse, re-keyed into the POS) ------------------------
  if (p === '/api/export/counts.csv' && M === 'GET') {
    const l = url.searchParams.get('loc') || '';
    if (!d.locations.some((x) => x.id === l)) return bad('Choose a location');
    if (!sees(user, l) || (!can(user, 'view_group') && !can(user, 'transfer_allocate') && !can(user, 'transfer_receive'))) throw new Denied('This location is outside your access.');
    const counts = d.counts.filter((x) => x.location_id === l && x.status === 'approved').sort((a, b) => b.count_date.localeCompare(a.count_date));
    const last = counts[0];
    if (!last) return bad('No approved count for this location yet', 404);
    const head = 'count_date,location_id,item_id,item_name_en,item_name_ar,unit,qty_base';
    const rows = Object.entries(last.lines).map(([id, q]) => { const it = d.items.find((i) => i.id === id); return [last.count_date, l, id, it?.name_en, it?.name_ar, it?.base_unit, q].map(csvCell).join(','); });
    return new Response(['﻿' + head, ...rows].join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="counts-${l}-${last.count_date}.csv"`, 'cache-control': 'no-store' } });
  }
  return null;
}
