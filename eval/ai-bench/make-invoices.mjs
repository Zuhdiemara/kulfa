// Generates synthetic supplier invoices as images with known answers (eval/ai-bench/invoices/<id>.png + .json), for the
// invoice-reading benchmark. Four kinds: printed English, printed Arabic, handwritten English, handwritten Arabic; some
// get photo effects (slight rotation, blur, a stamp, a grey background). All names and numbers are fictional.
//   node eval/ai-bench/make-invoices.mjs [count=20]
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { SUPPLIERS, SUPPLIER_ITEMS, BASE_PRICE } from '../../src/seed.ts';

const N = Number(process.argv[2] || 20);
const dir = new URL('./invoices/', import.meta.url);
mkdirSync(dir, { recursive: true });
let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
const pick = (xs) => xs[Math.floor(r() * xs.length)];
const r2 = (n) => Math.round(n * 100) / 100;
const AR_DIGITS = (t) => String(t).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
const AR_DESC = { 'I-MOZ': 'جبن موزاريلا ٢ كجم', 'I-CHED': 'شرائح شيدر', 'I-CREAM': 'كريمة طبخ', 'I-MILK': 'حليب طازج', 'I-YOG': 'زبادي', 'I-BEEF': 'لحم بقري مفروم', 'I-CHK': 'صدور دجاج',
  'I-FLOUR': 'دقيق', 'I-PASTA': 'مكرونة بيني', 'I-RICE': 'أرز بسمتي', 'I-OIL': 'زيت قلي', 'I-OLV': 'زيت زيتون', 'I-SPICE': 'بهارات شاورما', 'I-TAH': 'طحينة', 'I-PICK': 'مخلل', 'I-SALT': 'ملح',
  'I-SUGAR': 'سكر', 'I-CHOC': 'صوص شوكولاتة', 'I-COFFEE': 'حبوب قهوة', 'I-BUN': 'خبز برجر', 'I-PITA': 'خبز صاج', 'I-TOM': 'طماطم', 'I-ONI': 'بصل', 'I-LET': 'خس', 'I-POT': 'بطاطس', 'I-GAR': 'ثوم', 'I-LEM': 'ليمون', 'I-CUP': 'أكواب سفري', 'I-BOX': 'علب برجر' };

const kinds = ['printed_en', 'printed_ar', 'handwritten_en', 'handwritten_ar'];
const cases = [];
for (let k = 0; k < N; k++) {
  const kind = kinds[k % 4], ar = kind.endsWith('_ar'), hand = kind.startsWith('handwritten');
  const sup = pick(SUPPLIERS.filter((x) => SUPPLIER_ITEMS.some((i) => i.supplier_id === x.id)));
  const items = SUPPLIER_ITEMS.filter((i) => i.supplier_id === sup.id);
  const n = Math.min(items.length, 2 + Math.floor(r() * 4));
  const chosen = [...items].sort(() => r() - 0.5).slice(0, n);
  const lines = chosen.map((it) => {
    const qty = it.factor >= 100 ? 1 + Math.floor(r() * 3) : 1 + Math.floor(r() * 12);
    const unit_price = r2((BASE_PRICE[it.item_id] || 5) * it.factor * (0.95 + r() * 0.1));
    return { desc: ar ? (AR_DESC[it.item_id] || it.source_desc) : it.source_desc, qty, unit: it.unit, unit_price, line_total: r2(qty * unit_price) };
  });
  const subtotal = r2(lines.reduce((a, l) => a + l.line_total, 0)), vat = sup.vat_registered ? r2(subtotal * 0.15) : 0, total = r2(subtotal + vat);
  const day = 1 + Math.floor(r() * 23), invoice_date = `2026-11-${String(day).padStart(2, '0')}`;
  const invoice_no = `${sup.id.slice(2, 5)}-${10000 + Math.floor(r() * 89999)}`;
  const photo = r() < 0.5, indic = ar && hand && r() < 0.5;
  const truth = { supplier_name: ar ? sup.name_ar : sup.name_en, invoice_no, invoice_date, subtotal, vat, total, lines: lines.map(({ desc, qty, unit_price, line_total }) => ({ desc, qty, unit_price, line_total })) };
  cases.push({ id: `inv-${String(k + 1).padStart(2, '0')}-${kind}${photo ? '-photo' : ''}`, kind, photo, indic, ar, hand, sup, lines, truth });
}

