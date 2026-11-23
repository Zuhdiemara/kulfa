// @ts-check
// The supplier's view of one purchase order, opened from the buyer's signed link. Confirm the quantities and the
// delivery date, or decline. The token stays in the URL fragment (never sent to other sites, never logged by servers).
const T = {
  en: { title: 'Purchase order', loading: 'Loading…', from: 'From', to: 'Deliver to', expected: 'Expected delivery', status: 'Status', item: 'Item', ordered: 'Ordered', price: 'Unit price (SAR)', can: 'You can deliver',
    total: 'Order total (SAR, excl. VAT)', note: 'Note to the buyer (optional)', date: 'Delivery date', confirm: 'Confirm order', decline: 'Decline order', thanks: 'Thank you. The buyer has your answer.', answered: 'This order has already been answered.',
    invalid: 'This link is not valid. Ask the buyer for a new one.', lang: 'العربية', declineAsk: 'Decline the whole order?' },
  ar: { title: 'أمر شراء', loading: 'جارٍ التحميل…', from: 'من', to: 'التسليم إلى', expected: 'التسليم المتوقع', status: 'الحالة', item: 'الصنف', ordered: 'المطلوب', price: 'سعر الوحدة (ريال)', can: 'الكمية المتاحة لديكم',
    total: 'إجمالي الأمر (ريال، دون الضريبة)', note: 'ملاحظة للمشتري (اختياري)', date: 'تاريخ التسليم', confirm: 'تأكيد الأمر', decline: 'رفض الأمر', thanks: 'شكراً لكم. وصل ردّكم إلى المشتري.', answered: 'تم الرد على هذا الأمر مسبقاً.',
    invalid: 'هذا الرابط غير صالح. اطلبوا رابطاً جديداً من المشتري.', lang: 'English', declineAsk: 'هل تريدون رفض الأمر بالكامل؟' },
};
let lang = /** @type {'en'|'ar'} */ (navigator.language?.startsWith('ar') ? 'ar' : 'en');
const token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const esc = (/** @type {unknown} */ s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);
const fmt = (/** @type {number} */ n) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-SA', { maximumFractionDigits: 3 }).format(n);
/** @type {any} */ let data = null, message = '';

async function api(/** @type {any} */ body) {
  const res = await fetch('/api/supplier/order', { method: body ? 'POST' : 'GET', headers: { 'x-supplier-token': token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || res.statusText);
  return j;
}
function render() {
  const t = T[lang];
  document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  /** @type {HTMLElement} */ (document.getElementById('title')).textContent = t.title;
  /** @type {HTMLElement} */ (document.getElementById('lang')).textContent = t.lang;
  if (!data) { app.innerHTML = message ? `<div class="msg bad">${esc(message)}</div>` : `<p class="muted">${t.loading}</p>`; return; }
  const o = data.order, n = (/** @type {any} */ x) => (lang === 'ar' ? x.name_ar || x.name_en : x.name_en);
  app.innerHTML = `<div class="card"><p><b>${esc(o.id)}</b> · <span class="pill">${esc(o.status)}</span></p>
    <p class="muted">${t.from}: ${esc(n(data.supplier))} → ${t.to}: ${esc(n(data.deliver_to))}${o.expected_date ? ` · ${t.expected}: ${esc(o.expected_date)}` : ''}</p></div>
  <div class="card"><table><thead><tr><th>${t.item}</th><th class="num">${t.ordered}</th><th class="num hide">${t.price}</th>${data.can_answer ? `<th class="num">${t.can}</th>` : ''}</tr></thead><tbody>
  ${o.lines.map((/** @type {any} */ l) => `<tr><td>${esc(n(l))}</td><td class="num">${fmt(l.qty)} ${esc(l.unit || '')}</td><td class="num hide">${fmt(l.unit_cost)}</td>
    ${data.can_answer ? `<td class="num"><input type="number" min="0" step="any" inputmode="decimal" data-item="${esc(l.item_id)}" value="${l.qty}" aria-label="${t.can}: ${esc(n(l))}"></td>` : ''}</tr>`).join('')}
  </tbody></table><p class="muted">${t.total}: <b>${fmt(o.total)}</b></p></div>
  ${message ? `<div class="msg ${/thank|شكر/i.test(message) ? 'ok' : 'bad'}">${esc(message)}</div>` : ''}
  ${data.can_answer ? `<div class="card"><label for="date">${t.date}</label><input id="date" type="date" value="${esc(o.expected_date || '')}">
    <label for="note">${t.note}</label><textarea id="note" rows="2" maxlength="500"></textarea>
    <div class="actions"><button class="primary" id="ok" type="button">${t.confirm}</button><button id="no" type="button">${t.decline}</button></div></div>` : `<p class="muted">${o.supplier_note ? esc(o.supplier_note) : t.answered}</p>`}`;
  document.getElementById('ok')?.addEventListener('click', () => answer('confirm'));
  document.getElementById('no')?.addEventListener('click', () => { if (confirm(t.declineAsk)) answer('decline'); });
}
async function answer(/** @type {'confirm'|'decline'} */ action) {
  const lines = [...app.querySelectorAll('input[data-item]')].map((el) => ({ item_id: /** @type {HTMLInputElement} */ (el).dataset.item, qty: Number(/** @type {HTMLInputElement} */ (el).value) }));
  const note = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('note'))?.value || '';
  const delivery_date = /** @type {HTMLInputElement|null} */ (document.getElementById('date'))?.value || '';
  try { data = await api({ action, lines, note, delivery_date }); message = T[lang].thanks; } catch (e) { message = /** @type {Error} */ (e).message; }
  render();
}
/** @type {HTMLElement} */ (document.getElementById('lang')).addEventListener('click', () => { lang = lang === 'ar' ? 'en' : 'ar'; render(); });
if (!token) { message = T[lang].invalid; render(); }
else api(null).then((j) => { data = j; render(); }).catch((e) => { message = e.message; render(); });
