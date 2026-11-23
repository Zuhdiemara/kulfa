// Month-end close rules on the fictional dataset: readiness, the snapshot, the lock and finality.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClose, closeReadiness, finality, isLocked, suggestedPeriod } from '../src/close.ts';
import { costRun } from '../src/cost.ts';
import { positions } from '../src/ledger.ts';
import { validatePos } from '../src/integrations.ts';
import { addDays } from '../src/dates.ts';
import { data } from './helpers.ts';

test('Readiness: period rules block; open work blocks; missing counts and POS days only warn', () => {
  const d = data();
  const sug = suggestedPeriod(d);
  assert.equal(sug.from, d.period_from);
  assert.ok(closeReadiness(d, sug.from, d.today).checks.some((c) => c.code === 'period_open_day'));
  assert.ok(closeReadiness(d, '2026-11-10', '2026-11-01').checks.some((c) => c.code === 'period_invalid'));
  const r = closeReadiness(d, sug.from, sug.to, { pendingCounts: [{ id: 'CNT-1', location_id: 'B1', count_date: sug.to }] });
  assert.ok(r.checks.some((c) => c.code === 'counts_pending' && c.severity === 'block'));
  for (const c of r.checks) assert.ok(c.en && c.ar, c.code);
  const inReview = d.invoices.filter((i) => i.status === 'review' && (i.invoice_date || '') <= sug.to);
  assert.equal(r.checks.some((c) => c.code === 'invoices_in_review'), inReview.length > 0);
  // After a close, the next close must start the day after it.
  const locked = { ...d, locked_through: sug.to };
  assert.ok(closeReadiness(locked, sug.from, addDays(sug.to, 3)).checks.some((c) => c.code === 'period_gap'));
  assert.equal(suggestedPeriod({ ...locked, today: addDays(sug.to, 40) } as any).from, addDays(sug.to, 1));
});

test('The close stores the same numbers the engine shows and the positions at the period end', () => {
  const d = data(), { from, to } = suggestedPeriod(d);
  const { close, snapshots } = buildClose(d, 'PC-T', from, to, 'U-CC', `${d.today}T08:00:00`, null, []);
  assert.equal(close.status, 'closed');
  assert.equal(snapshots.length, d.locations.length);
  for (const s of snapshots) {
    const live = costRun(d, s.location_id, from, to);
    assert.equal(s.cost_run.totals.actual_value, live.totals.actual_value);
    assert.ok(s.cost_run.lines.every((l: any) => !('sources' in l)), 'stored without the per-line source lists');
    const pos = positions(d, `${to}T23:59:59`).filter((p) => p.location === s.location_id);
    for (const p of s.positions) assert.equal(p.on_hand, pos.find((x) => x.item_id === p.item_id)!.on_hand);
  }
});

test('Lock and finality: dates up to the lock are final; POS lines for a closed date are refused with the reason', () => {
  const d = { ...data(), locked_through: '2026-11-10' };
  assert.equal(isLocked(d, '2026-11-10'), true); assert.equal(isLocked(d, '2026-11-11T09:00:00'), false); assert.equal(isLocked({ locked_through: null }, '2020-01-01'), false);
  assert.equal(finality(d as any, '2026-11-01', '2026-11-10').status, 'final');
  assert.equal(finality(d as any).status, 'provisional');
  const v = validatePos([{ external_id: 'X1', sale_date: '2026-11-09', location_id: 'B1', menu_item_id: d.menu[0].id, qty: 1, gross: 10, net: 10 }], { locations: new Set(['B1']), menu: new Set(d.menu.map((m) => m.id)), lockedThrough: d.locked_through });
  assert.match(v.errors[0].error, /closed period/);
});
