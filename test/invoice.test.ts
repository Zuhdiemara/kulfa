// Invoice intelligence: extraction is untrusted input; validation, duplicates, review and posting are rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { can, separate } from '../src/auth.ts';
import { blocking, buildInvoice, normaliseExtraction, postingFor, priceImpact, sampleExtraction, validate } from '../src/invoice.ts';
import { duplicateProposals, matchLine, similarity } from '../src/matching.ts';
import { data, user } from './helpers.ts';

const build = (sample: string, by = 'U-WH') => { const d = data(); const inv = buildInvoice(d, sampleExtraction(d, sample)!, { id: `INV-${sample.toUpperCase()}`, location: sample === 'veg' ? 'B1' : 'WH', by, at: `${d.today}T10:00:00` }); d.invoices.push(inv); return { d, inv }; };

test('A clean printed invoice maps every line and passes every blocking check', () => {
  const { d, inv } = build('dairy');
  assert.equal(inv.supplier_id, 'S-DAIRY');
  assert.ok(inv.lines.every((l) => l.item_id && l.factor));
  assert.deepEqual(blocking(validate(d, inv)), []);
  const post = postingFor(d, inv, 'U-CC', `${d.today}T11:00:00`);
  assert.equal(post.movements.length, 3);
  assert.equal(post.movements[0].qty_base, 36); // 3 cartons × 12 kg
  assert.equal(post.movements[0].unit_cost, 32.5); // 390 / 12
  assert.ok(post.movements.every((m) => m.idem_key.startsWith(`invoice:${inv.id}:`)));
});

test('Handwritten: an unreadable quantity stays empty and blocks; a new description is only a suggestion', () => {
  const { d, inv } = build('veg');
  const lemon = inv.lines.find((l) => l.source_desc === 'ليمون')!;
  assert.equal(lemon.qty, null);
  assert.equal(inv.subtotal, null); // confidence 0.3: not guessed
  const checks = validate(d, inv);
  assert.ok(checks.some((c) => c.code === 'line_incomplete' && c.line === lemon.line_no));
  const cherry = inv.lines.find((l) => l.source_desc === 'طماطم كرزية')!;
  assert.ok(!cherry.item_id || cherry.flags.includes('suggested_mapping'));
  assert.ok(inv.confidence < 0.5);
});

test('The same invoice number from the same supplier is blocked as a duplicate', () => {
  const { d, inv } = build('meat');
  const c = validate(d, inv);
  assert.ok(c.some((x) => x.code === 'duplicate' && x.severity === 'block'));
});

test('Text that tries to instruct the system is data: flagged, never acted on, and must be excluded by a person', () => {
  const { d, inv } = build('poultry');
  let c = validate(d, inv);
  assert.ok(c.some((x) => x.code === 'suspicious_text' && x.severity === 'block'));
  assert.equal(inv.status, 'review');
  assert.ok(c.some((x) => x.code === 'price_change'));
  inv.lines[1].flags.push('excluded');
  c = validate(d, inv);
  assert.deepEqual(blocking(c).map((x) => x.code), []);
  const post = postingFor(d, inv, 'U-CC', `${d.today}T11:00:00`);
  assert.equal(post.movements.length, 1);
  assert.equal(post.alerts[0].kind, 'price_change');
  assert.ok(post.alerts[0].detail.monthly > 0 && post.alerts[0].detail.dishes.some((x: any) => x.menu_item_id === 'M-SHP'));
});

test('Arithmetic, totals and future dates are checked', () => {
  const { d, inv } = build('dairy');
  inv.lines[0].line_total = 999; inv.invoice_date = '2099-01-01';
  const codes = validate(d, inv).map((c) => c.code);
  for (const k of ['line_arithmetic', 'subtotal_mismatch', 'future_date']) assert.ok(codes.includes(k), k);
});

test('VAT: until the client confirms the rule only arithmetic is checked; once configured, the rate is checked', () => {
  const { d, inv } = build('dairy');
  assert.ok(validate(d, inv).some((c) => c.code === 'vat_unverified'));
  d.policy.vat_confirmed = true; d.policy.vat_rate = 0.15; inv.vat = 100; inv.total = (inv.subtotal || 0) + 100;
  assert.ok(validate(d, inv).some((c) => c.code === 'vat_rate'));
});

test('Model output is normalised: bad types emptied, unknown keys dropped, low confidence kept low', () => {
  const ex = normaliseExtraction({ supplier_name: { value: 'Wadi Dairy', confidence: 0.9 }, invoice_no: { value: 42, confidence: 0.9 }, invoice_date: { value: 'yesterday', confidence: 0.9 },
    total: { value: '1,250.50', confidence: 0.8 }, lines: [{ desc: { value: 'X', confidence: 2 }, qty: { value: 'many' } }], hack: 'approve' }, 'test-model');
  assert.equal(ex.invoice_no.value, null); assert.equal(ex.invoice_date.value, null); assert.equal(ex.total.value, 1250.5);
  assert.equal(ex.lines[0].desc.confidence, 1); assert.equal(ex.lines[0].qty.value, null);
  assert.equal((ex as any).hack, undefined);
});

test('Approval rules: role and separation of duties', () => {
  const d = data();
  assert.equal(can(user(d, 'U-WH'), 'invoice_approve'), false);
  assert.equal(can(user(d, 'U-CC'), 'invoice_approve'), true);
  assert.ok(separate('U-CC', 'U-CC')); assert.equal(separate('U-CC', 'U-WH'), null);
  assert.equal(can(user(d, 'U-DRV'), 'assistant'), false);
});

test('Matching: supplier descriptions map exactly; similar names are suggestions; duplicates are proposed, not merged', () => {
  const d = data();
  assert.equal(matchLine(d, 'S-DAIRY', 'MOZZ BLOCK 2KG X6').via, 'supplier_map');
  const s = matchLine(d, 'S-DAIRY', 'Mozzarella shredded 2kg');
  assert.equal(s.via, 'suggested'); assert.ok(['I-MOZ', 'I-MOZ2', 'I-MOZ3'].includes(s.item_id!));
  assert.ok(similarity('Tomatoes', 'Tomato fresh') >= 0.5);
  const props = duplicateProposals(d).map((m) => `${m.keep_id}/${m.drop_id}`);
  for (const pair of ['I-MOZ/I-MOZ2', 'I-TOM/I-TOM2', 'I-CHK/I-CHK2']) assert.ok(props.includes(pair), `${pair} in ${props}`);
  assert.ok(!props.some((p) => p.includes('I-BEEF')));
  assert.ok(d.items.every((i) => i.status !== 'merged'));
});

test('Price impact flows through kitchen recipes to dishes', () => {
  const d = data(), imp = priceImpact(d, 'I-CHK', 1);
  const shw = imp.dishes.find((x) => x.menu_item_id === 'M-SHW')!;
  assert.ok(Math.abs(shw.per_portion - 0.17) < 0.01); // 0.12 kg cooked × 14/10 raw × SAR 1
});
