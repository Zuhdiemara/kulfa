// The stock ledger. Movements are append-only events; positions are always derived from them, never stored.
// Four quantities per location and item: on hand, reserved (allocated to a transfer not yet dispatched),
// available (on hand − reserved) and in transit (dispatched towards this location, not yet received or written off).
import type { Data, Movement } from './types.ts';

type Bucket = 'on_hand' | 'in_transit';
/** How one movement changes the positions: [bucket, location, signed quantity]. */
export function effects(m: Movement, all?: Map<string, Movement>): [Bucket, string, number][] {
  const q = m.qty_base;
  switch (m.type) {
    case 'purchase_receipt': case 'production_output': case 'opening_balance': return [['on_hand', m.to_loc!, q]];
    case 'opening_in_transit': return [['in_transit', m.to_loc!, q]];
    case 'transfer_dispatch': return [['on_hand', m.from_loc!, -q], ['in_transit', m.to_loc!, q]];
    case 'transfer_receipt': return [['in_transit', m.to_loc!, -q], ['on_hand', m.to_loc!, q]];
    case 'transfer_loss': return [['in_transit', m.to_loc!, -q]];
    case 'production_consumption': case 'waste': case 'return_to_supplier': return [['on_hand', m.from_loc!, -q]];
    case 'count_adjustment': return [['on_hand', m.from_loc!, q]]; // signed: + found, − missing
    case 'reversal': {
      const orig = all?.get(m.reverses || '');
      return orig ? effects(orig, all).map(([b, l, x]) => [b, l, -x] as [Bucket, string, number]) : [];
    }
  }
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
export interface Position { location: string; item_id: string; on_hand: number; reserved: number; available: number; in_transit: number }

/** Positions after every movement up to `until` (inclusive). Reserved comes from allocated transfers. */
export function positions(d: Pick<Data, 'movements' | 'transfers'>, until?: string): Position[] {
  const byId = new Map(d.movements.map((m) => [m.id, m]));
  const key = (l: string, i: string) => `${l}|${i}`;
  const pos = new Map<string, Position>();
  const get = (l: string, i: string) => { const k = key(l, i); if (!pos.has(k)) pos.set(k, { location: l, item_id: i, on_hand: 0, reserved: 0, available: 0, in_transit: 0 }); return pos.get(k)!; };
  for (const m of d.movements) {
    if (until && m.event_at > until) continue;
    for (const [b, l, q] of effects(m, byId)) get(l, m.item_id)[b] += q;
  }
  for (const t of d.transfers) if (t.status === 'allocated') for (const l of t.lines) get(t.from_loc, l.item_id).reserved += l.qty_allocated;
  for (const p of pos.values()) { p.on_hand = r3(p.on_hand); p.in_transit = r3(p.in_transit); p.reserved = r3(p.reserved); p.available = r3(p.on_hand - p.reserved); }
  return [...pos.values()];
}
export const position = (d: Pick<Data, 'movements' | 'transfers'>, loc: string, item: string) =>
  positions(d).find((p) => p.location === loc && p.item_id === item) || { location: loc, item_id: item, on_hand: 0, reserved: 0, available: 0, in_transit: 0 };

/** Movements a reversal is allowed to target: posted, not itself a reversal, and not already reversed. */
export function reversible(d: Pick<Data, 'movements'>, id: string): { ok: true; m: Movement } | { ok: false; reason: string } {
  const m = d.movements.find((x) => x.id === id);
  if (!m) return { ok: false, reason: 'No such movement' };
  if (m.type === 'reversal') return { ok: false, reason: 'A reversal cannot be reversed; post a new movement instead' };
  if (d.movements.some((x) => x.type === 'reversal' && x.reverses === id)) return { ok: false, reason: 'Already reversed' };
  return { ok: true, m };
}

/** Duplicate-posting guard: a movement with the same idempotency key is the same movement. */
export function appendOnce(list: Movement[], m: Movement): { added: boolean; movement: Movement } {
  const dup = list.find((x) => x.idem_key === m.idem_key);
  if (dup) return { added: false, movement: dup };
  list.push(m);
  return { added: true, movement: m };
}
