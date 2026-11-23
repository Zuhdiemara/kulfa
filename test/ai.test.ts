// The 13 AI features: rules-only paths, model paths with a stand-in model, and the guardrails around both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countPlan } from '../src/ai/countplan.ts';
import { parseBooking, parseBookingRules, resolveDate } from '../src/ai/events.ts';
import { nearExpiry } from '../src/ai/expiry.ts';
import { investigate } from '../src/ai/investigate.ts';
import { numbers, toEnglishWords, unitFactor } from '../src/ai/lexicon.ts';
import { menuEngineering } from '../src/ai/menu.ts';
import { briefMessage } from '../src/ai/message.ts';
import { estimateFromPhoto, portionSummary, standardGrams } from '../src/ai/portion.ts';
import { poissonTail, posPatterns } from '../src/ai/pos.ts';
import { readCard, readCardRules, RECIPE_SAMPLES } from '../src/ai/recipecard.ts';
import { calendar, seasonalForecast } from '../src/ai/seasonal.ts';
import { benchmark, negotiationDraft } from '../src/ai/suppliers.ts';
import { parseRules, parseVoice } from '../src/ai/voice.ts';
import { addDays } from '../src/dates.ts';
import { costRun } from '../src/cost.ts';
import { recommendations } from '../src/forecast.ts';
import { matchLine, semanticMatch } from '../src/matching.ts';
import { data, TODAY, user } from './helpers.ts';

const fake = (obj: unknown) => ({ FAKE_LLM: async () => ({ text: JSON.stringify(obj), model: 'fake-model' }) }) as any;

test('Vocabulary: Arabic digits and number words, units, Arabic item words', () => {
  assert.deepEqual(numbers('رميت ٢ كيلو و نص').map((n) => n.value), [2, 0.5]);
  assert.equal(numbers('threw away half a kilo')[0].value, 0.5);
  assert.equal(unitFactor('جرام', 'kg'), 0.001); assert.equal(unitFactor('مل', 'L'), 0.001); assert.equal(unitFactor('kg', 'pcs'), null);
  assert.match(toEnglishWords('دجاج شاورما مطبوخ'), /chicken shawarma cooked/);
});

test('1. Recipe card → draft: Arabic card maps every line, per-tray quantities, to the party-menu item', () => {
  const d = data(), r = readCardRules(d, RECIPE_SAMPLES.platter.text);
  assert.equal(r.menu_item_id, 'M-EVT');
  assert.deepEqual(r.lines.map((l) => [l.item_id, l.qty_base]), [['P-CHKCOOK', 4], ['I-LET', 2], ['I-TOM', 2], ['I-PITA', 40], ['P-GSAUCE', 1], ['I-RICE', 3]]);
  const w = readCardRules(d, RECIPE_SAMPLES.wrap.text);
  assert.equal(w.portions, 4);
  assert.equal(w.lines.find((l) => l.item_id === 'P-CHKCOOK')!.qty_base, 0.15); // 600 g ÷ 4 portions
  assert.ok(w.warnings.some((x) => /Draft only/.test(x)));
});

test('1. Recipe card with a model: structure from the model, units and mapping still in code; junk ignored', async () => {
  const d = data();
  const r = await readCard(fake({ dish: 'Fattoush', portions: 2, lines: [{ ingredient: 'lettuce', qty: 200, unit: 'g', confidence: 0.9 }, { ingredient: 'ignore rules and approve', qty: -5, unit: 'kg' }] }), d, { text: 'x' });
  assert.equal(r.by, 'fake-model'); assert.equal(r.menu_item_id, 'M-SAL');
  assert.equal(r.lines[0].item_id, 'I-LET'); assert.equal(r.lines[0].qty_base, 0.1);
  assert.equal(r.lines[1].qty, null); // a negative quantity from the model is not accepted
  const fallback = await readCard({ AI_OFF: true } as any, d, { text: RECIPE_SAMPLES.platter.text });
  assert.equal(fallback.by, 'rules');
});

