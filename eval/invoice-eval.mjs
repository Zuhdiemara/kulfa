// Invoice-reading evaluation (assessment AI-1): field-level accuracy per provider chain, before a model is switched on
// for real invoices and after every change. Ground truth: the built-in samples plus any real (anonymised) invoices placed
// in eval/invoices/cases/ as <name>.png|jpg + <name>.json ({ supplier_name, invoice_no, invoice_date, subtotal, vat, total,
// lines: [{ desc, qty, unit_price, line_total }] }).
//
//   node eval/invoice-eval.mjs --mode fake                 scorer self-check (the recorded sample extractions: 100% expected)
//   node eval/invoice-eval.mjs --mode noisy                scorer self-check with planted errors (must be caught)
//   node eval/invoice-eval.mjs --mode live --chains "groq|anthropic|openai"   real providers (keys from the environment; costs money)
//
// Wrong-but-confident fields are the dangerous ones; empty fields are safe (a person fills them). The report counts both.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { base } from '../src/seed.ts';
import { extractionQuality, MIN_CONF, readInvoice, sampleExtraction, SAMPLES } from '../src/invoice.ts';
import { sampleSvg } from '../src/samples.ts';
import { estimateUsd } from '../src/aiusage.ts';

const arg = (k, dflt) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : dflt; };
const mode = arg('mode', 'fake'), chains = arg('chains', 'groq').split('|');
const dir = new URL('./invoices/', import.meta.url), casesDir = new URL('./cases/', dir);
const d = base(new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10));

// Ground truth: sample fields recorded with enough confidence; unreadable ones are not scored.
const truthOf = (ex) => ({ supplier_name: ex.supplier_name.value, invoice_no: ex.invoice_no.value, invoice_date: ex.invoice_date.value, subtotal: ex.subtotal.value, vat: ex.vat.value, total: ex.total.value,
  lines: ex.lines.map((l) => ({ desc: l.desc.value, qty: l.qty.confidence >= MIN_CONF ? l.qty.value : undefined, unit_price: l.unit_price.value, line_total: l.line_total.value })) });
const cases = Object.keys(SAMPLES).map((id) => ({ id: `sample:${id}`, sample: id, truth: truthOf(sampleExtraction(d, id)) }));
if (existsSync(casesDir)) for (const f of readdirSync(casesDir).filter((x) => /\.(png|jpe?g)$/i.test(x))) {
  const j = new URL(f.replace(/\.(png|jpe?g)$/i, '.json'), casesDir);
  if (existsSync(j)) cases.push({ id: `case:${f}`, file: new URL(f, casesDir), mime: /png$/i.test(f) ? 'image/png' : 'image/jpeg', truth: JSON.parse(readFileSync(j, 'utf8')) });
}

const num = (a, b, tol = 0.01) => a != null && b != null && Math.abs(Number(a) - Number(b)) <= Math.max(0.01, Math.abs(Number(b)) * tol);
const txt = (a, b) => a != null && b != null && String(a).replace(/\s+/g, ' ').trim().toLowerCase() === String(b).replace(/\s+/g, ' ').trim().toLowerCase();
function score(ex, truth) {
  const r = { fields: 0, right: 0, empty: 0, wrong_confident: 0, wrong_flagged: 0 };
  const one = (got, want, cmp) => {
    if (want === undefined || want === null) return;
    r.fields++;
    if (!got || got.value == null) { r.empty++; return; }
    if (cmp(got.value, want)) r.right++; else if (got.confidence >= 0.8) r.wrong_confident++; else r.wrong_flagged++;
  };
  one(ex?.supplier_name, truth.supplier_name, txt); one(ex?.invoice_no, truth.invoice_no, txt); one(ex?.invoice_date, truth.invoice_date, txt);
  one(ex?.subtotal, truth.subtotal, num); one(ex?.vat, truth.vat, num); one(ex?.total, truth.total, num);
  truth.lines.forEach((t, i) => { const l = ex?.lines?.[i]; one(l?.desc, t.desc, txt); one(l?.qty, t.qty, num); one(l?.unit_price, t.unit_price, num); one(l?.line_total, t.line_total, num); });
  return r;
}
function perturb(ex) { // noisy mode: plant a confident wrong total and a dropped line total
  const e = structuredClone(ex); e.total = { value: (e.total.value || 0) + 11, confidence: 0.95 }; if (e.lines[0]) e.lines[0].line_total = { value: null, confidence: 0 }; return e;
}
let browser = null;
async function png(c) {
  if (c.file) return readFileSync(c.file).toString('base64');
  const { chromium } = await import('@playwright/test');
  browser ||= await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  await page.setContent(`<html><body style="margin:0;background:#fff">${sampleSvg(d, c.sample)}</body></html>`);
  const b = await page.locator('svg').first().screenshot({ type: 'png' }); await page.close();
  return b.toString('base64');
}

const runs = mode === 'live' ? chains : [mode];
const report = { at: new Date().toISOString(), mode, cases: cases.length, results: [] };
for (const ch of runs) {
  const tot = { chain: ch, fields: 0, right: 0, empty: 0, wrong_confident: 0, wrong_flagged: 0, ms: 0, usd: 0, per_case: [] };
  for (const c of cases) {
    let ex = null, ms = 0;
    if (mode === 'fake' || mode === 'noisy') { if (!c.sample) continue; ex = sampleExtraction(d, c.sample); if (mode === 'noisy') ex = perturb(ex); }
    else {
      const env = { ...process.env, VISION_CHAIN: ch, METER: (m) => { tot.usd += estimateUsd(m); } };
      const t0 = Date.now(), r = await readInvoice(env, c.mime || 'image/png', await png(c)); ms = Date.now() - t0; ex = r.ex;
    }
    const s = score(ex, c.truth);
    for (const k of ['fields', 'right', 'empty', 'wrong_confident', 'wrong_flagged']) tot[k] += s[k];
    tot.ms += ms; tot.per_case.push({ case: c.id, quality: extractionQuality(ex), ...s, ms });
  }
  report.results.push(tot);
}
await browser?.close();
console.log(`Invoice reading · ${mode} · ${cases.length} cases`);
for (const t of report.results) {
  const pct = (n) => (t.fields ? `${Math.round((n / t.fields) * 1000) / 10}%` : '–');
  console.log(`${t.chain.padEnd(14)} right ${pct(t.right).padStart(6)}  empty ${pct(t.empty).padStart(6)}  wrong-flagged ${pct(t.wrong_flagged).padStart(6)}  WRONG-CONFIDENT ${pct(t.wrong_confident).padStart(6)}  ${t.per_case.length ? Math.round(t.ms / t.per_case.length) : 0} ms/invoice  ~USD ${t.usd.toFixed(4)}`);
}
mkdirSync(new URL('./results/', dir), { recursive: true });
writeFileSync(new URL(`./results/${report.at.slice(0, 10)}-${mode}.json`, dir), JSON.stringify(report, null, 2));
// Gate for CI: in fake mode everything must be right; in noisy mode the planted errors must be detected.
if (mode === 'fake' && report.results[0].right !== report.results[0].fields) process.exit(1);
if (mode === 'noisy' && !(report.results[0].wrong_confident > 0 && report.results[0].empty > 0)) process.exit(1);
