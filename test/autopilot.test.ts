// Autopilot: each stage prepares the right tasks for the right roles, ids are stable, switches work, nothing is posted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, runStage, STAGES, visibleTo } from '../src/ai/autopilot.ts';
import { data, user } from './helpers.ts';

const all = (d = data()) => STAGES.flatMap((s) => runStage(d, s));

test('Every stage runs; together they cover deliveries, counts, kitchen, expiry, purchasing, suppliers, variance and profit', () => {
  const kinds = new Set(all().map((t) => t.kind));
  for (const k of ['dispatch', 'confirm_receipt', 'overdue_receipt', 'missing_inputs', 'count_today', 'production_plan', 'use_before_expiry', 'approve_purchases', 'supplier_price', 'merge_duplicates', 'recipe_missing', 'investigate_variance', 'profit_digest']) assert.ok(kinds.has(k as any), k);
  assert.ok(KINDS.every((k) => STAGES.includes(k.stage as any)));
});

test('Stable ids: running twice prepares the same tasks; nothing is posted', () => {
  const d = data(), before = d.movements.length + d.transfers.length + d.invoices.length;
  const a = all(d).map((t) => t.id).sort(), b = all(d).map((t) => t.id).sort();
  assert.deepEqual(a, b);
  assert.equal(new Set(a).size, a.length, 'no duplicate ids');
  assert.equal(d.movements.length + d.transfers.length + d.invoices.length, before);
});

test('Each role sees its own tasks, at its own locations', () => {
  const d = data(), tasks = all(d);
  const see = (u: string) => tasks.filter((t) => visibleTo(t, user(d, u))).map((t) => t.kind);
  assert.ok(see('U-DRV').includes('dispatch') && see('U-DRV').every((k) => ['dispatch'].includes(k)));
  assert.ok(see('U-RCV1').includes('confirm_receipt'));
  assert.ok(see('U-PROC').includes('approve_purchases') && see('U-PROC').includes('supplier_price'));
  assert.ok(see('U-CK').includes('production_plan') && see('U-CK').includes('count_today'));
  assert.ok(see('U-CEO').includes('profit_digest') && !see('U-CEO').includes('dispatch'));
  const bm2 = tasks.filter((t) => visibleTo(t, user(d, 'U-BM2')));
  assert.ok(bm2.every((t) => !t.location || t.location === 'B2'), 'Branch B manager sees only Branch B');
  assert.ok(bm2.some((t) => t.kind === 'use_before_expiry' && t.location === 'B2'));
});

test('Switches: a kind switched off is not prepared; others are', () => {
  const d = data(); d.policy.autopilot = { count_today: false, profit_digest: false };
  const kinds = new Set(all(d).map((t) => t.kind));
  assert.ok(!kinds.has('count_today') && !kinds.has('profit_digest') && kinds.has('approve_purchases'));
});

test('Tasks offer one-tap actions only where they are safe, and point to the screen to act on', () => {
  const t = all();
  assert.ok(t.filter((x) => x.quick === 'receive_all').every((x) => x.kind === 'confirm_receipt'));
  assert.ok(t.every((x) => x.link.startsWith('#') && x.title_en && x.title_ar));
});

test('Every task has an Arabic title and detail, written in Arabic and not left in English', () => {
  const tasks = all(), arabic = /[؀-ۿ]/;
  assert.ok(tasks.length > 5);
  for (const t of tasks) {
    assert.ok(t.detail_ar && arabic.test(t.detail_ar), `${t.kind} detail_ar: ${t.detail_ar}`);
    assert.ok(arabic.test(t.title_ar), `${t.kind} title_ar: ${t.title_ar}`);
    assert.ok(!/\b(item\(s\)|since|Missing|Special|Estimates|need|held|make)\b/.test(t.detail_ar), `${t.kind} detail_ar has English: ${t.detail_ar}`);
  }
});