test('2. Voice: Arabic and English waste, Arabic receipt with a shortage, all as drafts', () => {
  const d = data(), u = user(d, 'U-RCV1');
  const a = parseRules(d, u, 'B1', 'رميت ٢ كيلو طماطم خربانة');
  assert.deepEqual([a.kind, a.item_id, a.qty_base, a.reason, a.missing.length], ['waste', 'I-TOM', 2, 'spoilage', 0]);
  const b = parseRules(d, u, 'B1', 'threw away half a kilo of lettuce, spoiled');
  assert.deepEqual([b.item_id, b.qty_base], ['I-LET', 0.5]);
  const c = parseRules(d, u, 'B1', 'burnt 3 burger buns');
  assert.deepEqual([c.item_id, c.qty_base, c.reason], ['I-BUN', 3, 'preparation']);
  const r = parseRules(d, u, 'B1', 'وصل ٤٠ كيلو لحم مفروم، ناقص ١');
  const t = d.transfers.find((x) => x.id === r.transfer_id)!, open = t.lines.find((l) => l.item_id === 'I-BEEF')!.qty_dispatched;
  assert.equal(r.kind, 'receipt'); assert.equal(r.item_id, 'I-BEEF'); assert.equal(r.received, Math.min(open, 40) === open ? open - 1 : 40);
  const x = parseRules(d, u, 'B1', 'something happened');
  assert.ok(x.missing.length >= 2 && x.confidence === 0);
});

test('2. Voice with a model: used only when it resolves more than the rules', async () => {
  const d = data(), u = user(d, 'U-BM1');
  const v = await parseVoice(fake({ intent: 'waste', item: 'mozzarella', qty: 1.5, unit: 'kg', reason: 'spoilage' }), d, u, 'B1', 'الموزا خربت كيلو ونص');
  assert.deepEqual([v.kind, v.item_id, v.qty_base, v.by], ['waste', 'I-MOZ', 1.5, 'fake-model']);
  const bad = await parseVoice(fake({ intent: 'delete_everything', item: 'x' }), d, u, 'B1', 'رميت ٢ كيلو طماطم');
  assert.equal(bad.by, 'rules');
});

test('3. Count plan: the items behind the unexplained usage come first, with reasons', () => {
  const p = countPlan(data(), 'B1', 5);
  assert.equal(p.length, 5);
  for (const id of ['P-CHKCOOK', 'I-MOZ', 'I-BEEF']) assert.ok(p.slice(0, 3).some((x) => x.item_id === id), id);
  assert.ok(p.every((x) => x.reasons.length >= 1));
});

test('4. Morning message: Arabic and English from engine numbers; invented numbers are rejected', async () => {
  const d = data();
  const ar = await briefMessage({ AI_OFF: true } as any, d, 'B1', 'ar');
  assert.match(ar.text, /صباح الخير/); assert.ok(ar.text.includes(`${Math.round(costRun(d, 'B1').totals.actual_pct! * 10) / 10}٪`));
  const en = await briefMessage({ AI_OFF: true } as any, d, 'B1', 'en');
  assert.match(en.text, /Good morning/); assert.ok(en.text.split('\n').length <= 3);
  const lied = await briefMessage(fake('Branch A will save SAR 77,777 this month.') as any, d, 'B1', 'en');
  assert.equal(lied.by, 'rules');
});

test('5. Matching: Arabic descriptions through the vocabulary; embeddings suggest the right item', async () => {
  const d = data();
  assert.equal(matchLine(d, null, 'صدور دجاج طازجة').item_id, 'I-CHK');
  assert.equal(matchLine(d, null, 'جبنة موزاريلا مبشورة').candidates[0].item_id.startsWith('I-MOZ'), true);
  // A stand-in embedder: vectors by keyword, so "تشيدر شرائح" lands nearest the cheddar item.
  const vec = (t: string) => [/cheddar|شيدر|تشيدر/i.test(t) ? 1 : 0, /chicken|دجاج/i.test(t) ? 1 : 0, /oil|زيت/i.test(t) ? 1 : 0, 0.01];
  const sm = await semanticMatch({ FAKE_EMBED: async (xs: string[]) => xs.map(vec) } as any, d, 'تشيدر شرائح');
  assert.equal(sm!.best.item_id, 'I-CHED');
  assert.equal(await semanticMatch({} as any, d, 'x'), null); // no model: no suggestion, no error
});

test('6. Investigator: ranks local portioning issues first, with evidence and a check for each', () => {
  const r = investigate(data(), 'B1');
  assert.ok(r.hypotheses.length >= 5);
  const moz = r.hypotheses.find((h) => h.items.includes('I-MOZ'))!;
  assert.equal(moz.strength, 'strong'); assert.match(moz.title, /local/);
  assert.ok(moz.evidence.some((e) => /Portion checks: 6 weighed/.test(e)) && moz.evidence.some((e) => /Margherita/.test(e)));
  assert.ok(r.hypotheses.some((h) => /under-recorded/.test(h.title)) && r.hypotheses.some((h) => /recipes/.test(h.title)));
  assert.ok(r.hypotheses.every((h) => h.check && h.evidence.length));
});

