// Stock ledger and transfer states: on hand, reserved, available and in transit must reconcile through every step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendOnce, position, positions, reversible } from '../src/ledger.ts';
import { act, confirmationStats, overdue } from '../src/transfers.ts';
import type { Transfer } from '../src/types.ts';
import { data, user } from './helpers.ts';

test('The seeded ledger never goes negative, and branch books match the closing counts', () => {
  const d = data();
  assert.deepEqual(positions(d, `${d.period_to}T23:59:59`).filter((p) => p.on_hand < -0.001), []);
  const close = d.counts.find((k) => k.location_id === 'B1' && k.kind === 'closing')!;
  for (const [item, q] of Object.entries(close.lines).slice(0, 10)) {
    const p = positions(d, `${d.period_to}T23:59:59`).find((x) => x.location === 'B1' && x.item_id === item)?.on_hand ?? 0;
    assert.ok(Math.abs(p - q) < 0.02, `${item}: book ${p} vs count ${q}`);
  }
});

test('Full flow: request → approve → allocate (reserves) → dispatch (in transit) → partial receipt → close short', () => {
  const d = data(), at = `${d.today}T10:00:00`;
  const t: Transfer = { id: 'TR-T1', code: 'K9001', from_loc: 'WH', to_loc: 'B1', status: 'submitted', requested_by: 'U-BM1', created_at: at, urgent: false,
    lines: [{ item_id: 'I-FLOUR', qty_requested: 20, qty_allocated: 0, qty_dispatched: 0, qty_received: 0, qty_damaged: 0 }] };
  d.transfers.push(t);
  const wh0 = position(d, 'WH', 'I-FLOUR'), b0 = position(d, 'B1', 'I-FLOUR');
  const step = (action: any, who: string, input: any = {}) => { const r = act(d, d.transfers.find((x) => x.id === t.id)!, action, user(d, who), at, input); assert.ok(r.ok, (r as any).error); const i = d.transfers.findIndex((x) => x.id === t.id); d.transfers[i] = r.transfer; d.movements.push(...r.movements); return r; };

  assert.equal(act(d, t, 'dispatch', user(d, 'U-DRV'), at).ok, false); // can't skip states
  assert.equal(act(d, t, 'approve', user(d, 'U-BM1'), at).ok, false); // a branch manager can't approve
  step('approve', 'U-WH');
  step('allocate', 'U-WH');
  const wh1 = position(d, 'WH', 'I-FLOUR');
  assert.equal(wh1.on_hand, wh0.on_hand); assert.equal(wh1.reserved, 20); assert.equal(wh1.available, wh0.available - 20);
  step('dispatch', 'U-DRV');
  const wh2 = position(d, 'WH', 'I-FLOUR'), b2 = position(d, 'B1', 'I-FLOUR');
  assert.equal(wh2.on_hand, wh0.on_hand - 20); assert.equal(wh2.reserved, 0); assert.equal(b2.in_transit, b0.in_transit + 20);
  assert.equal(act(d, d.transfers.find((x) => x.id === t.id)!, 'receive', user(d, 'U-DRV'), at, { lines: [{ item_id: 'I-FLOUR', received: 20 }] }).ok, false); // the driver can't confirm
  assert.equal(act(d, d.transfers.find((x) => x.id === t.id)!, 'receive', user(d, 'U-RCV1'), at, { lines: [{ item_id: 'I-FLOUR', received: 25 }] }).ok, false); // more than dispatched
  step('receive', 'U-RCV1', { lines: [{ item_id: 'I-FLOUR', received: 15, damaged: 2 }] });
  assert.equal(d.transfers.find((x) => x.id === t.id)!.status, 'partially_received');
  const b3 = position(d, 'B1', 'I-FLOUR');
  assert.equal(b3.on_hand, b0.on_hand + 15); assert.equal(b3.in_transit, b0.in_transit + 3);
  step('close', 'U-WH');
  const b4 = position(d, 'B1', 'I-FLOUR');
  assert.equal(d.transfers.find((x) => x.id === t.id)!.status, 'closed_short');
  assert.equal(b4.in_transit, b0.in_transit); assert.equal(b4.on_hand, b0.on_hand + 15);
  // Conservation: what left the warehouse = received + damaged + written off.
  const out = d.movements.filter((m) => m.ref_id === t.id);
  const sum = (ty: string) => out.filter((m) => m.type === ty).reduce((s, m) => s + m.qty_base, 0);
  assert.equal(sum('transfer_dispatch'), sum('transfer_receipt') + sum('transfer_loss'));
});

