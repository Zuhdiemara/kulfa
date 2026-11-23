// @ts-check
// Month-end close (F-1, F-2): the checklist for the next period, the close with explicit acceptance of warnings,
// the history of closes with their final results, and an audited reopen.
import { money, nm, pct } from '../i18n.js';
import { icon } from '../icons.js';
import { A, api, can, ctx, date, drawer, empty, esc, finalityBanner, head, locName, pill, statusPill, toast } from '../core.js';

/** @param {HTMLElement} main @param {string[]} args */
export async function closeView(main, args) {
  const q = args[0] && args[1] ? `?from=${args[0]}&to=${args[1]}` : '';
  const c = await api(`/api/close${q}`), r = c.readiness;
  const blocks = r.checks.filter((/** @type {any} */ x) => x.severity === 'block'), warns = r.checks.filter((/** @type {any} */ x) => x.severity === 'warn');
  const line = (/** @type {any} */ x) => `<li>${pill(x.severity === 'block' ? A('Must fix', 'يجب إصلاحه') : A('Warning', 'تنبيه'), x.severity === 'block' ? 'bad' : 'warn')} ${esc(A(x.en, x.ar))}${x.refs?.length ? ` <span class="muted small">${x.refs.slice(0, 6).map((/** @type {string} */ ref) => `<span class="ref">${esc(ref)}</span>`).join(' ')}${x.refs.length > 6 ? ' …' : ''}</span>` : ''}${x.code === 'invoices_in_review' ? ` <a href="#invoices">${A('Open invoices →', 'افتح الفواتير ←')}</a>` : x.code === 'in_transit' ? ` <a href="#transfers">${A('Open transfers →', 'افتح التحويلات ←')}</a>` : ''}</li>`;
  main.innerHTML = head(A('Month-end close', 'الإقفال الشهري'), A('Close a period when its data is complete. After the close every number in it is final, and nothing can be dated inside it.', 'أقفل الفترة عند اكتمال بياناتها. بعد الإقفال تصبح أرقامها نهائية، ولا يمكن تسجيل أي حركة بتاريخ داخلها.')) + `
  ${finalityBanner(c.finality)}
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>${A('Next period to close', 'الفترة التالية للإقفال')}</h2>
      <div class="row"><label>${A('From', 'من')} <input type="date" id="cl-from" value="${esc(r.from)}" ${c.locked_through ? 'disabled' : ''}></label>
        <label>${A('To', 'إلى')} <input type="date" id="cl-to" value="${esc(r.to)}"></label><button class="ghost small" id="cl-check" type="button">${icon('refresh')}<span>${A('Check again', 'تحقق مجددًا')}</span></button></div>
      <p class="small muted">${c.locked_through ? A(`Closed through ${c.locked_through}. The next close starts the day after.`, `مقفلة حتى ${c.locked_through}. يبدأ الإقفال التالي في اليوم التالي.`) : A('No period has been closed yet.', 'لم تُقفل أي فترة بعد.')}</p>
      <div class="row" style="margin:10px 0">${pill(`${blocks.length} ${A('to fix', 'للإصلاح')}`, blocks.length ? 'bad' : 'good')} ${pill(`${warns.length} ${A('warning(s)', 'تنبيه')}`, warns.length ? 'warn' : 'good')}</div>
      ${r.checks.length ? `<ul class="list">${[...blocks, ...warns].map(line).join('')}</ul>` : `<p>${icon('check')} ${A('Everything is ready.', 'كل شيء جاهز.')}</p>`}
      ${c.can_close ? `<label class="small" style="display:block;margin-top:10px">${A('Note for the audit trail (optional)', 'ملاحظة لسجل التدقيق (اختياري)')}<textarea id="cl-note" rows="2" maxlength="500"></textarea></label>
      ${warns.length ? `<label class="small"><input type="checkbox" id="cl-accept"> ${A('I have reviewed the warnings; close with them recorded.', 'راجعت التنبيهات؛ أقفل مع تسجيلها.')}</label>` : ''}
      <div class="row" style="margin-top:10px"><button id="cl-go" type="button" ${blocks.length ? 'disabled' : ''}>${icon('lock')}<span>${A('Close the period', 'أقفل الفترة')}</span></button></div>`
      : `<p class="small muted">${A('Only the cost controller can close a period.', 'مراقب التكاليف فقط يمكنه إقفال الفترة.')}</p>`}
    </div>
    <div class="card"><h2>${A('Closed periods', 'الفترات المقفلة')}</h2>
      ${c.closes.length ? `<ul class="list">${c.closes.map((/** @type {any} */ x) => `<li><div class="row" style="justify-content:space-between"><span><b>${date(x.period_from)} → ${date(x.period_to)}</b> ${statusPill(x.status)}</span>
        <span class="row"><button class="small ghost" data-res="${x.id}" type="button">${A('Final results', 'النتائج النهائية')}</button>${x.status === 'closed' && x.period_to === c.locked_through && c.can_close ? `<button class="small ghost" data-reopen="${x.id}" type="button">${A('Reopen', 'إعادة فتح')}</button>` : ''}</span></div>
        <div class="small muted">${A('Closed by', 'أقفلها')} ${esc(x.closed_by)} · ${date(x.closed_at)}${x.warnings?.length ? ` · ${x.warnings.length} ${A('warning(s) accepted', 'تنبيه مقبول')}` : ''}${x.status === 'reopened' ? ` · ${A('reopened', 'أعيد فتحها')}: ${esc(x.reopen_reason)}` : ''}</div></li>`).join('')}</ul>` : empty(A('No closes yet.', 'لا توجد فترات مقفلة بعد.'))}
    </div>
  </div>`;
  const go = () => { const f = /** @type {HTMLInputElement} */ (main.querySelector('#cl-from')).value, t2 = /** @type {HTMLInputElement} */ (main.querySelector('#cl-to')).value; location.hash = `close/${f}/${t2}`; };
  main.querySelector('#cl-check')?.addEventListener('click', go);
  main.querySelector('#cl-go')?.addEventListener('click', async () => {
    const accept = /** @type {HTMLInputElement|null} */ (main.querySelector('#cl-accept'));
    if (warns.length && !accept?.checked) { toast(A('Tick the box to confirm the warnings.', 'ضع علامة لتأكيد التنبيهات.'), 'warn'); return; }
    if (!confirm(A(`Close ${r.from} to ${r.to}? After this, nothing can be dated inside the period unless it is reopened.`, `هل تقفل الفترة من ${r.from} إلى ${r.to}؟`))) return;
    try {
      await api('/api/close', { body: { from: r.from, to: /** @type {HTMLInputElement} */ (main.querySelector('#cl-to')).value, note: /** @type {HTMLTextAreaElement|null} */ (main.querySelector('#cl-note'))?.value || null, accept_warnings: !!accept?.checked } });
      toast(A('Period closed. Its results are now final.', 'أُقفلت الفترة وأصبحت نتائجها نهائية.')); location.hash = 'close'; closeView(main, []);
    } catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
  });
  main.querySelectorAll('[data-reopen]').forEach((/** @type {any} */ b) => b.addEventListener('click', async () => {
    const reason = prompt(A('Why reopen this period? (kept in the audit trail, at least 10 characters)', 'لماذا تعيد فتح الفترة؟ (يُحفظ في سجل التدقيق، 10 أحرف على الأقل)'));
    if (!reason) return;
    try { await api(`/api/close/${b.dataset.reopen}/reopen`, { body: { reason } }); toast(A('Period reopened.', 'أعيد فتح الفترة.')); closeView(main, []); } catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
  }));
  main.querySelectorAll('[data-res]').forEach((/** @type {any} */ b) => b.addEventListener('click', async () => {
    const x = await api(`/api/close/${b.dataset.res}`);
    drawer(`<h2>${A('Final results', 'النتائج النهائية')} · ${date(x.close.period_from)} → ${date(x.close.period_to)}</h2>
      <div class="scroll"><table><thead><tr><th>${A('Location', 'الموقع')}</th><th class="n">${A('Net sales', 'صافي المبيعات')}</th><th class="n">${A('Actual', 'الفعلي')}</th><th class="n">${A('Theoretical', 'النظري')}</th><th class="n">${A('Variance', 'الفرق')}</th><th>${A('Complete', 'مكتمل')}</th></tr></thead>
      <tbody>${x.runs.map((/** @type {any} */ run) => `<tr><td>${esc(locName(run.location_id))}</td><td class="n">${money(run.net_sales)}</td><td class="n">${run.kind === 'branch' ? pct(run.totals.actual_pct) : money(run.totals.actual_value)}</td><td class="n">${run.kind === 'branch' ? pct(run.totals.theo_pct) : money(run.totals.theo_value)}</td><td class="n">${money(run.totals.variance_value)}</td><td>${run.complete ? pill(A('yes', 'نعم'), 'good') : pill(A('incomplete', 'غير مكتمل'), 'warn')}</td></tr>`).join('')}</tbody></table></div>
      <p class="small muted">${A('Stored at the close; these numbers do not change unless the period is reopened.', 'محفوظة عند الإقفال؛ لا تتغير إلا بإعادة فتح الفترة.')}</p>`);
  }));
  void nm; void can; void ctx;
}