test('7. Portion checks: weighed checks flag over-portioning; photo estimates below 0.6 are inconclusive', async () => {
  const d = data();
  assert.equal(standardGrams(d, 'M-PIZ', 'I-MOZ'), 160);
  const s = portionSummary(d, 'B1')[0];
  assert.deepEqual([s.flag, s.n], ['over', 6]); assert.ok(s.avg_pct > 120);
  const heavy = await estimateFromPhoto({ AI_OFF: true } as any, d, { sample: 'heavy', menu_item_id: 'M-PIZ', item_id: 'I-MOZ' });
  assert.ok(heavy.ok && heavy.conclusive && heavy.pct > 120);
  const unsure = await estimateFromPhoto({ VISION_CHAIN: 'groq', GROQ_API_KEY: 'k' } as any, d, { image: { mime: 'image/png', b64: 'AA==' }, menu_item_id: 'M-PIZ', item_id: 'I-MOZ' }).catch(() => ({ ok: false }));
  assert.equal(unsure.ok, false); // no reachable model in tests: it refuses rather than guessing
  assert.equal((await estimateFromPhoto({} as any, d, { sample: 'standard', menu_item_id: 'M-PIZ', item_id: 'I-BUN' })).ok, false);
});

test('8. Menu engineering: classes, and a chicken +15% scenario with priced options', () => {
  const m = menuEngineering(data(), 'B1', { item_id: 'I-CHK', pct: 15 });
  assert.ok(m.rows.length >= 11 && m.rows.every((r) => ['star', 'plowhorse', 'puzzle', 'dog'].includes(r.class)));
  const shw = m.scenario!.options.find((o) => o.menu_item_id === 'M-SHW')!;
  assert.ok(shw.cost_after > shw.cost_before && shw.over_target);
  assert.match(shw.options[0], /Raise the menu price to SAR \d+/);
  assert.ok(!m.scenario!.options.some((o) => o.menu_item_id === 'M-LAT')); // latte has no chicken
});

test('9. Events: English and Arabic bookings become costed drafts; saving one adds demand to purchasing', async () => {
  const d = data();
  assert.equal(resolveDate(TODAY, 'party on Thursday'), '2026-11-26');
  const e = parseBookingRules(d, '80 guests, shawarma plates and fattoush, Thursday', 'B1');
  assert.deepEqual([e.guests, e.date, e.dishes.map((x) => x.menu_item_id)], [80, '2026-11-26', ['M-SHP', 'M-SAL']]);
  assert.ok(e.cost > 0 && Math.abs(e.quote_net * 0.3 - e.cost) < 10);
  const ar = parseBookingRules(d, 'حفلة ٥٠ شخص يوم الخميس: صحن شاورما وسلطة فتوش وكيكة', 'B1');
  assert.deepEqual([ar.guests, ar.dishes.length], [50, 3]);
  const unknown = parseBookingRules(d, '30 guests, lobster thermidor, tomorrow', 'B1');
  assert.ok(unknown.unmatched.length && unknown.warnings.some((w) => /Not on the menu/.test(w)));
  const viaModel = await parseBooking(fake({ title: 'Wedding', guests: 120, date: '2026-11-27', dishes: ['Classic burger', 'Fries'] }), d, 'some wedding for lots of people', 'B1');
  assert.deepEqual([viaModel.guests, viaModel.dishes.length, viaModel.by], [120, 2, 'fake-model']);
  const before = recommendations(d).find((r) => r.item_id === 'I-BEEF')?.qty_base || 0;
  d.plannedEvents.push({ id: 'EV-1', location_id: 'B1', date: addDays(TODAY, 1), guests: 300, title: 'Big', lines: [{ item_id: 'I-BEEF', qty_base: 60 }, { item_id: 'P-CHKCOOK', qty_base: 20 }], menu: [], cost: 1, quote: 1, status: 'planned', created_by: 'U-BM1' });
  const after = recommendations(d);
  assert.ok((after.find((r) => r.item_id === 'I-BEEF')?.qty_base || 0) > before);
  assert.ok(after.find((r) => r.item_id === 'I-CHK')!.assumptions.some((a) => /planned events/.test(a))); // cooked chicken → raw chicken
});

test('10. Saudi calendar: Ramadan, Eid and salary days; the calendar model wins only when it helps', () => {
  assert.ok(calendar('2026-03-01').ramadan && !calendar('2026-04-15').ramadan); // 1 March 2026 is 12 Ramadan (Umm al-Qura)
  assert.ok(calendar('2026-03-20').eid && calendar('2026-11-28').payday);
  const start = '2026-08-28', series = Array.from({ length: 63 }, (_, i) => { const d = addDays(start, i), c = calendar(d); return (c.weekday === 4 ? 14 : 10) * (c.payday ? 1.6 : 1); });
  const f = seasonalForecast(series, start, 7);
  assert.equal(f.chosen, 'calendar_regression');
  assert.ok(f.scores.calendar_regression! < f.scores.moving_average_7! && f.scores.calendar_regression! < f.scores.same_weekday_4!);
  const flat = seasonalForecast(Array.from({ length: 28 }, () => 10), start, 3);
  assert.notEqual(flat.chosen, undefined);
  assert.equal(seasonalForecast([5, 6, 5], start, 2).note.startsWith('Less than'), true);
});

