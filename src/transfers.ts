// Transfer workflow: request → approve → allocate (reserves stock) → dispatch (driver; stock goes in transit)
// → receive (receiver; full or partial, with shortages and damage) → close (the warehouse writes off what never arrived).
// Stock changes only at confirmed stages. Every step is checked here, on the server, and is idempotent.
import { can, sees } from './auth.ts';
import { positions } from './ledger.ts';
import type { Data, Movement, Transfer, TransferStatus, User } from './types.ts';

/** A receipt code people can read out at the door: K + 6 characters with no look-alikes (no 0/O, 1/I/L, 2/Z, 5/S, 8/B).
 * About 113 million combinations, checked against existing codes; the database index (sb, code) is the final guard. */
const CODE_CHARS = 'ACDEFGHJKMNPQRTUVWXY34679';
export function receiptCode(existing: Pick<Transfer, 'code'>[], rnd: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32): string {
  const used = new Set(existing.map((t) => t.code));
  for (let i = 0; i < 20; i++) {
    const c = 'K' + Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(rnd() * CODE_CHARS.length)]).join('');
    if (!used.has(c)) return c;
  }
  throw new Error('Could not generate a unique receipt code');
}

export type TransferAction = 'approve' | 'reject' | 'allocate' | 'dispatch' | 'receive' | 'close' | 'cancel';
const NEXT: Record<TransferAction, TransferStatus[]> = {
  approve: ['submitted'], reject: ['submitted'], allocate: ['approved'], dispatch: ['allocated'],
  receive: ['dispatched', 'partially_received'], close: ['partially_received'], cancel: ['submitted', 'approved', 'allocated'],
};
export const allowedFrom = (a: TransferAction) => NEXT[a];
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface ReceiveLine { item_id: string; received: number; damaged?: number; note?: string }
export type Result = { ok: true; transfer: Transfer; movements: Movement[]; replay?: boolean } | { ok: false; error: string };

