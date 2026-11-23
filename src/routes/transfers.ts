// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { require, sees } from '../auth.ts';
import { addDays } from '../dates.ts';
import { positions } from '../ledger.ts';
import { audit, putMovement, putOutbox, putTransfer, uid } from '../store.ts';
import { act, overdue, receiptCode, type TransferAction } from '../transfers.ts';
import type { Transfer } from '../types.ts';
import { drainOutbox } from '../integrations.ts';
import { r2, body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function transfersRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Transfers --------------------------------------------------------------------------------------------------------
  if (p === '/api/transfers' && M === 'GET') {
    const list = d.transfers.filter((t) => sees(user, t.from_loc) || sees(user, t.to_loc));
    const open = list.filter((t) => !['received', 'closed_short', 'rejected', 'cancelled'].includes(t.status));
    const recent = list.filter((t) => !open.includes(t)).sort((a, b) => (b.dispatched_at || b.created_at).localeCompare(a.dispatched_at || a.created_at)).slice(0, 25);
    const items = d.items.filter((i) => i.status === 'active').map((i) => ({ id: i.id, name_en: i.name_en, name_ar: i.name_ar, unit: i.base_unit, kind: i.kind }));
    const pos = positions(d);
    const decorate = (t: Transfer) => ({ ...t, from_name: name(t.from_loc), to_name: name(t.to_loc), overdue: !!overdue({ transfers: [t] }, `${d.today}T12:00:00`, d.policy.transfer_sla_hours).length,
      lines: t.lines.map((l) => ({ ...l, name_en: d.items.find((i) => i.id === l.item_id)?.name_en, name_ar: d.items.find((i) => i.id === l.item_id)?.name_ar, unit: d.items.find((i) => i.id === l.item_id)?.base_unit, available: pos.find((x) => x.location === t.from_loc && x.item_id === l.item_id)?.available ?? 0 })) });
    return ok({ open: open.map(decorate), recent: recent.map(decorate), items, sla_hours: d.policy.transfer_sla_hours });
  }
  if (p === '/api/transfers' && M === 'POST') {
    const b = await body(req);
    require(user, 'transfer_request', b.to_loc);
    if (!loc(b.from_loc) || !loc(b.to_loc) || b.from_loc === b.to_loc) return bad('Choose two different locations');
    const lines = (Array.isArray(b.lines) ? b.lines : []).filter((l: any) => d.items.some((i) => i.id === l.item_id && i.status === 'active') && Number(l.qty) > 0).slice(0, 40);
    if (!lines.length) return bad('Add at least one item with a quantity');
    const t: Transfer = { id: uid('TR'), code: receiptCode(d.transfers), from_loc: b.from_loc, to_loc: b.to_loc, status: 'submitted', requested_by: user.id, created_at: at, sla_due: `${addDays(d.today, 1)}T12:00:00`, urgent: !!b.urgent,
      lines: lines.map((l: any) => ({ item_id: l.item_id, qty_requested: r2(Number(l.qty)), qty_allocated: 0, qty_dispatched: 0, qty_received: 0, qty_damaged: 0 })) };
    await db.batch([...putTransfer(db, S, t), audit(db, S, user, 'transfer_requested', 'transfer', t.id, { from: t.from_loc, to: t.to_loc, lines: t.lines.length })]);
    return ok({ transfer: t });
  }
  const trM = p.match(/^\/api\/transfers\/(TR-[A-Z0-9]+)\/(approve|reject|allocate|dispatch|receive|close|cancel)$/);
  if (trM && M === 'POST') {
    const t = d.transfers.find((x) => x.id === trM[1]);
    if (!t) return bad('No such transfer', 404);
    const b = await body(req);
    if (b.version != null && Number(b.version) !== Number(t.version || 0)) return bad('This transfer changed in another session. Reload it before continuing.', 409);
    const r = act(d, t, trM[2] as TransferAction, user, at, { allocations: b.allocations, lines: b.lines, request_id: typeof b.request_id === 'string' ? b.request_id.slice(0, 40) : undefined });
    if (!r.ok) return bad(r.error, 409);
    if (r.replay) return ok({ transfer: r.transfer, movements: 0, replay: true });
    const receivedEvent = { transfer_id: t.id, code: t.code, to: t.to_loc, status: r.transfer.status, by: user.id, summary: `Delivery ${t.code} received`, summary_ar: `استُلم التحويل ${t.code}` };
    await db.batch([...putTransfer(db, S, r.transfer), ...r.movements.map((m) => putMovement(db, S, m)), ...(trM[2] === 'receive' ? [putOutbox(db, S, 'transfer.received', receivedEvent)] : []), audit(db, S, user, `transfer_${trM[2]}`, 'transfer', t.id, { status: r.transfer.status, movements: r.movements.map((m) => m.id) })]);
    if (trM[2] === 'receive') waitUntil(drainOutbox(db, env));
    return ok({ transfer: r.transfer, movements: r.movements.length });
  }
  const scanM = p.match(/^\/api\/transfers\/code\/(K[0-9A-Z-]{4,12})$/);
  if (scanM) {
    const t = d.transfers.find((x) => x.code === scanM[1]);
    if (!t || !(sees(user, t.from_loc) || sees(user, t.to_loc))) return bad('No transfer with that code for your locations', 404);
    return ok({ id: t.id });
  }

  return null;
}