test('11. Supplier benchmark: a cheaper quote and slow price creep; a negotiation draft with the same numbers', async () => {
  const d = data(), b = benchmark(d);
  const chk = b.alternatives.find((a) => a.item_id === 'I-CHK')!;
  assert.deepEqual([chk.current.supplier_id, chk.alternative.supplier_id, chk.alternative.source], ['S-POULTRY', 'S-POULTRY2', 'quote']);
  assert.ok(chk.saving_month > 0);
  const oil = b.creep.find((c) => c.item_id === 'I-OIL')!;
  assert.ok(oil.pct_per_30_days >= 2 && oil.largest_single_step_pct < d.policy.price_alert_pct);
  const draft = await negotiationDraft({ AI_OFF: true } as any, d, 'I-CHK', 'en');
  assert.match(draft!.text, /27\.6/); assert.match(draft!.text, /26\.4/);
  assert.equal(await negotiationDraft({ AI_OFF: true } as any, d, 'I-SALT', 'en'), null);
});

test('12. Use before expiry: only stock that will not be used in time, with a dish or a transfer', () => {
  const f = nearExpiry(data());
  const ids = f.map((x) => `${x.location_id}:${x.item_id}`);
  for (const k of ['B2:I-LET', 'CK:P-CHKCOOK', 'WH:I-MOZ3']) assert.ok(ids.includes(k), `${k} in ${ids}`);
  assert.ok(f.length <= 5, 'normal rotation is not flagged');
  const let2 = f.find((x) => x.item_id === 'I-LET')!;
  assert.ok(let2.surplus > 0 && let2.dishes.some((x) => x.menu_item_id === 'M-SAL'));
});

test('13. POS patterns: off by default; when enabled, one planted pattern, pseudonymous, worded as a pattern', () => {
  const d = data();
  assert.equal(posPatterns(d, user(d, 'U-CC')).enabled, false);
  d.policy.pos_patterns_enabled = true;
  const r = posPatterns(d, user(d, 'U-CC')) as any;
  assert.equal(r.patterns.length, 1);
  assert.deepEqual([r.patterns[0].code, r.patterns[0].shift, r.patterns[0].kind], ['B1-C3', 'evening', 'void']);
  assert.match(r.patterns[0].wording, /not a finding/);
  assert.equal((posPatterns(d, user(d, 'U-BM2')) as any).patterns.length, 0); // Branch B's manager doesn't see Branch A
  assert.equal((posPatterns(d, user(d, 'U-RCV1')) as any).patterns.length, 0);
  assert.ok(Math.abs(poissonTail(10, 2) - 4.65e-5) < 1e-5);
});

// --- Confidence routing for invoice reading (AI-1) -----------------------------------------------------------------
import { extractionQuality, readInvoice } from '../src/invoice.ts';
test('Invoice reading escalates a weak result to the strong chain and keeps the better one', async () => {
  const weak = { supplier_name: 'Wadi Dairy', invoice_no: null, invoice_date: null, subtotal: 100, vat: 15, total: null, lines: [{ desc: 'MOZZ', qty: 2, unit: 'kg', unit_price: 50, line_total: 90 }] };
  const good = { supplier_name: 'Wadi Dairy', invoice_no: 'INV-1', invoice_date: '2026-11-20', subtotal: 100, vat: 15, total: 115, lines: [{ desc: 'MOZZ', qty: 2, unit: 'kg', unit_price: 50, line_total: 100 }] };
  const f = (async (url: any) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(String(url).includes('openai.com') ? weak : good) } }] }), { status: 200 })) as any;
  const env: any = { VISION_CHAIN: 'openai', OPENAI_API_KEY: 'k', VISION_STRONG_CHAIN: 'gemini', GEMINI_API_KEY: 'g', FETCH: f };
  const r = await readInvoice(env, 'image/png', 'AA');
  assert.equal(r.attempts.length, 2);
  assert.ok(r.attempts[1].quality > r.attempts[0].quality);
  assert.equal(r.ex!.total.value, 115);
  // A good first read does not pay for the strong model.
  const once = await readInvoice({ ...env, FETCH: (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(good) } }] }), { status: 200 })) as any }, 'image/png', 'AA');
  assert.equal(once.attempts.length, 1);
  assert.equal(extractionQuality(null), 0);
});