export function act(d: Pick<Data, 'movements' | 'transfers'>, t0: Transfer, action: TransferAction, user: User, at: string, input: { allocations?: Record<string, number>; lines?: ReceiveLine[]; request_id?: string } = {}): Result {
  const t: Transfer = structuredClone(t0);
  const perm = { approve: 'transfer_approve', reject: 'transfer_approve', allocate: 'transfer_allocate', dispatch: 'transfer_dispatch', receive: 'transfer_receive', close: 'transfer_close', cancel: 'transfer_approve' } as const;
  if (!can(user, perm[action]) && !(action === 'cancel' && t.requested_by === user.id)) return { ok: false, error: `Your role can't ${action} transfers.` };
  const site = action === 'receive' ? t.to_loc : t.from_loc;
  if (!sees(user, site)) return { ok: false, error: 'This transfer is outside your locations.' };
  // Permission first, then: a replayed request (same request id) changes nothing: not the stock, not the transfer.
  if (input.request_id && d.movements.some((m) => m.ref_id === t0.id && m.idem_key.startsWith(`transfer:${t0.id}:${action}:`) && m.idem_key.endsWith(`:${input.request_id}`)))
    return { ok: true, transfer: t0, movements: [], replay: true };
  if (!NEXT[action].includes(t.status)) return { ok: false, error: `A transfer that is ${t.status.replace('_', ' ')} can't be ${action === 'dispatch' ? 'dispatched' : action + 'd'}.` };
  const mv: Movement[] = [];
  const m = (type: Movement['type'], item: string, qty: number) => mv.push({ id: `MV-${t.id}-${action}-${item}-${at.replace(/\D/g, '')}`, type, item_id: item, qty_base: r3(qty), from_loc: t.from_loc, to_loc: t.to_loc, event_at: at, recorded_at: at, ref_type: 'transfer', ref_id: t.id, actor: user.id, approved_by: null, idem_key: `transfer:${t.id}:${action}:${item}:${input.request_id || seq(type, item)}` });
  // Without a client request id, the n-th movement of this kind for this transfer and item gets key n.
  const seq = (type: string, item: string) => d.movements.filter((x) => x.ref_id === t.id && x.type === type && x.item_id === item).length + mv.filter((x) => x.type === type && x.item_id === item).length;

  if (action === 'approve') { t.status = 'approved'; t.approved_by = user.id; }
  if (action === 'reject') { t.status = 'rejected'; t.approved_by = user.id; }
  if (action === 'cancel') t.status = 'cancelled'; // an allocation is released simply because the transfer is no longer allocated
  if (action === 'allocate') {
    // Never allocate more than is available (on hand − already reserved). Partial allocation is allowed.
    const pos = positions(d);
    for (const l of t.lines) {
      const want = input.allocations?.[l.item_id] ?? l.qty_requested;
      const avail = pos.find((p) => p.location === t.from_loc && p.item_id === l.item_id)?.available ?? 0;
      if (want < 0) return { ok: false, error: 'Quantities must not be negative.' };
      l.qty_allocated = r3(Math.min(want, Math.max(0, avail), l.qty_requested));
    }
    if (t.lines.every((l) => l.qty_allocated === 0)) return { ok: false, error: 'Nothing is available to allocate.' };
    t.status = 'allocated'; t.allocated_by = user.id;
  }
  if (action === 'dispatch') {
    for (const l of t.lines) { l.qty_dispatched = l.qty_allocated; if (l.qty_dispatched > 0) m('transfer_dispatch', l.item_id, l.qty_dispatched); }
    t.status = 'dispatched'; t.dispatched_by = user.id; t.dispatched_at = at;
  }
  if (action === 'receive') {
    if (user.id === t.dispatched_by) return { ok: false, error: 'The driver who dispatched a transfer cannot confirm its receipt.' };
    const given = new Map((input.lines || []).map((l) => [l.item_id, l]));
    for (const l of t.lines) {
      const g = given.get(l.item_id);
      if (!g) continue;
      const open = r3(l.qty_dispatched - l.qty_received - l.qty_damaged);
      const rec = Number(g.received) || 0, dam = Number(g.damaged) || 0;
      if (rec < 0 || dam < 0) return { ok: false, error: 'Quantities must not be negative.' };
      if (rec + dam > open + 1e-9) return { ok: false, error: `${l.item_id}: received plus damaged (${rec + dam}) is more than what is still in transit (${open}).` };
      if (rec) m('transfer_receipt', l.item_id, rec);
      if (dam) m('transfer_loss', l.item_id, dam);
      l.qty_received = r3(l.qty_received + rec); l.qty_damaged = r3(l.qty_damaged + dam);
      if (g.note) l.note = String(g.note).slice(0, 200);
    }
    if (!mv.length) return { ok: false, error: 'Enter at least one received or damaged quantity.' };
    const short = t.lines.some((l) => r3(l.qty_dispatched - l.qty_received - l.qty_damaged) > 0);
    t.status = short ? 'partially_received' : 'received'; t.received_by = user.id; t.received_at = at;
  }
  if (action === 'close') {
    // What never arrived leaves transit as a loss to investigate; it is not silently added back anywhere.
    for (const l of t.lines) { const open = r3(l.qty_dispatched - l.qty_received - l.qty_damaged); if (open > 0) m('transfer_loss', l.item_id, open); }
    t.status = 'closed_short';
  }
  // Idempotency: a movement whose key already exists is not posted again.
  const keys = new Set(d.movements.map((x) => x.idem_key));
  return { ok: true, transfer: t, movements: mv.filter((x) => !keys.has(x.idem_key)) };
}

/** Transfers whose receipt is overdue (the SLA clock runs from dispatch). */
export function overdue(d: Pick<Data, 'transfers'>, now: string, slaHours: number) {
  return d.transfers.filter((t) => ['dispatched', 'partially_received'].includes(t.status) && t.dispatched_at && (Date.parse(now + 'Z') - Date.parse(t.dispatched_at + 'Z')) / 3_600_000 > slaHours);
}
/** Confirmation time for received transfers in the period: hours from dispatch to the receiver's confirmation. */
export function confirmationStats(d: Pick<Data, 'transfers'>, from: string, to: string) {
  const hrs = d.transfers.filter((t) => t.dispatched_at && t.received_at && t.dispatched_at.slice(0, 10) >= from && t.dispatched_at.slice(0, 10) <= to)
    .map((t) => (Date.parse(t.received_at! + 'Z') - Date.parse(t.dispatched_at! + 'Z')) / 3_600_000).sort((a, b) => a - b);
  if (!hrs.length) return { n: 0, median_h: null, p90_h: null, within_24h_pct: null };
  return { n: hrs.length, median_h: Math.round(hrs[Math.floor(hrs.length / 2)] * 10) / 10, p90_h: Math.round(hrs[Math.floor(hrs.length * 0.9)] * 10) / 10, within_24h_pct: Math.round((hrs.filter((h) => h <= 24).length / hrs.length) * 100) };
}
