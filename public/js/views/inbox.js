// @ts-check
// My inbox: the tasks the autopilot prepared for this role today.
import { lang, money, t } from '../i18n.js';
import { $, A, api, can, ctx, esc, head, locName, pill, toast } from '../core.js';

export const INBOX = { open: 0, running: false };

export async function autopilot(force = false) {
  if (INBOX.running) return; INBOX.running = true;
  try {
    const st = await api('/api/autopilot/status'), done = new Set(st.done.map((x) => x.stage));
    for (const stage of st.stages) if (force || !done.has(stage)) await api('/api/autopilot/run', { body: { stage } });
    const tk = await api('/api/tasks'); INBOX.open = tk.tasks.filter((x) => x.status === 'open').length;
    ctx.renderNav((location.hash.slice(1) || ctx.HOME[ctx.S.user.role]).split('/')[0]);
    if ((location.hash.slice(1) || ctx.HOME[ctx.S.user.role]).startsWith('inbox')) ctx.route();
  } catch {} finally { INBOX.running = false; }
}

export const inbox = async (main) => {
  const [j, st] = await Promise.all([api('/api/tasks'), api('/api/autopilot/status')]);
  INBOX.open = j.tasks.filter((x) => x.status === 'open').length;
  const pr = { 1: A('Now', 'الآن'), 2: A('Today', 'اليوم'), 3: A('This week', 'هذا الأسبوع') };
  const card = (x) => `<li style="${x.status !== 'open' ? 'opacity:.55' : ''}"><div class="row" style="justify-content:space-between"><b>${esc(lang === 'ar' ? x.title_ar : x.title_en)}</b><div class="row">${x.location ? pill(locName(x.location), 'blue') : ''}${x.status !== 'open' ? pill(A(x.status, { done: 'تم', dismissed: 'مستبعد', resolved: 'حُلّ تلقائيًا' }[x.status] || x.status), 'good') : ''}</div></div>
    <div class="small muted" dir="auto">${esc(lang === 'ar' ? x.detail_ar || x.detail_en : x.detail_en)}</div>
    ${x.status === 'open' ? `<div class="row" style="margin-top:6px">${x.quick === 'receive_all' && can('transfer_receive') ? `<button class="small" data-q="receive_all" data-t="${esc(x.id)}" data-tr="${esc(x.data?.transfer_id || '')}">${A('Everything arrived', 'وصل كل شيء')}</button>` : ''}${x.quick === 'approve_clean_invoices' && can('invoice_approve') ? `<button class="small" data-q="approve_clean" data-t="${esc(x.id)}">${A('Approve all clean invoices', 'اعتمد كل الفواتير السليمة')}</button>` : ''}
      <a href="${esc(x.link)}"><button class="small ghost" type="button">${A('Open', 'فتح')}</button></a><button class="small ghost" data-done="${esc(x.id)}">${A('Done', 'تم')}</button><button class="small ghost" data-dismiss="${esc(x.id)}">${A('Dismiss', 'استبعاد')}</button></div>` : `<div class="small muted">${esc(x.done_by || '')} ${esc((x.done_at || '').replace('T', ' ').slice(0, 16))}</div>`}</li>`;
  const open = j.tasks.filter((x) => x.status === 'open'), closed = j.tasks.filter((x) => x.status !== 'open');
  main.innerHTML = head(A('My inbox', 'صندوق مهامي'), A(`Prepared by the autopilot for ${j.day}. It prepares and reminds; it never posts stock or money by itself.`, `جهّزه الطيار الآلي ليوم ${j.day}. يجهّز ويذكّر ولا يرحّل مخزونًا أو مالًا بنفسه.`), `<button class="ghost" id="ap-run">${A('Run the autopilot again', 'شغّل الطيار الآلي مجددًا')}</button>`) +
    (open.length ? [1, 2, 3].map((p) => open.filter((x) => x.priority === p)).map((g, i) => g.length ? `<div class="card" style="margin-bottom:12px"><h2>${pr[i + 1]} (${g.length})</h2><ul class="list">${g.map(card).join('')}</ul></div>` : '').join('') : `<div class="card"><p>${A('Nothing waiting for you. 🎉', 'لا شيء بانتظارك.')}</p></div>`) +
    (closed.length ? `<details class="card"><summary>${A('Closed today', 'أُغلق اليوم')} (${closed.length})</summary><ul class="list" style="margin-top:8px">${closed.map(card).join('')}</ul></details>` : '') +
    `<p class="small muted" style="margin-top:10px">${A('Stages run today', 'المراحل المنفذة اليوم')}: ${st.done.map((x) => `${esc(A(x.stage, { operations: 'العمليات', counts: 'الجرد', kitchen: 'المطبخ', expiry: 'الصلاحية', purchases: 'المشتريات', suppliers: 'الموردون', insight: 'التحليل', profit: 'الأرباح' }[x.stage] || x.stage))} (${x.tasks}, ${x.ms} ${A('ms', 'ملّي ث')})`).join(' · ') || '—'}</p>`;
  const act2 = async (fn) => { try { await fn(); toast(t('done')); await autopilot(true); ctx.route(); } catch (e) { toast(e.message); } };
  const leave = (b) => { const li = b.closest('li'); if (li && !ctx.calm()) li.classList.add('leaving'); };
  main.querySelectorAll('[data-done]').forEach((b) => b.onclick = () => { leave(b); act2(() => api(`/api/tasks/${encodeURIComponent(b.dataset.done)}/done`, { body: {} })); });
  main.querySelectorAll('[data-dismiss]').forEach((b) => b.onclick = () => { leave(b); act2(() => api(`/api/tasks/${encodeURIComponent(b.dataset.dismiss)}/dismiss`, { body: {} })); });
  main.querySelectorAll('[data-q="receive_all"]').forEach((b) => b.onclick = () => { if (confirm(A('Confirm that every dispatched item arrived in full?', 'تأكيد وصول كل الأصناف المرسلة كاملة؟'))) act2(() => api(`/api/transfers/${b.dataset.tr}/receive-all`, { body: {} })); });
  main.querySelectorAll('[data-q="approve_clean"]').forEach((b) => b.onclick = () => act2(async () => { const r = await api('/api/invoices/approve-clean', { body: {} }); toast(`${r.approved.length} ${A('approved', 'معتمدة')}, ${r.skipped.length} ${A('need a look', 'تحتاج مراجعة')}`); }));
  $('#ap-run').onclick = () => { toast(A('Running…', 'جارٍ التشغيل…')); autopilot(true); };
};
