// @ts-check
// Purchase orders (F-3): draft → approve (another person) → send (signed supplier link) → supplier confirms →
// goods receipt (works offline; queued and sent later) → three-way match on the invoice.
import { money, nm, num } from '../i18n.js';
import { icon } from '../icons.js';
import { A, api, closeDrawer, date, drawer, esc, head, locName, pill, statusPill, table, toast } from '../core.js';

/** @param {HTMLElement} main */
export async function ordersView(main) {
  const j = await api('/api/purchase-orders');
  const sup = (/** @type {string} */ id) => nm(j.suppliers.find((/** @type {any} */ s) => s.id === id)) || id;
  const item = (/** @type {string} */ id) => j.items.find((/** @type {any} */ i) => i.id === id);
  main.innerHTML = head(A('Purchase orders', 'أوامر الشراء'), A('Orders go to the supplier through a signed link; what arrives is received against the order, and the invoice is matched to both.', 'تُرسل الأوامر للمورد برابط موقّع؛ يُستلم الوارد مقابل الأمر، وتُطابق الفاتورة مع الاثنين.'),
    j.can.create ? `<button id="po-new" type="button">${icon('orders')}<span>${A('New order', 'أمر جديد')}</span></button>` : '') + `<div class="card" id="po-list"></div>`;
  const rows = j.orders.map((/** @type {any} */ o) => ({ ...o, supplier: sup(o.supplier_id), location: locName(o.location_id) }));
  table(/** @type {HTMLElement} */ (main.querySelector('#po-list')), {
    id: 'orders', rows, empty: A('No orders yet.', 'لا توجد أوامر بعد.'),
    cols: [{ key: 'id', label: A('Order', 'الأمر') }, { key: 'supplier', label: A('Supplier', 'المورد') }, { key: 'location', label: A('Deliver to', 'التسليم إلى') },
      { key: 'status', label: A('Status', 'الحالة'), html: (r) => statusPill(r.status) }, { key: 'total', label: A('Total', 'الإجمالي'), num: true, html: (r) => money(r.total) },
      { key: 'expected_date', label: A('Expected', 'المتوقع'), html: (r) => date(r.expected_date) }, { key: 'created_at', label: A('Created', 'أُنشئ'), html: (r) => date(r.created_at), hidden: true }],
    actions: (r) => `<button class="small ghost" type="button" data-po="${r.id}">${A('Open', 'فتح')}</button>`,
    onRender: (box) => box.querySelectorAll('[data-po]').forEach((/** @type {any} */ b) => b.addEventListener('click', () => open(j.orders.find((/** @type {any} */ o) => o.id === b.dataset.po)))),
  });

  /** @param {any} o */
  function open(o) {
    const rec = o.received || {};
    const actions = [
      o.status === 'draft' && j.can.approve ? `<button data-act="approve" type="button">${A('Approve', 'اعتماد')}</button><button class="ghost" data-act="reject" type="button">${A('Reject', 'رفض')}</button>` : '',
      o.status === 'approved' && (j.can.approve || j.can.create) ? `<button data-act="send" type="button">${icon('link')}<span>${A('Send to supplier', 'أرسل للمورد')}</span></button>` : '',
      ['sent', 'confirmed', 'partially_received'].includes(o.status) && j.can.approve ? `<button class="ghost" data-act="close" type="button">${A('Close short', 'إغلاق مع عجز')}</button>` : '',
      ['draft', 'approved', 'sent', 'confirmed'].includes(o.status) ? `<button class="ghost" data-act="cancel" type="button">${A('Cancel', 'إلغاء')}</button>` : '',
    ].join('');
    const canReceive = j.can.receive && ['approved', 'sent', 'confirmed', 'partially_received'].includes(o.status);
    drawer(`<h2>${esc(o.id)} · ${esc(sup(o.supplier_id))}</h2>
      <p>${statusPill(o.status)} ${A('to', 'إلى')} ${esc(locName(o.location_id))} · ${money(o.total)}${o.expected_date ? ` · ${A('expected', 'متوقع')} ${date(o.expected_date)}` : ''}</p>
      ${o.supplier_note ? `<div class="note">${A('Supplier', 'المورد')}: ${esc(o.supplier_note)}</div>` : ''}
      ${o.supplier_link ? `<div class="note"><b>${A('Supplier link', 'رابط المورد')}</b> <span class="small muted">${A('(valid 14 days; share it with the supplier only)', '(صالح 14 يومًا؛ شاركه مع المورد فقط)')}</span><div class="row" style="margin-top:6px"><input readonly value="${esc(o.supplier_link)}" id="po-link" aria-label="${A('Supplier link', 'رابط المورد')}"><button class="small ghost" id="po-copy" type="button">${A('Copy', 'نسخ')}</button></div></div>` : ''}
      <div class="scroll"><table><thead><tr><th>${A('Item', 'الصنف')}</th><th class="n">${A('Ordered', 'المطلوب')}</th><th class="n">${A('Confirmed', 'المؤكد')}</th><th class="n">${A('Received', 'المستلم')}</th><th class="n">${A('Unit cost', 'تكلفة الوحدة')}</th>${canReceive ? `<th class="n">${A('Arrived now', 'وصل الآن')}</th><th class="n">${A('Damaged', 'تالف')}</th>` : ''}</tr></thead>
      <tbody>${o.lines.map((/** @type {any} */ l) => `<tr><td>${esc(nm(item(l.item_id)) || l.item_id)}</td><td class="n">${num(l.qty_base, 3)} ${esc(item(l.item_id)?.unit || '')}</td><td class="n">${l.qty_confirmed == null ? '—' : num(l.qty_confirmed, 3)}</td><td class="n">${num(rec[l.item_id] || 0, 3)}</td><td class="n">${money(l.unit_cost)}</td>
        ${canReceive ? `<td class="n"><input type="number" min="0" step="any" inputmode="decimal" data-rec="${esc(l.item_id)}" value="${Math.max(0, Number(l.qty_confirmed ?? l.qty_base) - (rec[l.item_id] || 0))}" aria-label="${A('Arrived', 'وصل')}"></td><td class="n"><input type="number" min="0" step="any" inputmode="decimal" data-dmg="${esc(l.item_id)}" value="0" aria-label="${A('Damaged', 'تالف')}"></td>` : ''}</tr>`).join('')}</tbody></table></div>
      ${canReceive ? `<div class="row" style="margin-top:10px"><button id="po-receive" type="button">${icon('check')}<span>${A('Confirm what arrived', 'أكّد ما وصل')}</span></button><span class="small muted">${A('Only what is not damaged enters stock, at the order’s cost.', 'لا يدخل المخزون إلا غير التالف وبتكلفة الأمر.')}</span></div>` : ''}
      ${o.receipts?.length ? `<h3>${A('Receipts', 'الاستلامات')}</h3><ul class="list small">${o.receipts.map((/** @type {any} */ g) => `<li><span class="ref">${esc(g.id)}</span> ${date(g.received_at)} · ${g.lines.map((/** @type {any} */ x) => `${esc(nm(item(x.item_id)) || x.item_id)} ${num(x.qty_received, 2)}${x.qty_damaged ? ` (${num(x.qty_damaged, 2)} ${A('damaged', 'تالف')})` : ''}`).join(', ')}</li>`).join('')}</ul>` : ''}
      <div class="row" style="margin-top:12px">${actions}</div>`);
    const body = /** @type {HTMLElement} */ (document.querySelector('#drawer-body'));
    body.querySelector('#po-copy')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(o.supplier_link); toast(A('Link copied.', 'نُسخ الرابط.')); } catch { /** @type {HTMLInputElement} */ (body.querySelector('#po-link')).select(); } });
    body.querySelectorAll('[data-act]').forEach((/** @type {any} */ b) => b.addEventListener('click', async () => {
      const act = b.dataset.act, extra = /** @type {any} */ ({ version: o.version });
      if (act === 'close' || act === 'reject' || act === 'cancel') { const r = prompt(A('Reason (kept in the audit trail)', 'السبب (يُحفظ في سجل التدقيق)')); if (r == null) return; extra.reason = r; }
      try { await post(o, act, extra); }
      catch (e) {
        const m = /** @type {Error} */ (e).message;
        if (/cash limit|remaining credit/.test(m) && confirm(`${m}\n\n${A('Approve anyway?', 'الاعتماد على أي حال؟')}`)) { await post(o, act, { ...extra, override_cash: true, override_credit: true }).catch((x) => toast(x.message, 'error')); return; }
        toast(m, 'error');
      }
    }));
    body.querySelector('#po-receive')?.addEventListener('click', async () => {
      const lines = o.lines.map((/** @type {any} */ l) => ({ item_id: l.item_id, received: Number(/** @type {HTMLInputElement} */ (body.querySelector(`[data-rec="${l.item_id}"]`)).value || 0), damaged: Number(/** @type {HTMLInputElement} */ (body.querySelector(`[data-dmg="${l.item_id}"]`)).value || 0) })).filter((/** @type {any} */ l) => l.received > 0);
      try { const r = await api(`/api/purchase-orders/${o.id}/receive`, { body: { lines, version: o.version } }); toast(r.queued ? A('No connection: the receipt is saved and will be sent automatically.', 'لا يوجد اتصال: حُفظ الاستلام وسيُرسل تلقائيًا.') : r.warning || A('Receipt recorded.', 'سُجّل الاستلام.'), r.queued || r.warning ? 'warn' : 'success'); closeDrawer(); ordersView(main); }
      catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
    });
  }
  /** @param {any} o @param {string} act @param {any} body */
  async function post(o, act, body) {
    const r = await api(`/api/purchase-orders/${o.id}/${act}`, { body });
    toast(act === 'send' ? A('Sent. Share the supplier link from the order.', 'أُرسل. شارك رابط المورد من الأمر.') : A('Done.', 'تم.'));
    closeDrawer(); await ordersView(main);
    if (act === 'send' && r.supplier_link) open({ ...r.order, supplier_link: r.supplier_link, received: {}, receipts: [] });
  }

  main.querySelector('#po-new')?.addEventListener('click', () => {
    const supOpts = j.suppliers.map((/** @type {any} */ s) => `<option value="${s.id}">${esc(nm(s))}${s.terms === 'cash' ? ` · ${A('cash', 'نقدي')}` : ''}${s.direct ? ` · ${A('delivers to branches', 'يسلّم للفروع')}` : ''}</option>`).join('');
    const locOpts = j.locations.map((/** @type {any} */ l) => `<option value="${l.id}">${esc(nm(l))}</option>`).join('');
    const itemOpts = (/** @type {string} */ s) => j.items.filter((/** @type {any} */ i) => !s || i.supplier === s || !i.supplier).map((/** @type {any} */ i) => `<option value="${i.id}">${esc(nm(i))} (${esc(i.unit)})</option>`).join('');
    const lineRow = (/** @type {string} */ s) => `<div class="row po-line"><select data-item aria-label="${A('Item', 'الصنف')}">${itemOpts(s)}</select><input type="number" min="0" step="any" data-qty placeholder="${A('Qty', 'الكمية')}" aria-label="${A('Quantity', 'الكمية')}"><input type="number" min="0" step="any" data-cost placeholder="${A('Unit cost (blank = last price)', 'تكلفة الوحدة (فارغ = آخر سعر)')}" aria-label="${A('Unit cost', 'تكلفة الوحدة')}"></div>`;
    drawer(`<h2>${A('New purchase order', 'أمر شراء جديد')}</h2>
      <div class="row"><label>${A('Supplier', 'المورد')} <select id="np-sup">${supOpts}</select></label><label>${A('Deliver to', 'التسليم إلى')} <select id="np-loc">${locOpts}</select></label><label>${A('Expected', 'المتوقع')} <input type="date" id="np-date"></label></div>
      <div id="np-lines" style="margin-top:10px">${lineRow(j.suppliers[0]?.id)}</div>
      <div class="row" style="margin-top:8px"><button class="ghost small" id="np-add" type="button">${A('Add line', 'أضف سطرًا')}</button></div>
      <div class="row" style="margin-top:12px"><button id="np-save" type="button">${A('Save draft', 'حفظ كمسودة')}</button><span class="small muted">${A('Someone with approval rights approves it next.', 'يعتمده بعد ذلك شخص لديه صلاحية الاعتماد.')}</span></div>`);
    const body = /** @type {HTMLElement} */ (document.querySelector('#drawer-body'));
    const supSel = /** @type {HTMLSelectElement} */ (body.querySelector('#np-sup'));
    supSel.addEventListener('change', () => body.querySelectorAll('[data-item]').forEach((/** @type {any} */ s) => { s.innerHTML = itemOpts(supSel.value); }));
    body.querySelector('#np-add')?.addEventListener('click', () => body.querySelector('#np-lines')?.insertAdjacentHTML('beforeend', lineRow(supSel.value)));
    body.querySelector('#np-save')?.addEventListener('click', async () => {
      const lines = [...body.querySelectorAll('.po-line')].map((row) => ({ item_id: /** @type {HTMLSelectElement} */ (row.querySelector('[data-item]')).value, qty: Number(/** @type {HTMLInputElement} */ (row.querySelector('[data-qty]')).value), unit_cost: /** @type {HTMLInputElement} */ (row.querySelector('[data-cost]')).value || undefined })).filter((l) => l.qty > 0);
      try { await api('/api/purchase-orders', { body: { supplier_id: supSel.value, location_id: /** @type {HTMLSelectElement} */ (body.querySelector('#np-loc')).value, expected_date: /** @type {HTMLInputElement} */ (body.querySelector('#np-date')).value || undefined, lines } }); toast(A('Draft saved.', 'حُفظت المسودة.')); closeDrawer(); ordersView(main); }
      catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
    });
  });
  void pill;
}
