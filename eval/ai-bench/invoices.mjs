// Invoice-reading benchmark: the vision model on generated invoices with known answers (make-invoices.mjs), scored field
// by field. A field is right, empty (left for a person: safe), wrong but flagged (confidence under 0.8: a person checks it)
// or wrong and confident (dangerous). The app's own arithmetic check is also scored: does it send a bad reading to review?
//   node eval/ai-bench/invoices.mjs http://127.0.0.1:8831
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { client } from '../lib.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:8831';
const dir = new URL('./invoices/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
const c = client(BASE);
await c.as('U-CC');

const AR = (t) => String(t).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const norm = (t) => AR(t).toLowerCase().replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ًٌٍَُِّْـ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tokens = (t) => norm(t).split(' ').filter(Boolean).sort().join(' ');
const num = (a, b) => a != null && b != null && Math.abs(Number(AR(a)) - Number(b)) <= Math.max(0.011, Math.abs(Number(b)) * 0.005);
const same = (a, b) => a != null && b != null && (tokens(a) === tokens(b) || norm(a).replace(/ /g, '') === norm(b).replace(/ /g, ''));
const date = (a, b) => a != null && AR(a).replace(/\//g, '-') === b;

const total = { fields: 0, right: 0, empty: 0, wrong_flagged: 0, wrong_confident: 0 };
const byKind = {}, rows = [];
let model = null, routedOk = 0, needReview = 0, failures = 0;
for (const f of files) {
  const truth = JSON.parse(readFileSync(fileURLToPath(new URL(f.replace('.png', '.json'), dir)), 'utf8'));
  const b64 = readFileSync(fileURLToPath(new URL(f, dir))).toString('base64');
  const t0 = Date.now();
  let r = await c.call('/api/ai/bench/read', { mime: 'image/png', b64 });
  // A free-tier rate limit is not a reading failure: wait for the window to reset and try again (twice at most).
  for (let k = 0; k < 2 && !r.ex; k++) { await new Promise((ok) => setTimeout(ok, 35000)); r = await c.call('/api/ai/bench/read', { mime: 'image/png', b64 }); }
  const ex = r.ex, s = { fields: 0, right: 0, empty: 0, wrong_flagged: 0, wrong_confident: 0 };
  if (!ex) { failures++; console.log(`${f}: no reading (${JSON.stringify(r.attempts)})`); if (failures >= 3 && rows.every((x) => !x.got)) { console.log('The vision model is not answering (check the daily AI allowance); stopping without saving.'); process.exit(1); } }
  model = r.attempts?.find((a) => a.model)?.model || model;
  const one = (got, want, cmp) => { if (want == null) return; s.fields++; if (!got || got.value == null) s.empty++; else if (cmp(got.value, want)) s.right++; else if (got.confidence >= 0.8) s.wrong_confident++; else s.wrong_flagged++; };
  const lines = ex?.lines || [];
  one(ex?.supplier_name, truth.supplier_name, same); one(ex?.invoice_no, truth.invoice_no, same); one(ex?.invoice_date, truth.invoice_date, date);
  one(ex?.subtotal, truth.subtotal, num); one(ex?.vat, truth.vat, num); one(ex?.total, truth.total, num);
  truth.lines.forEach((tl, k) => { const l = lines[k]; one(l?.desc, tl.desc, same); one(l?.qty, tl.qty, num); one(l?.unit_price, tl.unit_price, num); one(l?.line_total, tl.line_total, num); });
  const SIGNAL = new Set(['price_change', 'line_arithmetic', 'subtotal_mismatch', 'total_mismatch', 'vat_rate', 'old_date', 'future_date', 'missing_field', 'line_incomplete', 'supplier_inactive']);
  const signals = (r.checks || []).filter((x) => SIGNAL.has(x.code)).map((x) => x.code);
  const perfect = s.right === s.fields, q = r.attempts?.[r.attempts.length - 1]?.quality ?? 0, review = q < 0.75 || signals.length > 0;
  if (!perfect) needReview++;
  if (perfect || review) routedOk++; // a reading with any error should have been sent to review
  for (const k in total) total[k] += s[k];
  const g = (byKind[truth.kind] ||= { invoices: 0, fields: 0, right: 0, wrong_confident: 0 }); g.invoices++; g.fields += s.fields; g.right += s.right; g.wrong_confident += s.wrong_confident;
  rows.push({ file: f, kind: truth.kind, photo: truth.photo, ...s, quality: q, review, signals, ms: Date.now() - t0, got: ex });
  if (process.env.PACE_MS) await new Promise((ok) => setTimeout(ok, Number(process.env.PACE_MS))); // free-tier rate limits
  console.log(`${f}: ${s.right}/${s.fields} right, ${s.wrong_confident} wrong-confident, quality ${q}, flags [${signals.join(' ')}]${review ? ' → review' : ''} (${Date.now() - t0} ms)`);
}
const pct = (a, b) => (b ? +(a / b * 100).toFixed(1) : null);
const summary = { model, invoices: rows.length, failures, field_accuracy: pct(total.right, total.fields), left_empty: pct(total.empty, total.fields), wrong_but_flagged: pct(total.wrong_flagged, total.fields),
  wrong_and_confident: pct(total.wrong_confident, total.fields), invoices_fully_right: `${rows.filter((x) => x.right === x.fields).length}/${rows.length}`,
  routing_correct: `${routedOk}/${rows.length}`,
  readings_with_errors: rows.filter((x) => x.right < x.fields).length, errors_flagged_for_review: rows.filter((x) => x.right < x.fields && x.review).length,
  correct_readings_flagged_anyway: rows.filter((x) => x.right === x.fields && x.review).length, by_kind: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, { invoices: v.invoices, field_accuracy: pct(v.right, v.fields), wrong_and_confident: pct(v.wrong_confident, v.fields) }])) };
console.log(JSON.stringify(summary, null, 1));
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL('./results/invoices.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), summary, rows }, null, 1));
