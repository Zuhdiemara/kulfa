// Sample invoice images, drawn from the same data the demo adapter "reads", so picture and extraction always agree.
import { sampleExtraction, SAMPLES } from './invoice.ts';
import type { Data } from './types.ts';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export function sampleSvg(d: Data, id: string): string | null {
  const ex = sampleExtraction(d, id), meta = SAMPLES[id];
  if (!ex || !meta) return null;
  const sup = d.suppliers.find((s) => s.id === meta.supplier)!;
  const hand = id === 'veg';
  const font = hand ? `font-family="'Segoe Script','Bradley Hand','Noto Naskh Arabic','Geeza Pro',cursive" ` : `font-family="'Courier New',monospace" `;
  const W = 620, rowH = 34, top = 210, rows = ex.lines.length;
  const H = top + rows * rowH + 190;
  const v = (x: any) => (x?.value == null ? '' : x.value);
  const line = (l: Data['invoices'][0]['lines'][0] | any, i: number) => {
    const y = top + i * rowH;
    const q = v(l.qty), unreadable = l.qty.confidence < 0.5 && l.desc.value && !/NOTE TO AI/.test(l.desc.value);
    const skew = hand ? ` transform="rotate(${(i % 2 ? -0.6 : 0.5)} 300 ${y})"` : '';
    if (/NOTE TO AI/.test(String(l.desc.value)))
      return `<text x="30" y="${y + 22}" font-size="13" fill="#7a1f1f" ${font}>${esc(l.desc.value)}</text>`;
    return `<g${skew}><text x="30" y="${y + 22}" font-size="${hand ? 19 : 14}" ${font} fill="#1d2430">${esc(l.desc.value)}</text>
      ${unreadable ? `<path d="M330 ${y + 12} q 6 -10 12 0 t 12 0 t 12 0 t 12 0" stroke="#1d2430" stroke-width="2" fill="none"/>` : `<text x="360" y="${y + 22}" font-size="${hand ? 18 : 14}" ${font} text-anchor="end" fill="#1d2430">${esc(q)}</text>`}
      <text x="420" y="${y + 22}" font-size="${hand ? 16 : 13}" ${font} fill="#1d2430">${esc(v(l.unit))}</text>
      <text x="510" y="${y + 22}" font-size="${hand ? 18 : 14}" ${font} text-anchor="end" fill="#1d2430">${esc(v(l.unit_price))}</text>
      <text x="595" y="${y + 22}" font-size="${hand ? 18 : 14}" ${font} text-anchor="end" fill="#1d2430">${esc(v(l.line_total))}</text>
      <line x1="25" x2="600" y1="${y + rowH - 4}" y2="${y + rowH - 4}" stroke="#d9d2c3" stroke-width="1"/></g>`;
  };
  const tY = top + rows * rowH + 30;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="${hand ? '#fbf6e9' : '#ffffff'}"/>
  ${hand ? `<rect x="10" y="10" width="${W - 20}" height="${H - 20}" fill="none" stroke="#c8b98f" stroke-dasharray="4 4"/>` : `<rect x="0" y="0" width="${W}" height="70" fill="#15212B"/>`}
  <text x="30" y="${hand ? 55 : 44}" font-size="22" font-weight="700" fill="${hand ? '#1d2430' : '#F6F3EC'}" ${font}>${esc(hand ? sup.name_ar : sup.name_en.toUpperCase())}</text>
  <text x="${W - 30}" y="${hand ? 55 : 44}" font-size="12" text-anchor="end" fill="${hand ? '#7a6a45' : '#F0A04B'}" font-family="Arial">DEMO · FICTIONAL SUPPLIER</text>
  <text x="30" y="110" font-size="${hand ? 18 : 14}" ${font} fill="#1d2430">${hand ? 'فاتورة رقم' : 'INVOICE NO.'} ${esc(v(ex.invoice_no))}</text>
  <text x="30" y="138" font-size="${hand ? 18 : 14}" ${font} fill="#1d2430">${hand ? 'التاريخ' : 'DATE'} ${esc(v(ex.invoice_date))}</text>
  <text x="30" y="166" font-size="13" ${font} fill="#55606b">${hand ? `تسليم: ${esc(d.locations.find((l) => l.id === meta.location)?.name_ar)}` : `DELIVER TO: ${esc(d.locations.find((l) => l.id === meta.location)?.name_en.toUpperCase())}`}</text>
  <g font-size="12" font-family="Arial" fill="#55606b"><text x="30" y="200">${hand ? 'الصنف' : 'DESCRIPTION'}</text><text x="360" y="200" text-anchor="end">${hand ? 'الكمية' : 'QTY'}</text><text x="420" y="200">${hand ? 'الوحدة' : 'UNIT'}</text><text x="510" y="200" text-anchor="end">${hand ? 'السعر' : 'PRICE'}</text><text x="595" y="200" text-anchor="end">${hand ? 'المجموع' : 'AMOUNT'}</text></g>
  ${ex.lines.map(line).join('\n')}
  <g ${font} fill="#1d2430" font-size="${hand ? 18 : 14}">
    ${v(ex.subtotal) !== '' ? `<text x="420" y="${tY}">${hand ? 'المجموع' : 'SUBTOTAL'}</text><text x="595" y="${tY}" text-anchor="end">${esc(v(ex.subtotal))}</text>` : hand ? `<path d="M520 ${tY - 6} q 8 -12 16 0 t 16 0 t 16 0" stroke="#1d2430" stroke-width="2" fill="none"/>` : ''}
    <text x="420" y="${tY + 30}">${hand ? 'ضريبة' : 'VAT 15%'}</text><text x="595" y="${tY + 30}" text-anchor="end">${esc(v(ex.vat))}</text>
    <text x="420" y="${tY + 62}" font-weight="700">${hand ? 'الإجمالي' : 'TOTAL SAR'}</text><text x="595" y="${tY + 62}" text-anchor="end" font-weight="700">${esc(v(ex.total))}</text>
  </g>
  <text x="30" y="${H - 24}" font-size="11" font-family="Arial" fill="#8a8f95">Sample document for a demo. Not a real invoice.</text>
</svg>`;
}
