// @ts-check
// Suppliers (F-4) and returns to suppliers (F-5): master data with terms and credit, what is owed (balances, overdue,
// remaining credit), payments recorded from the ERP, and returns with credit notes.
import { money, nm, num } from '../i18n.js';
import { icon } from '../icons.js';
import { A, api, closeDrawer, ctx, date, drawer, esc, head, locName, pill, statusPill, table, toast } from '../core.js';

/** @param {HTMLElement} main */
export async function suppliersView(main) {
  const j = await api('/api/suppliers');
  main.innerHTML = head(A('Suppliers & balances', 'الموردون والأرصدة'), esc(A(j.note, 'تسجّل كلفة المدفوعات من نظام الحسابات أو البنك؛ لا تحوّل أي أموال.')), j.can.edit ? `<button id="sp-new" type="button">${A('New supplier', 'مورد جديد')}</button>` : '') + `
    <div class="grid g4">
      <div class="card kpi"><div class="l">${A('Owed to suppliers', 'المستحق للموردين')}</div><div class="v">${money(j.suppliers.reduce((/** @type {number} */ a, /** @type {any} */ s) => a + (s.balance || 0), 0))}</div><div class="s">${j.suppliers.length} ${A('suppliers', 'مورد')}</div></div>
      <div class="card kpi"><div class="l">${A('Overdue', 'متأخر السداد')}</div><div class="v">${money(j.suppliers.reduce((/** @type {number} */ a, /** @type {any} */ s) => a + (s.overdue || 0), 0))}</div><div class="s">${A('by each supplier’s payment days', 'حسب أيام السداد لكل مورد')}</div></div>
      <div class="card kpi"><div class="l">${A('Open orders', 'أوامر مفتوحة')}</div><div class="v">${money(j.suppliers.reduce((/** @type {number} */ a, /** @type {any} */ s) => a + (s.open_orders || 0), 0))}</div><div class="s">${A('approved, not yet invoiced', 'معتمدة ولم تُفوتر')}</div></div>
      <div class="card kpi"><div class="l">${A('Over credit limit', 'فوق حد الائتمان')}</div><div class="v">${j.suppliers.filter((/** @type {any} */ s) => s.headroom != null && s.headroom < 0).length}</div><div class="s">${A('orders to them need a confirmation', 'أوامرهم تحتاج تأكيدًا')}</div></div>
    </div><div class="card" id="sp-list" style="margin-top:14px"></div>`;
  table(/** @type {HTMLElement} */ (main.querySelector('#sp-list')), {
    id: 'suppliers', rows: j.suppliers.map((/** @type {any} */ s) => ({ ...s, name: nm(s) })),
    cols: [{ key: 'name', label: A('Supplier', 'المورد') }, { key: 'terms', label: A('Terms', 'الشروط'), html: (s) => pill(s.terms === 'cash' ? A('cash', 'نقدي') : `${A('credit', 'آجل')} ${s.payment_days ?? 30}d`) },
      { key: 'balance', label: A('Balance', 'الرصيد'), num: true, html: (s) => money(s.balance) }, { key: 'overdue', label: A('Overdue', 'متأخر'), num: true, html: (s) => (s.overdue ? `<b>${money(s.overdue)}</b>` : '—') },
      { key: 'credit_limit', label: A('Credit limit', 'حد الائتمان'), num: true, html: (s) => (s.credit_limit == null ? '—' : money(s.credit_limit)) },
      { key: 'headroom', label: A('Remaining credit', 'الائتمان المتبقي'), num: true, html: (s) => (s.headroom == null ? '—' : s.headroom < 0 ? pill(money(s.headroom), 'bad') : money(s.headroom)) },
      { key: 'vat_number', label: A('VAT no.', 'الرقم الضريبي'), hidden: true }, { key: 'contact_name', label: A('Contact', 'جهة الاتصال'), hidden: true }],
    actions: (s) => `${j.can.edit ? `<button class="small ghost" data-edit="${s.id}" type="button">${A('Edit', 'تعديل')}</button>` : ''}${j.can.pay ? `<button class="small ghost" data-pay="${s.id}" type="button">${A('Record payment', 'سجّل دفعة')}</button>` : ''}`,
    onRender: (box) => {
      box.querySelectorAll('[data-edit]').forEach((/** @type {any} */ b) => b.addEventListener('click', () => edit(j.suppliers.find((/** @type {any} */ s) => s.id === b.dataset.edit))));
      box.querySelectorAll('[data-pay]').forEach((/** @type {any} */ b) => b.addEventListener('click', () => pay(j.suppliers.find((/** @type {any} */ s) => s.id === b.dataset.pay))));
    },
  });
  main.querySelector('#sp-new')?.addEventListener('click', () => edit(null));

  /** @param {any} s */
  function edit(s) {
    const f = (/** @type {string} */ k, /** @type {string} */ label, type = 'text', extra = '') => `<label>${label} <input id="sf-${k}" type="${type}" value="${esc(s?.[k] ?? '')}" ${extra}></label>`;
    drawer(`<h2>${s ? esc(nm(s)) : A('New supplier', 'مورد جديد')}</h2>
      <div class="grid g2">${s ? '' : f('id', A('Supplier id (e.g. S-DAIRY)', 'رمز المورد (مثل S-DAIRY)'))}${f('name_en', A('Name (English)', 'الاسم بالإنجليزية'))}${f('name_ar', A('Name (Arabic)', 'الاسم بالعربية'))}
        <label>${A('Terms', 'الشروط')} <select id="sf-terms"><option value="credit" ${s?.terms !== 'cash' ? 'selected' : ''}>${A('Credit', 'آجل')}</option><option value="cash" ${s?.terms === 'cash' ? 'selected' : ''}>${A('Cash', 'نقدي')}</option></select></label>
        ${f('payment_days', A('Payment days', 'أيام السداد'), 'number', 'min="0" max="365"')}${f('credit_limit', A('Credit limit (SAR)', 'حد الائتمان (ريال)'), 'number', 'min="0"')}${f('lead_days', A('Lead time (days)', 'مدة التوريد (أيام)'), 'number', 'min="0" max="60"')}
        ${f('vat_number', A('VAT number (15 digits)', 'الرقم الضريبي (15 رقمًا)'), 'text', 'inputmode="numeric" maxlength="15"')}${f('cr_number', A('Commercial registration', 'السجل التجاري'))}${f('contact_name', A('Contact', 'جهة الاتصال'))}${f('phone', A('Phone', 'الهاتف'), 'tel')}${f('email', A('Email', 'البريد'), 'email')}
        <label><input type="checkbox" id="sf-direct" ${s?.direct ? 'checked' : ''}> ${A('Delivers directly to branches', 'يسلّم مباشرة للفروع')}</label><label><input type="checkbox" id="sf-active" ${s?.active === false ? '' : 'checked'}> ${A('Active', 'نشط')}</label></div>
      <div class="row" style="margin-top:12px"><button id="sf-save" type="button">${A('Save', 'حفظ')}</button></div>`);
    const body = /** @type {HTMLElement} */ (document.querySelector('#drawer-body')), v = (/** @type {string} */ k) => /** @type {HTMLInputElement|null} */ (body.querySelector(`#sf-${k}`))?.value;
    body.querySelector('#sf-save')?.addEventListener('click', async () => {
      const payload = { id: s?.id || v('id'), name_en: v('name_en'), name_ar: v('name_ar'), terms: v('terms'), payment_days: v('payment_days'), credit_limit: v('credit_limit'), lead_days: v('lead_days'), vat_number: v('vat_number'), cr_number: v('cr_number'), contact_name: v('contact_name'), phone: v('phone'), email: v('email'),
        direct: /** @type {HTMLInputElement} */ (body.querySelector('#sf-direct')).checked, active: /** @type {HTMLInputElement} */ (body.querySelector('#sf-active')).checked };
      try { await api('/api/suppliers', { body: payload }); toast(A('Supplier saved.', 'حُفظ المورد.')); closeDrawer(); suppliersView(main); } catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
    });
  }
  /** @param {any} s */
  function pay(s) {
    drawer(`<h2>${A('Record a payment', 'تسجيل دفعة')} · ${esc(nm(s))}</h2><p class="small muted">${A('Record what was paid in the ERP or bank. Kulfa does not send money.', 'سجّل ما دُفع في نظام الحسابات أو البنك. لا ترسل كلفة أي أموال.')}</p>
      <div class="row"><label>${A('Amount (SAR)', 'المبلغ (ريال)')} <input id="pp-amt" type="number" min="0" step="0.01"></label><label>${A('Paid on', 'تاريخ الدفع')} <input id="pp-on" type="date" value="${esc(ctx.S.today)}" max="${esc(ctx.S.today)}"></label>
      <label>${A('Method', 'الطريقة')} <select id="pp-m"><option value="bank_transfer">${A('Bank transfer', 'تحويل بنكي')}</option><option value="cheque">${A('Cheque', 'شيك')}</option><option value="cash">${A('Cash', 'نقدًا')}</option><option value="card">${A('Card', 'بطاقة')}</option><option value="offset">${A('Offset', 'مقاصة')}</option></select></label>
      <label>${A('Reference', 'المرجع')} <input id="pp-ref" maxlength="60"></label></div><p>${A('Balance now', 'الرصيد الحالي')}: <b>${money(s.balance)}</b></p>
      <div class="row"><button id="pp-save" type="button">${A('Record', 'تسجيل')}</button></div>`);
    const body = /** @type {HTMLElement} */ (document.querySelector('#drawer-body')), v = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ (body.querySelector(id)).value;
    body.querySelector('#pp-save')?.addEventListener('click', async () => {
      try { await api(`/api/suppliers/${s.id}/payments`, { body: { amount: Number(v('#pp-amt')), paid_on: v('#pp-on'), method: v('#pp-m'), reference: v('#pp-ref') } }); toast(A('Payment recorded.', 'سُجّلت الدفعة.')); closeDrawer(); suppliersView(main); } catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
    });
  }
}