test('Allocation never exceeds available stock (partial allocation instead)', () => {
  const d = data(), at = `${d.today}T10:00:00`;
  const avail = position(d, 'WH', 'I-COFFEE').available;
  const t: Transfer = { id: 'TR-T2', code: 'K9002', from_loc: 'WH', to_loc: 'B2', status: 'approved', created_at: at, urgent: false, lines: [{ item_id: 'I-COFFEE', qty_requested: avail + 50, qty_allocated: 0, qty_dispatched: 0, qty_received: 0, qty_damaged: 0 }] };
  const r = act(d, t, 'allocate', user(d, 'U-WH'), at);
  assert.ok(r.ok); assert.equal((r as any).transfer.lines[0].qty_allocated, avail);
});

test('Location scope: a receiver at Branch A cannot receive a transfer for Branch B', () => {
  const d = data(), t = d.transfers.find((x) => x.status === 'partially_received' && x.to_loc === 'B2')!;
  const r = act(d, t, 'receive', user(d, 'U-RCV1'), `${d.today}T10:00:00`, { lines: [{ item_id: t.lines[0].item_id, received: 0.5 }] });
  assert.equal(r.ok, false);
});

test('Idempotency: the same request id never posts twice; appendOnce refuses a duplicate key', () => {
  const d = data(), t = d.transfers.find((x) => x.status === 'dispatched')!;
  const line = { item_id: t.lines[0].item_id, received: 1 };
  const a = act(d, t, 'receive', user(d, 'U-RCV1'), `${d.today}T10:00:00`, { lines: [line], request_id: 'req-1' });
  assert.ok(a.ok); d.movements.push(...(a as any).movements);
  const b = act(d, t, 'receive', user(d, 'U-RCV1'), `${d.today}T10:01:00`, { lines: [line], request_id: 'req-1' });
  assert.ok(b.ok); assert.equal((b as any).movements.length, 0); assert.equal((b as any).replay, true);
  assert.deepEqual((b as any).transfer.lines, t.lines, 'a replay leaves the transfer unchanged');
  const m = d.movements[0];
  assert.equal(appendOnce(d.movements, { ...m, id: 'other' }).added, false);
});

test('Reversals: inverse effect, once only, never of a reversal', () => {
  const d = data(), m = d.movements.find((x) => x.type === 'waste')!;
  const before = position(d, m.from_loc!, m.item_id).on_hand;
  d.movements.push({ ...m, id: 'REV1', type: 'reversal', reverses: m.id, idem_key: 'rev:1' });
  assert.ok(Math.abs(position(d, m.from_loc!, m.item_id).on_hand - (before + m.qty_base)) < 0.001);
  assert.equal(reversible(d, m.id).ok, false); assert.equal(reversible(d, 'REV1').ok, false);
});

test('Receipt SLA: the old partial transfer is overdue; confirmation times are measured', () => {
  const d = data();
  assert.ok(overdue(d, `${d.today}T12:00:00`, 24).some((t) => t.status === 'partially_received'));
  const s = confirmationStats(d, d.period_from, d.period_to);
  assert.ok(s.n > 20 && s.within_24h_pct! < 80 && s.within_24h_pct! > 20); // the brief: confirmations usually take days
});

test('A replayed request still needs the permission: a driver replaying a receipt is refused', () => {
  const d = data(), t = d.transfers.find((x) => x.status === 'dispatched')!;
  const a = act(d, t, 'receive', user(d, 'U-RCV1'), `${d.today}T10:00:00`, { lines: [{ item_id: t.lines[0].item_id, received: 1 }], request_id: 'r-1' });
  assert.ok(a.ok); d.movements.push(...(a as any).movements);
  assert.equal(act(d, t, 'receive', user(d, 'U-DRV'), `${d.today}T10:01:00`, { lines: [], request_id: 'r-1' }).ok, false);
  assert.equal(act(d, t, 'receive', user(d, 'U-BM2'), `${d.today}T10:01:00`, { lines: [], request_id: 'r-1' }).ok, false);
});