const fmt = (c, v) => (c.indic ? AR_DIGITS(v) : String(v));
const html = (c) => {
  const font = c.hand ? (c.ar ? "'Aref Ruqaa', serif" : "'Caveat', cursive") : (c.ar ? "'Noto Naskh Arabic', serif" : "'Inter', sans-serif");
  const L = c.ar ? { inv: 'فاتورة ضريبية', no: 'رقم الفاتورة', date: 'التاريخ', desc: 'الصنف', qty: 'الكمية', price: 'سعر الوحدة', tot: 'الإجمالي', sub: 'المجموع قبل الضريبة', vat: 'ضريبة القيمة المضافة ١٥٪', grand: 'الإجمالي شامل الضريبة' }
    : { inv: 'TAX INVOICE', no: 'Invoice No', date: 'Date', desc: 'Description', qty: 'Qty', price: 'Unit price', tot: 'Amount', sub: 'Subtotal', vat: 'VAT 15%', grand: 'Total incl. VAT' };
  const t = c.truth, rot = c.photo ? (r() * 3 - 1.5).toFixed(2) : 0, blur = c.photo ? (0.3 + r() * 0.5).toFixed(2) : 0;
  return `<!doctype html><html dir="${c.ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=Caveat:wght@500&family=Aref+Ruqaa&family=Noto+Naskh+Arabic:wght@400;700&display=swap" rel="stylesheet">
<style>body{margin:0;background:${c.photo ? '#b9b4aa' : '#fff'};width:900px;padding:${c.photo ? 30 : 0}px}
.p{background:#fffdf7;padding:36px 40px;font-family:${font};font-size:${c.hand ? 26 : 17}px;color:${c.hand ? '#1d2a6b' : '#111'};transform:rotate(${rot}deg);filter:blur(${blur}px);position:relative;box-shadow:0 2px 8px rgba(0,0,0,.3)}
h1{font-size:${c.hand ? 34 : 24}px;margin:0 0 6px}table{width:100%;border-collapse:collapse;margin:18px 0}td,th{border-bottom:1px solid #999;padding:6px;text-align:${c.ar ? 'right' : 'left'}}
.n{text-align:${c.ar ? 'left' : 'right'}}.stamp{position:absolute;${c.ar ? 'left' : 'right'}:60px;bottom:50px;border:3px solid rgba(180,20,40,.55);color:rgba(180,20,40,.55);border-radius:50%;width:120px;height:120px;display:flex;align-items:center;justify-content:center;transform:rotate(-18deg);font:700 16px Inter}</style></head>
<body><div class="p"><h1>${c.ar ? c.sup.name_ar : c.sup.name_en}</h1><div>${L.inv}</div><div>${L.no}: ${fmt(c, t.invoice_no)} &nbsp; ${L.date}: ${fmt(c, t.invoice_date)}</div>
<table><tr><th>${L.desc}</th><th class="n">${L.qty}</th><th class="n">${L.price}</th><th class="n">${L.tot}</th></tr>
${c.lines.map((l) => `<tr><td>${l.desc}</td><td class="n">${fmt(c, l.qty)} ${l.unit}</td><td class="n">${fmt(c, l.unit_price.toFixed(2))}</td><td class="n">${fmt(c, l.line_total.toFixed(2))}</td></tr>`).join('')}</table>
<div class="n">${L.sub}: ${fmt(c, t.subtotal.toFixed(2))}</div><div class="n">${L.vat}: ${fmt(c, t.vat.toFixed(2))}</div><div class="n"><b>${L.grand}: ${fmt(c, t.total.toFixed(2))}</b></div>
${c.photo ? `<div class="stamp">${c.ar ? 'مستلم' : 'RECEIVED'}</div>` : ''}</div></body></html>`;
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 960, height: 800 }, deviceScaleFactor: 1 });
for (const c of cases) {
  await page.setContent(html(c), { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: fileURLToPath(new URL(`${c.id}.png`, dir)), fullPage: true });
  writeFileSync(new URL(`${c.id}.json`, dir), JSON.stringify({ kind: c.kind, photo: c.photo, arabic_indic_digits: c.indic, ...c.truth }, null, 1));
}
await browser.close();
console.log(`${cases.length} invoices in ${fileURLToPath(dir)}`);