/** @param {HTMLElement} main */
export async function returnsView(main) {
  const [j, po] = await Promise.all([api('/api/returns'), api('/api/purchase-orders').catch(() => null)]);
  const sups = po?.suppliers || [], items = po?.items || [];
  main.innerHTML = head(A('Returns to suppliers', 'المرتجعات للموردين'), A('Raised where the goods are, approved by someone else (the stock leaves then), and settled when the credit note arrives.', 'تُنشأ حيث البضاعة، ويعتمدها شخص آخر (يخرج المخزون عندها)، وتُسوّى عند وصول الإشعار الدائن.'),
    j.can.create && sups.length ? `<button id="rt-new" type="button">${icon('returns')}<span>${A('New return', 'مرتجع جديد')}</span></button>` : '') + `<div class="card" id="rt-list"></div>`;
  table(/** @type {HTMLElement} */ (main.querySelector('#rt-list')), {
    id: 'returns', rows: j.returns.map((/** @type {any} */ r) => ({ ...r, location: locName(r.location_id) })), empty: A('No returns.', 'لا توجد مرتجعات.'),
    cols: [{ key: 'id', label: A('Return', 'المرتجع') }, { key: 'supplier_name', label: A('Supplier', 'المورد') }, { key: 'location', label: A('From', 'من') }, { key: 'reason', label: A('Reason', 'السبب') },
      { key: 'status', label: A('Status', 'الحالة'), html: (r) => statusPill(r.status) }, { key: 'total', label: A('Value', 'القيمة'), num: true, html: (r) => money(r.total) },
      { key: 'credit_note_no', label: A('Credit note', 'الإشعار الدائن'), html: (r) => (r.credit_note_no ? `${esc(r.credit_note_no)} · ${money(r.credit)}` : '—') }, { key: 'created_at', label: A('Raised', 'أُنشئ'), html: (r) => date(r.created_at) }],
    actions: (r) => [r.status === 'draft' && j.can.approve ? `<button class="small" data-ra="approve" data-id="${r.id}" type="button">${A('Approve', 'اعتماد')}</button>` : '', r.status === 'draft' ? `<button class="small ghost" data-ra="cancel" data-id="${r.id}" type="button">${A('Cancel', 'إلغاء')}</button>` : '',
      r.status === 'approved' && j.can.credit ? `<button class="small ghost" data-ra="credit" data-id="${r.id}" type="button">${A('Record credit note', 'سجّل الإشعار الدائن')}</button>` : ''].join(''),
    onRender: (box) => box.querySelectorAll('[data-ra]').forEach((/** @type {any} */ b) => b.addEventListener('click', async () => {
      const body = /** @type {any} */ ({});
      if (b.dataset.ra === 'credit') { const no = prompt(A('Credit note number', 'رقم الإشعار الدائن')); if (!no) return; const amt = prompt(A('Credit amount (SAR)', 'مبلغ الإشعار (ريال)')); if (!amt) return; body.credit_note_no = no; body.amount = Number(amt); }
      try { await api(`/api/returns/${b.dataset.id}/${b.dataset.ra}`, { body }); toast(A('Done.', 'تم.')); returnsView(main); } catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
    })),
  });
  main.querySelector('#rt-new')?.addEventListener('click', () => {
    const locs = ctx.S.locations;
    drawer(`<h2>${A('New return', 'مرتجع جديد')}</h2>
      <div class="row"><label>${A('Supplier', 'المورد')} <select id="nr-sup">${sups.map((/** @type {any} */ s) => `<option value="${s.id}">${esc(nm(s))}</option>`).join('')}</select></label>
      <label>${A('From', 'من')} <select id="nr-loc">${locs.map((/** @type {any} */ l) => `<option value="${l.id}">${esc(nm(l))}</option>`).join('')}</select></label>
      <label>${A('Reason', 'السبب')} <input id="nr-reason" placeholder="${A('damaged, wrong item, quality, expired…', 'تالف، صنف خاطئ، جودة، منتهي…')}" maxlength="300"></label></div>
      <div class="row" style="margin-top:8px"><select id="nr-item">${items.map((/** @type {any} */ i) => `<option value="${i.id}">${esc(nm(i))} (${esc(i.unit)})</option>`).join('')}</select><input id="nr-qty" type="number" min="0" step="any" placeholder="${A('Qty', 'الكمية')}" aria-label="${A('Quantity', 'الكمية')}"></div>
      <div class="row" style="margin-top:12px"><button id="nr-save" type="button">${A('Raise return', 'إنشاء المرتجع')}</button><span class="small muted">${A('Stock leaves only when someone else approves it.', 'لا يخرج المخزون إلا عند اعتماد شخص آخر.')}</span></div>`);
    const body = /** @type {HTMLElement} */ (document.querySelector('#drawer-body')), v = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ (body.querySelector(id)).value;
    body.querySelector('#nr-save')?.addEventListener('click', async () => {
      try { await api('/api/returns', { body: { supplier_id: v('#nr-sup'), location_id: v('#nr-loc'), reason: v('#nr-reason'), lines: [{ item_id: v('#nr-item'), qty: Number(v('#nr-qty')) }] } }); toast(A('Return raised; it now needs approval.', 'أُنشئ المرتجع ويحتاج اعتمادًا.')); closeDrawer(); returnsView(main); }
      catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
    });
  });
  void num;
}
