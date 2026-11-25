// @ts-check
// Invoices (and their review), master data, inventory and counts, transfers, central kitchen, waste, purchasing, recipes.
import { lang, money, nm, num, pct, t } from '../i18n.js';
import { $, A, api, can, closeDrawer, ctx, date, drawer, empty, esc, head, locName, locSelect, pill, queued, statusPill, table, toast } from '../core.js';
import { statusPillText, transferAction } from './parts.js';
import { bindTransferExtras, closeItemsCard, planCard, posOrdersCard, posSyncCard, transferExtras } from './plan.js';

export async function invoices(main, args) {
  if (args[0]) return invoiceReview(main, args[0]);
  const j = await api('/api/invoices');
  main.innerHTML = head(t('nav_invoices'), ctx.S.platform?.data_source === 'tenant' ? A(`Inbox. ${j.history} earlier invoices are posted.`, `صندوق الوارد. ${j.history} فاتورة سابقة مرحّلة.`) : A(`Inbox. ${j.history} earlier invoices from the fictional history are already posted.`, `صندوق الوارد. ${j.history} فاتورة سابقة من البيانات الوهمية مرحّلة مسبقًا.`)) + `
  <div class="card"><h2>${t('upload')}</h2>
    <div class="row"><input type="file" id="file" accept="image/png,image/jpeg,image/webp,application/pdf"> ${locSelect('iloc', ctx.S.locations[0]?.id)} <button id="up">${A('Read the invoice', 'اقرأ الفاتورة')}</button></div>
    <p class="small muted">${A('Photos are read by a free-tier vision model when one is available (Groq, then Workers AI); anything unclear is left empty for you. PDFs and failures go to manual entry.', 'تُقرأ الصور بنموذج رؤية مجاني إن توفر؛ ما لا يتضح يُترك فارغًا لك. ملفات PDF والحالات المتعذرة تُدخل يدويًا.')}</p>
    <h3 style="margin-top:12px">${t('or_sample')}</h3><div class="samples">${Object.entries(j.samples).map(([k, s]) => `<button class="sample" data-sample="${k}"><b>${esc(s.title)}</b><span>${esc(s.note)}</span></button>`).join('')}</div></div>
  <div class="card" style="margin-top:14px"><h2>${A('Invoices', 'الفواتير')}</h2>${j.invoices.length ? `<div class="scroll"><table><thead><tr><th>${A('ID', 'المعرّف')}</th><th>${t('supplier')}</th><th>${t('invoice_no')}</th><th>${t('location')}</th><th class="n">${t('total')}</th><th class="n">${t('confidence')}</th><th>${t('status')}</th><th>${t('checks')}</th></tr></thead><tbody>
    ${j.invoices.map((i) => `<tr class="click" data-inv="${i.id}"><td><span class="ref">${esc(i.id)}</span></td><td>${esc(i.supplier_raw || '—')}</td><td>${esc(i.invoice_no || '—')}</td><td>${esc(locName(i.location_id))}</td><td class="n">${money(i.total)}</td><td class="n">${Math.round((i.confidence || 0) * 100)}%</td><td>${statusPill(i.status)}</td><td>${i.checks.filter((c) => c.severity === 'block').length ? pill(`${i.checks.filter((c) => c.severity === 'block').length} ${A('to fix', 'للإصلاح')}`, 'bad') : i.status === 'review' ? pill(A('ready', 'جاهزة'), 'good') : ''}</td></tr>`).join('')}</tbody></table></div>` : empty()}</div>`;
  main.querySelectorAll('[data-inv]').forEach((r) => r.onclick = () => (location.hash = `invoices/${r.dataset.inv}`));
  const go = async (body) => { try { const r = await api('/api/invoices/upload', { body }); if (r.note) toast(r.note); location.hash = `invoices/${r.invoice.id}`; } catch (e) { toast(e.message); } };
  main.querySelectorAll('[data-sample]').forEach((b) => b.onclick = () => { b.disabled = true; go({ sample: b.dataset.sample }); });
  $('#up').onclick = async () => {
    const f = $('#file').files[0]; if (!f) return toast(A('Choose a file first', 'اختر ملفًا أولًا'));
    if (f.size > 4 * 1024 * 1024) return toast(A('The file is larger than 4 MB', 'الملف أكبر من 4 ميغابايت'));
    $('#up').disabled = true; $('#up').textContent = t('loading');
    const data = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(f); });
    go({ data, mime: f.type, name: f.name, location: $('#iloc').value });
  };
  const ps = document.createElement('div'); main.append(ps); posSyncCard(ps);
}

export async function master(main) {
  const j = await api('/api/master');
  main.innerHTML = head(t('nav_master'), A('Duplicates are suggested with their evidence. Nothing merges until the cost controller approves; a merge can be reversed and never rewrites history.', 'تُقترح الأصناف المكررة مع أدلتها. لا يُدمج شيء قبل اعتماد مراقب التكاليف؛ ويمكن عكس الدمج دون تغيير السجل.')) + `
  <div class="card"><h2>${A('Merge proposals', 'مقترحات الدمج')} (${j.proposals.length})</h2>${j.proposals.length ? `<ul class="list">${j.proposals.map((m) => `<li><div class="row" style="justify-content:space-between"><div><b>${esc(m.drop_id)}</b> → <b>${esc(m.keep_id)}</b> ${pill(`${Math.round(m.score * 100)}%`, 'blue')}</div>${j.can_decide ? `<div class="row"><button class="small" data-merge="${m.id}" data-a="approve">${t('approve')}</button><button class="small ghost" data-merge="${m.id}" data-a="reject">${t('reject')}</button></div>` : ''}</div><ul class="small">${m.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></li>`).join('')}</ul>` : empty()}
  ${j.decided.length ? `<h3 style="margin-top:12px">${A('Decided', 'تم البت فيها')}</h3><ul class="list">${j.decided.map((m) => `<li>${esc(m.drop_id)} → ${esc(m.keep_id)} ${statusPill(m.status)} <span class="small muted">${esc(m.decided_by)} · ${esc(m.decided_at)}</span> ${m.status === 'approved' && j.can_decide ? `<button class="small ghost" data-merge="${m.id}" data-a="reverse">${A('Reverse', 'عكس')}</button>` : ''}</li>`).join('')}</ul>` : ''}</div>
  <div class="card" style="margin-top:14px"><h2>${A('Items', 'الأصناف')} (${j.items.filter((i) => i.status === 'active').length} ${A('active', 'نشط')})</h2><div class="scroll"><table><thead><tr><th>ID</th><th>${t('item')}</th><th>${A('Category', 'الفئة')}</th><th>${t('unit')}</th><th>${A('Pack / MOQ', 'العبوة / الحد الأدنى')}</th><th class="n">${A('Movements', 'الحركات')}</th><th>${t('status')}</th></tr></thead><tbody>
    ${j.items.map((i) => `<tr><td><span class="ref">${esc(i.id)}</span></td><td>${esc(nm(i))}</td><td>${esc(i.category)}</td><td>${esc(i.base_unit)}</td><td class="small">${num(i.pack_size)} / ${num(i.moq)}</td><td class="n">${i.movements}</td><td>${i.status === 'active' ? '' : pill(i.status + (i.merged_into ? ` → ${i.merged_into}` : ''), 'warn')}</td></tr>`).join('')}</tbody></table></div></div>
  <div class="card" style="margin-top:14px"><h2>${A('Supplier descriptions → items', 'أوصاف الموردين ← الأصناف')}</h2><div class="scroll"><table><thead><tr><th>${t('supplier')}</th><th>${A('Their description', 'وصفهم')}</th><th>${t('unit')}</th><th class="n">${t('factor')}</th><th>${t('item')}</th><th>${A('Mapped by', 'رُبط بواسطة')}</th></tr></thead><tbody>
    ${j.supplier_items.map((s) => `<tr><td>${esc(nm(j.suppliers.find((x) => x.id === s.supplier_id)))}</td><td>${esc(s.source_desc)}</td><td>${esc(s.unit)}</td><td class="n">${num(s.factor)}</td><td><span class="ref">${esc(s.item_id)}</span></td><td class="small">${esc(s.mapped_by || '')}</td></tr>`).join('')}</tbody></table></div></div>`;
  main.querySelectorAll('[data-merge]').forEach((b) => b.onclick = async () => { try { await api(`/api/merges/${b.dataset.merge}/${b.dataset.a}`, { body: {} }); toast(t('done')); ctx.route(); } catch (e) { toast(e.message); } });
  const ci = document.createElement('div'); main.append(ci); closeItemsCard(ci);
}

export async function inventory(main, args) {
  const l = args[0] || ctx.S.locations[0].id, j = await api(`/api/inventory?loc=${l}`);
  main.innerHTML = head(`${t('nav_inventory')} · ${esc(j.name)}`, A('Positions come from the movement ledger. Reserved is allocated to a transfer that has not left; in transit has left and is not yet confirmed.', 'الأرصدة محسوبة من سجل الحركات. المحجوز مخصص لتحويل لم يغادر؛ وما في الطريق غادر ولم يُؤكد استلامه.'), locSelect('inloc', l)) +
    (j.note ? `<p class="note">${esc(j.note)}</p>` : '') + `<p class="small"><a href="/api/export/counts.csv?loc=${encodeURIComponent(l)}">${A('Last approved count as a file for the POS (CSV)', 'آخر جرد معتمد كملف لنظام نقاط البيع (CSV)')}</a></p><div class="card"><div class="scroll"><table><thead><tr><th>${t('item')}</th><th class="n">${t('on_hand')}</th><th class="n">${t('reserved')}</th><th class="n">${t('available')}</th><th class="n">${t('in_transit')}</th><th>${t('unit')}</th><th class="n">${t('value')}</th></tr></thead><tbody>
    ${j.rows.map((r) => `<tr><td>${esc(nm(r))} ${r.status !== 'active' ? pill(r.status, 'warn') : ''}</td><td class="n">${num(r.on_hand)}</td><td class="n">${num(r.reserved)}</td><td class="n">${num(r.available)}</td><td class="n">${num(r.in_transit)}</td><td>${esc(r.unit)}</td><td class="n">${money(r.value)}</td></tr>`).join('')}</tbody></table></div></div>`;
  $('#inloc').onchange = (e) => (location.hash = `inventory/${e.target.value}`);
  // Spot counts: count on the phone; someone else approves; the difference posts as an adjustment.
  const canCount = (can('waste_log') || can('transfer_receive')) && ctx.S.user.locations.some((x) => x === '*' || x === l);
  const c = await api('/api/counts');
  const box = document.createElement('div'); box.className = 'card'; box.style.marginTop = '14px';
  box.innerHTML = `<div class="row" style="justify-content:space-between"><h2>${A('Spot counts', 'الجرد الجزئي')}</h2>${canCount ? `<button id="cstart">${A('Count items here', 'جرد أصناف هنا')}</button>` : ''}</div>
    <p class="small muted">${A('Counting key items often is what makes a daily actual food cost possible. A count is approved by someone other than the counter before the difference is posted.', 'الجرد المتكرر للأصناف الرئيسية هو ما يجعل تكلفة الطعام الفعلية اليومية ممكنة. يعتمد الجرد شخص غير من جرد قبل ترحيل الفرق.')}</p>
    ${c.counts.length ? `<ul class="list">${c.counts.map((k) => `<li><span class="ref">${esc(k.id)}</span> ${esc(locName(k.location_id))} · ${esc(k.count_date.replace('T', ' ').slice(0, 16))} · ${k.lines.length} ${A('items', 'أصناف')} · ${statusPill(k.status)} <span class="small muted">${A('by', 'بواسطة')} ${esc(k.counted_by)}</span>
      ${k.status === 'submitted' && c.can_approve ? `<button class="small" data-capp="${k.id}">${t('approve')}</button> <button class="small ghost" data-crej="${k.id}">${t('reject')}</button>` : ''}</li>`).join('')}</ul>` : ''}`;
  main.append(box);
  box.querySelectorAll('[data-capp],[data-crej]').forEach((/** @type {HTMLElement} */ b) => b.onclick = async () => { try { const r = await api(`/api/counts/${b.dataset.capp || b.dataset.crej}/${b.dataset.capp ? 'approve' : 'reject'}`, { body: {} }); toast(`${t('done')}${r.adjustments != null ? ` · ${r.adjustments} ${A('adjustments', 'تسويات')}` : ''}`); ctx.route(); } catch (e) { toast(e.message); } });
  if ($('#cstart')) $('#cstart').onclick = async () => {
    const plan = await api(`/api/ai/count-plan?loc=${l}`).catch(() => ({ items: [] })), pick = new Set(plan.items.map((x) => x.item_id));
    const rows = [...j.rows.filter((r) => pick.has(r.item_id)), ...j.rows.filter((r) => r.on_hand > 0 && !pick.has(r.item_id))].slice(0, 25);
    drawer(`<h2>${A('Spot count', 'جرد جزئي')} · ${esc(j.name)}</h2><p class="small muted">${A('Leave an item empty if you did not count it.', 'اترك الصنف فارغًا إن لم تجرده.')}</p><div class="row" style="margin-bottom:8px"><label><input type="checkbox" id="c-period"> ${A('Period-end stocktake (closing count)', 'جرد نهاية الفترة (جرد الإقفال)')}</label><input type="date" id="c-date" value="${esc(ctx.S.period?.[1] || '')}" max="${esc(ctx.S.today)}" aria-label="${A('Count date', 'تاريخ الجرد')}"></div><div class="mobile-card">${rows.map((r) => `<label class="row" style="justify-content:space-between;margin-bottom:6px"><span>${pick.has(r.item_id) ? pill(A('suggested', 'مقترح'), 'warn') + ' ' : ''}${esc(nm(r))} <span class="muted small">(${esc(r.unit)})</span></span><input type="number" min="0" step="0.1" data-cnt="${r.item_id}"></label>`).join('')}<button id="csend">${t('submit')}</button></div>`);
    $('#csend').onclick = async () => {
      const lines = [.../** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[data-cnt]'))].filter((i) => i.value !== '').map((i) => ({ item_id: i.dataset.cnt, qty: Number(i.value) }));
      const period = /** @type {HTMLInputElement} */ ($('#c-period')).checked, cdate = /** @type {HTMLInputElement} */ ($('#c-date')).value;
      try { const r = await api('/api/counts', { body: { location: l, lines, ...(period ? { kind: 'closing', count_date: cdate } : {}) } }); closeDrawer(); if (r.queued) { toast(A('No connection: the count is saved and will be sent automatically.', 'لا يوجد اتصال: حُفظ الجرد وسيُرسل تلقائيًا.'), 'warn'); return; } toast(`${t('done')} · ${r.lines.filter((x) => Math.abs(x.difference) > 0.001).length} ${A('differences, waiting for approval', 'فروقات بانتظار الاعتماد')}`); ctx.route(); } catch (e) { toast(e.message, 'error'); }
    };
  };
}

export async function transfers(main) {
  const j = await api('/api/transfers');
  const steps = (s) => `<div class="steps">${['submitted', 'approved', 'allocated', 'dispatched', 'received'].map((k, i, all) => { const idx = all.indexOf(s === 'partially_received' ? 'dispatched' : s === 'closed_short' ? 'received' : s); return `<span class="${i < idx ? 'done' : i === idx ? 'on' : ''}">${statusPillText(k)}</span>`; }).join('')}</div>`;
  const actionsFor = (x) => {
    const b = [];
    if (x.status === 'submitted' && can('transfer_approve')) b.push(['approve', t('approve')], ['reject', t('reject')]);
    if (x.status === 'approved' && can('transfer_allocate')) b.push(['allocate', t('allocate')]);
    if (x.status === 'allocated' && can('transfer_dispatch')) b.push(['dispatch', t('dispatch')]);
    if (['dispatched', 'partially_received'].includes(x.status) && can('transfer_receive') && ctx.S.user.locations.some((l) => l === '*' || l === x.to_loc)) b.push(['receive', t('receive')]);
    if (x.status === 'partially_received' && can('transfer_close')) b.push(['close', t('close_short')]);
    return b.map(([a, l]) => `<button class="small ${a === 'reject' || a === 'close' ? 'ghost' : ''}" data-tr="${x.id}" data-a="${a}">${l}</button>`).join(' ');
  };
  main.innerHTML = head(t('nav_transfers'), A(`Receipt SLA: ${j.sla_hours} hours from dispatch.`, `مهلة تأكيد الاستلام: ${j.sla_hours} ساعة من الإرسال.`), `<input id="code" placeholder="${t('code_lookup')} (K4…)" size="14"><button class="ghost" id="find">${A('Find', 'بحث')}</button>`) + `
  <div class="grid">${j.open.length ? j.open.map((x) => `<div class="card mobile-card" style="max-width:none"><div class="row" style="justify-content:space-between"><div><b>${esc(x.code)}</b> · ${esc(x.from_name)} → ${esc(x.to_name)} ${x.urgent ? pill(A('urgent', 'عاجل'), 'warn') : ''} ${x.overdue ? pill(t('overdue'), 'bad') : ''}</div>${statusPill(x.status)}</div>${steps(x.status)}
    <div class="scroll" style="margin-top:8px"><table><thead><tr><th>${t('item')}</th><th class="n">${t('requested')}</th><th class="n">${A('Allocated', 'المخصص')}</th><th class="n">${t('dispatched')}</th><th class="n">${t('received')}</th><th class="n">${t('damaged')}</th>${x.status === 'approved' ? `<th class="n">${t('available')}</th>` : ''}</tr></thead><tbody>
    ${x.lines.map((l) => `<tr><td>${esc(nm(l))}</td><td class="n">${num(l.qty_requested)} ${esc(l.unit)}</td><td class="n">${num(l.qty_allocated)}</td><td class="n">${num(l.qty_dispatched)}</td><td class="n">${num(l.qty_received)}</td><td class="n">${num(l.qty_damaged)}</td>${x.status === 'approved' ? `<td class="n">${num(l.available)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
    <div class="row" style="margin-top:8px">${actionsFor(x) || `<span class="small muted">${A('Waiting for another role.', 'بانتظار دور آخر.')}</span>`} ${transferExtras(x)}</div></div>`).join('') : `<div class="card">${empty()}</div>`}</div>
  ${can('transfer_request') ? `<div class="card" style="margin-top:14px"><h2>${t('request_transfer')}</h2><div class="row"><label>${t('from')} ${locSelect('tfrom', 'WH', ['warehouse', 'kitchen'])}</label><label>${t('to')} ${`<select id="tto">${ctx.S.locations.filter((l) => l.kind !== 'warehouse').map((l) => `<option value="${l.id}">${esc(nm(l))}</option>`).join('')}</select>`}</label><label><input type="checkbox" id="turgent"> ${A('Urgent', 'عاجل')}</label></div>
    <div id="tlines" class="grid" style="margin-top:8px"></div><div class="row" style="margin-top:8px"><button class="ghost small" id="tadd">${t('add_line')}</button><button id="tsend">${t('submit')}</button></div></div>` : ''}
  <div class="card" style="margin-top:14px"><h2>${A('Recently closed', 'المغلقة مؤخرًا')}</h2><div class="scroll"><table><thead><tr><th>${A('Code', 'الرمز')}</th><th>${t('from')}</th><th>${t('to')}</th><th>${t('dispatched')}</th><th>${A('Confirmed', 'تأكيد')}</th><th>${t('status')}</th></tr></thead><tbody>${j.recent.map((x) => `<tr><td>${esc(x.code)}</td><td>${esc(x.from_name)}</td><td>${esc(x.to_name)}</td><td class="small">${esc((x.dispatched_at || '').replace('T', ' ').slice(0, 16))}</td><td class="small">${esc((x.received_at || '').replace('T', ' ').slice(0, 16))}</td><td>${statusPill(x.status)}</td></tr>`).join('')}</tbody></table></div></div>`;
  const itemOpts = j.items.map((i) => `<option value="${i.id}">${esc(nm(i))} (${esc(i.unit)})</option>`).join('');
  const addLine = () => { const d = document.createElement('div'); d.className = 'row'; d.innerHTML = `<select class="ti">${itemOpts}</select><input type="number" class="tq" min="0" step="0.5" placeholder="${t('qty')}">`; $('#tlines').append(d); };
  if ($('#tadd')) { addLine(); $('#tadd').onclick = addLine; $('#tsend').onclick = async () => {
    const lines = [...main.querySelectorAll('#tlines .row')].map((r) => ({ item_id: $('.ti', r).value, qty: Number($('.tq', r).value) })).filter((l) => l.qty > 0);
    try { await api('/api/transfers', { body: { from_loc: $('#tfrom').value, to_loc: $('#tto').value, urgent: $('#turgent').checked, lines } }); toast(t('done')); ctx.route(); } catch (e) { toast(e.message); } }; }
  $('#find').onclick = async () => { try { const r = await api(`/api/transfers/code/${encodeURIComponent($('#code').value.trim().toUpperCase())}`); main.querySelector(`[data-tr="${r.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); toast(A('Found', 'تم العثور عليه')); } catch (e) { toast(e.message); } };
  main.querySelectorAll('[data-tr]').forEach((b) => b.onclick = () => transferAction(j.open.find((x) => x.id === b.dataset.tr), b.dataset.a));
  bindTransferExtras(main);
  const tp = document.createElement('div'); main.querySelector('.grid')?.before(tp); planCard(tp);
  const po = document.createElement('div'); tp.before(po); posOrdersCard(po);
}

export async function production(main) {
  const j = await api('/api/production');
  main.innerHTML = head(t('nav_production'), A('Record a batch: planned quantity, actual ingredients issued and actual output. Yield and waste follow from the numbers.', 'سجّل دفعة: الكمية المخططة والمكونات المصروفة فعليًا والناتج الفعلي. يُحسب المردود والهدر من الأرقام.')) + `
  <div class="card mobile-card"><h2>${A('Record a batch', 'تسجيل دفعة')}</h2><div class="grid"><label>${A('Recipe', 'الوصفة')}<select id="pr">${j.recipes.map((r) => `<option value="${r.id}">${esc(r.name_en)} (${num(r.current?.output_qty)} kg)</option>`).join('')}</select></label>
    <div class="row"><label>${A('Planned output (kg)', 'الناتج المخطط (كجم)')}<br><input type="number" id="pp" min="0" step="0.5" value="20"></label><label>${A('Actual output (kg)', 'الناتج الفعلي (كجم)')}<br><input type="number" id="po" min="0" step="0.5" value="19"></label></div>
    <div id="pin" class="grid"></div><button id="psave">${t('save')}</button></div></div>
  <div class="card" style="margin-top:14px"><h2>${A('Recent batches', 'الدفعات الأخيرة')}</h2><div class="scroll"><table><thead><tr><th>${t('date')}</th><th>${A('Recipe', 'الوصفة')}</th><th class="n">${A('Planned', 'المخطط')}</th><th class="n">${A('Output', 'الناتج')}</th><th class="n">${A('Yield', 'المردود')}</th></tr></thead><tbody>${j.batches.map((b) => `<tr><td>${esc(b.batch_date)}</td><td>${esc(j.recipes.find((r) => r.id === b.recipe_id)?.name_en || b.recipe_id)}</td><td class="n">${num(b.planned_qty)}</td><td class="n">${num(b.output_qty)}</td><td class="n">${pct(b.output_qty / b.planned_qty * 100)}</td></tr>`).join('')}</tbody></table></div></div>`;
  const draw = () => { const r = j.recipes.find((x) => x.id === $('#pr').value), k = Number($('#pp').value || 0) / (r.current?.output_qty || 1);
    $('#pin').innerHTML = `<h3>${A('Ingredients issued (defaults = recipe)', 'المكونات المصروفة (الافتراضي = الوصفة)')}</h3>` + r.current.lines.map((l) => `<label class="row">${esc(nm(j.items.find((i) => i.id === l.item_id)))} <input type="number" step="0.1" min="0" data-in="${l.item_id}" value="${Math.round(l.qty_base * k * 100) / 100}"></label>`).join(''); };
  $('#pr').onchange = draw; $('#pp').oninput = draw; draw();
  $('#psave').onclick = async () => { const actual = {}; main.querySelectorAll('[data-in]').forEach((i) => (actual[i.dataset.in] = Number(i.value)));
    try { const r = await api('/api/production', { body: { recipe_id: $('#pr').value, planned_qty: Number($('#pp').value), output_qty: Number($('#po').value), actual } }); toast(`${t('done')} · ${A('yield', 'المردود')} ${pct(r.yield_pct)}`); ctx.route(); } catch (e) { toast(e.message); } };
}

export async function waste(main) {
  const inv = await api(`/api/inventory?loc=${ctx.S.locations[0].id}`);
  main.innerHTML = head(t('nav_waste'), A('Recorded waste explains part of the variance. What is not recorded stays “unexplained”, never assumed to be waste.', 'الهدر المسجل يفسر جزءًا من الفرق. وما لا يُسجّل يبقى «غير مفسّر» ولا يُفترض أنه هدر.'), `<a href="#ai/voice"><button type="button">🎙 ${A('Say it instead', 'قلها بصوتك')}</button></a>`) + `
  <div class="card mobile-card"><div class="grid"><label>${t('location')} ${locSelect('wloc', ctx.S.locations[0].id, ['branch', 'kitchen', 'warehouse'])}</label>
    <label>${t('item')}<select id="witem">${inv.rows.map((r) => `<option value="${r.item_id}">${esc(nm(r))} (${esc(r.unit)})</option>`).join('')}</select></label>
    <label>${t('qty')}<br><input type="number" id="wq" min="0" step="0.1"></label>
    <label>${A('Reason', 'السبب')}<select id="wr">${[['spoilage', 'تلف'], ['preparation', 'تحضير'], ['over_production', 'إنتاج زائد'], ['returned', 'مرتجع من العميل'], ['other', 'أخرى']].map(([k, ar]) => `<option value="${k}">${A(k.replace('_', ' '), ar)}</option>`).join('')}</select></label>
    <button id="wsave">${t('save')}</button></div></div>`;
  $('#wsave').onclick = async () => { try { await api('/api/waste', { body: { location: $('#wloc').value, item_id: $('#witem').value, qty: Number($('#wq').value), reason: $('#wr').value } }); toast(t('done')); $('#wq').value = ''; } catch (e) { toast(e.message); } };
}

export async function purchasing(main) {
  const j = await api('/api/recommendations');
  main.innerHTML = head(t('nav_purchasing'), esc(j.note)) + `
  <div class="card"><div class="row" style="justify-content:space-between"><h2>${A('Draft recommendations', 'التوصيات المقترحة')}</h2><span class="small muted">${A('Daily cash limit for cash suppliers', 'حد السيولة اليومي لموردي النقد')}: ${money(j.cash_cap)}</span></div>
  <div class="scroll"><table><thead><tr><th></th><th>${t('item')}</th><th>${t('supplier')}</th><th class="n">${t('qty')}</th><th class="n">${t('value')}</th><th class="n">${A('Cover now → after (days)', 'التغطية الآن ← بعد (أيام)')}</th><th>${A('Why', 'السبب')}</th><th>${t('status')}</th></tr></thead><tbody>
  ${j.recommendations.map((r) => `<tr><td>${['draft', 'deferred_cash'].includes(r.status) && j.can_approve ? `<input type="checkbox" data-rec="${r.id}" ${r.status === 'draft' ? 'checked' : ''}>` : ''}</td><td><b>${esc(r.name_en)}</b><div class="small muted">${num(r.packs, 0)} × ${A('pack', 'عبوة')}</div></td><td>${esc(nm(j.suppliers.find((s) => s.id === r.supplier_id)))} ${pill(r.terms, r.terms === 'cash' ? 'warn' : 'blue')}</td><td class="n">${num(r.qty_base)} ${esc(r.unit)}<div class="small muted">${A('range', 'النطاق')} ${num(r.range[0], 0)}–${num(r.range[1], 0)}</div></td><td class="n">${money(r.value)}</td><td class="n">${num(r.cover_days_now, 1)} → ${num(r.cover_days_after, 1)}</td><td class="small">${esc(r.reason)}<details><summary>${A('Assumptions', 'الافتراضات')}</summary><ul>${r.assumptions.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></details></td><td>${statusPill(r.status)}${r.po_id ? `<div><span class="ref">${esc(r.po_id)}</span></div>` : ''}</td></tr>`).join('')}</tbody></table></div>
  ${j.can_approve ? `<div class="row" style="margin-top:10px"><label><input type="checkbox" id="override"> ${A('Approve above the cash limit (I confirm the cash is available)', 'اعتماد فوق حد السيولة (أؤكد توفر السيولة)')}</label><button id="rapprove">${A('Approve selected', 'اعتماد المحدد')}</button><button class="ghost" id="rreject">${A('Reject selected', 'رفض المحدد')}</button></div>` : `<p class="small muted">${A('Only procurement can approve.', 'الاعتماد للمشتريات فقط.')}</p>`}</div>
  <div class="card" style="margin-top:14px"><h2>${A('Approved purchase orders', 'أوامر الشراء المعتمدة')}</h2>${j.orders.length ? `<ul class="list">${j.orders.map((o) => `<li><span class="ref">${esc(o.id)}</span> ${esc(nm(j.suppliers.find((s) => s.id === o.supplier_id)))} · ${money(o.total)} · ${statusPill(o.status)} <span class="small muted">${A('approved by', 'اعتمدها')} ${esc(o.approved_by)} · ${A('not sent to the supplier (demo)', 'لم تُرسل للمورد (عرض)')}</span></li>`).join('')}</ul>` : empty()}</div>`;
  const decide = async (decision) => { const ids = [...main.querySelectorAll('[data-rec]:checked')].map((c) => c.dataset.rec); if (!ids.length) return toast(A('Select at least one', 'اختر واحدة على الأقل'));
    try { const r = await api('/api/recommendations/decide', { body: { ids, decision, override_cash: $('#override')?.checked } }); toast(decision === 'approve' ? `${A('Purchase orders', 'أوامر شراء')}: ${r.purchase_orders.join(', ')}` : t('done')); ctx.route(); } catch (e) { toast(e.message); } };
  if ($('#rapprove')) { $('#rapprove').onclick = () => decide('approve'); $('#rreject').onclick = () => decide('reject'); }
}

export async function recipes(main) {
  const j = await api('/api/recipes');
  main.innerHTML = head(t('nav_recipes'), `${A('Recipe coverage of net food sales', 'تغطية الوصفات لصافي المبيعات')}: <b>${pct(j.coverage.pct)}</b>${j.coverage.missing.length ? ` · ${A('without a recipe', 'بلا وصفة')}: ${j.coverage.missing.map((m) => `${esc(m.name_en)} (${money(m.net)})`).join(', ')}` : ''}`) + `
  ${j.can_edit ? `<div class="card"><h2>${A('Add a recipe version', 'إضافة إصدار وصفة')}</h2><p class="small muted">${A('Versions are effective-dated: the previous version ends the day before. Nothing is overwritten. Backdating a version changes past theoretical usage, so it is logged with a reason.', 'الإصدارات مؤرخة: ينتهي الإصدار السابق قبل يوم. لا يُستبدل شيء. التأريخ بأثر رجعي يغيّر الاستهلاك النظري السابق لذا يُسجّل مع السبب.')}</p>
    <div class="row"><label>${A('Menu item', 'صنف القائمة')}<select id="rm">${j.menu.map((m) => `<option value="${m.id}">${esc(nm(m))}</option>`).join('')}</select></label><label>${A('Effective from', 'يسري من')}<input type="date" id="rf" value="${ctx.S.period[0]}"></label><label>${A('Reason', 'السبب')}<input id="rn" size="30" placeholder="${A('e.g. party menu standard agreed with chef', 'مثال: معيار قائمة الحفلات المتفق عليه')}"></label></div>
    <div id="rl" class="grid" style="margin-top:8px"></div><div class="row" style="margin-top:8px"><button class="ghost small" id="radd">${t('add_line')}</button><button id="rsave">${t('save')}</button></div></div>` : ''}
  <div class="grid g2" style="margin-top:14px">${j.recipes.map((r) => `<div class="card"><div class="row" style="justify-content:space-between"><h3>${esc(r.menu ? nm(r.menu) : r.name_en)}</h3>${pill(r.kind, r.kind === 'prep' ? 'blue' : r.kind === 'event' ? 'warn' : '')}</div>
    ${r.versions.sort((a, b) => b.version - a.version).map((v) => `<div class="small"><b>v${v.version}</b> ${esc(v.effective_from)} → ${esc(v.effective_to || A('now', 'الآن'))} ${v.output_qty !== 1 ? `· ${A('makes', 'ينتج')} ${num(v.output_qty)} kg` : ''} ${v.note ? `· ${esc(v.note)}` : ''}<div class="muted">${v.lines.map((l) => `${esc(nm(j.items.find((i) => i.id === l.item_id)) || l.item_id)} ${num(l.qty_base, 3)}`).join(' · ')}</div></div>`).join('')}</div>`).join('')}</div>`;
  if (j.can_edit) {
    const opts = j.items.map((i) => `<option value="${i.id}">${esc(nm(i))} (${esc(i.base_unit)})</option>`).join('');
    const add = () => { const d = document.createElement('div'); d.className = 'row'; d.innerHTML = `<select class="ri">${opts}</select><input type="number" class="rq" min="0" step="0.001" placeholder="${A('qty per portion', 'الكمية للحصة')}">`; $('#rl').append(d); };
    add(); add(); $('#radd').onclick = add;
    $('#rsave').onclick = async () => { const lines = [...main.querySelectorAll('#rl .row')].map((r) => ({ item_id: $('.ri', r).value, qty: Number($('.rq', r).value) })).filter((l) => l.qty > 0);
      try { const r = await api('/api/recipes', { body: { menu_item_id: $('#rm').value, effective_from: $('#rf').value, note: $('#rn').value, lines } }); toast(`v${r.version} ${A('from', 'من')} ${r.effective_from}`); ctx.route(); } catch (e) { toast(e.message); } };
  }
}

export async function invoiceReview(main, id) {
  const j = await api(`/api/invoices/${id}`), inv = j.invoice, ex = j.extraction;
  const editable = inv.status === 'review' && can('invoice_review');
  const conf = (k) => ex?.[k] ? `<span class="conf">${Math.round(ex[k].confidence * 100)}%</span>` : '';
  const low = (k) => (ex?.[k] && ex[k].confidence < 0.5 ? 'lowconf' : '');
  const groups = { block: j.checks.filter((c) => c.severity === 'block'), warn: j.checks.filter((c) => c.severity === 'warn'), info: j.checks.filter((c) => c.severity === 'info') };
  const field = (k, label, type = 'text') => `<label>${label} ${conf(k === 'supplier_id' ? 'supplier_name' : k)}<input class="${low(k === 'supplier_id' ? 'supplier_name' : k)}" data-f="${k}" type="${type}" value="${esc(inv[k] ?? '')}" ${editable ? '' : 'disabled'} placeholder="${A('empty: unreadable', 'فارغ: غير مقروء')}"></label>`;
  main.innerHTML = head(`${t('review')} · ${inv.id}`, `${statusPill(inv.status)} · ${A('read by', 'قُرئت بواسطة')} <code>${esc(inv.adapter)}</code> · ${A('uploaded by', 'رفعها')} ${esc(inv.created_by)} ${inv.approved_by ? `· ${A('decided by', 'قرر')} ${esc(inv.approved_by)}` : ''}`, `<a href="#invoices">← ${t('nav_invoices')}</a>`) + `
  <div class="split"><div class="card doc"><h2>${A('Original document', 'المستند الأصلي')}</h2>${j.document ? (j.document.mime === 'application/pdf' ? `<a href="/api/documents/${j.document.id}" target="_blank" rel="noopener">${esc(j.document.name)}</a>` : `<img src="/api/documents/${j.document.id}" alt="${A('Invoice image', 'صورة الفاتورة')}">`) : ''}
    <p class="small muted">${A('Stored unchanged', 'محفوظ دون تعديل')} · ${A('hash', 'البصمة')} <span class="ref">${esc((j.document?.hash || '').slice(0, 16))}</span></p>${ex?.note ? `<p class="note">${esc(ex.note)}</p>` : ''}</div>
  <div class="grid">${(editable && j.po_candidates?.length) || inv.po_id ? `<div class="card"><h2>${A('Purchase order', 'أمر الشراء')}</h2>
    <p class="small muted">${A('Link the order this invoice is for: the goods already entered stock at the receipt, so approving adds the price only, and the invoice is checked against what was ordered and received.', 'اربط الأمر الخاص بهذه الفاتورة: دخلت البضاعة المخزون عند الاستلام، فيضيف الاعتماد السعر فقط، وتُطابق الفاتورة مع المطلوب والمستلم.')}</p>
    <label>${A('Order', 'الأمر')} <select data-f="po_id" ${editable ? '' : 'disabled'}><option value="">${A('Not linked to an order', 'غير مرتبطة بأمر')}</option>${[...(j.po_candidates || []), ...(inv.po_id && !(j.po_candidates || []).some((o) => o.id === inv.po_id) ? [{ id: inv.po_id, status: '', total: null, location_id: inv.location_id }] : [])].map((o) => `<option value="${esc(o.id)}" ${o.id === inv.po_id ? 'selected' : ''}>${esc(o.id)} · ${esc(locName(o.location_id))}${o.total != null ? ` · ${money(o.total)}` : ''}${o.status ? ` · ${esc(o.status.replace(/_/g, ' '))}` : ''}</option>`).join('')}</select></label></div>` : ''}<div class="card"><h2>${t('checks')}</h2>
    ${groups.block.length ? `<h3>${t('blocking')}</h3>${groups.block.map((c) => `<div class="check block">${esc(lang === 'ar' ? c.ar : c.en)}</div>`).join('')}` : inv.status === 'review' ? `<div class="check info">${A('No blocking checks. A person who did not upload it can approve it.', 'لا فحوصات مانعة. يمكن لشخص غير الرافع اعتمادها.')}</div>` : ''}
    ${groups.warn.length ? `<h3>${t('warnings')}</h3>${groups.warn.map((c) => `<div class="check warn">${esc(lang === 'ar' ? c.ar : c.en)}</div>`).join('')}` : ''}
    ${groups.info.map((c) => `<div class="check info">${esc(lang === 'ar' ? c.ar : c.en)}</div>`).join('')}
    ${inv.status === 'review' && can('invoice_approve') ? `<div class="row" style="margin-top:10px"><button id="iapprove" ${groups.block.length ? 'disabled' : ''}>${t('approve')}</button><button class="ghost" id="ireject">${t('reject')}</button>${inv.created_by === ctx.S.user.id ? `<span class="small muted">${A('You uploaded it: someone else must approve.', 'أنت من رفعها: يجب أن يعتمدها شخص آخر.')}</span>` : ''}</div>` : ''}</div>
  <div class="card"><h2>${A('Header', 'الترويسة')}</h2><div class="fields">
    <label>${t('supplier')} ${conf('supplier_name')}<select data-f="supplier_id" ${editable ? '' : 'disabled'} class="${low('supplier_name')}"><option value="">${A('— not recognised —', '— غير معروف —')} ${esc(inv.supplier_raw || '')}</option>${j.suppliers.map((s) => `<option value="${s.id}" ${s.id === inv.supplier_id ? 'selected' : ''}>${esc(nm(s))}</option>`).join('')}</select></label>
    ${field('invoice_no', t('invoice_no'))}${field('invoice_date', t('date'), 'date')}<label>${t('location')}<input value="${esc(locName(inv.location_id))}" disabled></label>${field('subtotal', t('subtotal'), 'number')}${field('vat', t('vat'), 'number')}${field('total', t('total'), 'number')}</div></div></div></div>
  <div class="card" style="margin-top:14px"><h2>${A('Lines', 'الأسطر')}</h2><div class="scroll"><table><thead><tr><th>#</th><th>${A('As written', 'كما كُتب')}</th><th class="n">${t('qty')}</th><th>${t('unit')}</th><th class="n">${A('Unit price', 'سعر الوحدة')}</th><th class="n">${A('Line total', 'إجمالي السطر')}</th><th>${t('item')}</th><th class="n">${t('confidence')}</th><th></th></tr></thead><tbody>
    ${inv.lines.map((l) => { const ex2 = (l.flags || []).includes('excluded'); return `<tr style="${ex2 ? 'opacity:.5;text-decoration:line-through' : ''}"><td>${l.line_no}</td><td>${esc(l.source_desc || '—')}</td>
      ${['qty', 'unit', 'unit_price', 'line_total'].map((k) => `<td class="${k === 'unit' ? '' : 'n'}">${editable && !ex2 ? `<input data-l="${l.line_no}" data-k="${k}" ${k === 'unit' ? 'size="5"' : 'type="number" step="0.01" style="width:90px"'} value="${esc(l[k] ?? '')}" class="${l[k] == null ? 'lowconf' : ''}">` : esc(l[k] ?? '—')}</td>`).join('')}
      <td>${l.item_id ? `<span class="ref">${esc(l.item_id)}</span> ×${num(l.factor)} ${(l.flags || []).includes('suggested_mapping') ? pill(`${A('suggested', 'مقترح')} ${Math.round((l.match_score || 0) * 100)}%`, 'warn') : ''}` : pill(A('not mapped', 'غير مربوط'), 'bad')}</td><td class="n">${Math.round((l.confidence || 0) * 100)}%</td>
      <td>${editable ? `${!ex2 ? `<button class="small ghost" data-map="${l.line_no}">${t('map_item')}</button>` : ''} <button class="small ghost" data-ex="${l.line_no}" data-v="${ex2 ? 0 : 1}">${ex2 ? t('include') : t('exclude')}</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="small muted">${A('Every change is recorded with the value before and after.', 'كل تعديل يُسجّل بقيمته قبل وبعد.')} ${j.actions.length} ${A('review actions so far.', 'إجراء مراجعة حتى الآن.')}</p></div>`;
  const send = async (b) => { try { await api(`/api/invoices/${inv.id}/edit`, { body: { ...b, version: inv.version } }); await invoiceReview(main, id); } catch (e) { toast(e.message); } };
  main.querySelectorAll('[data-f]').forEach((i) => i.onchange = () => send({ field: i.dataset.f, value: i.type === 'number' ? (i.value === '' ? '' : Number(i.value)) : i.value }));
  main.querySelectorAll('[data-l]').forEach((i) => i.onchange = () => send({ line_no: Number(i.dataset.l), set: { [i.dataset.k]: i.dataset.k === 'unit' ? i.value : i.value === '' ? '' : Number(i.value) } }));
  main.querySelectorAll('[data-ex]').forEach((b) => b.onclick = () => send({ line_no: Number(b.dataset.ex), exclude: b.dataset.v === '1' }));
  main.querySelectorAll('[data-map]').forEach((b) => b.onclick = () => {
    const l = inv.lines.find((x) => x.line_no === Number(b.dataset.map));
    drawer(`<h2>${t('map_item')}: “${esc(l.source_desc || '')}”</h2><div class="grid"><label>${t('item')}<select id="mi">${j.items.map((i) => `<option value="${i.id}" ${i.id === l.item_id ? 'selected' : ''}>${esc(nm(i))} (${esc(i.unit)})</option>`).join('')}</select></label>
      <label>${t('factor')} (${A('one', 'كل')} “${esc(l.unit || '?')}” = ? )<input type="number" id="mf" min="0" step="0.01" value="${l.factor || 1}"></label><label><input type="checkbox" id="mr" checked> ${t('remember')}</label><button id="mok">${t('confirm')}</button></div>`);
    $('#mok').onclick = async () => { closeDrawer(); await send({ line_no: l.line_no, map: { item_id: $('#mi').value, factor: Number($('#mf').value), remember: $('#mr').checked } }); };
  });
  if ($('#iapprove')) {
    $('#iapprove').onclick = async () => { try { const r = await api(`/api/invoices/${inv.id}/approve`, { body: { version: inv.version } }); toast(`${t('done')} · ${r.posted} ${A('stock movements posted', 'حركات مخزون مرحّلة')}${r.alerts.length ? ` · ${r.alerts.length} ${A('price alert', 'تنبيه سعر')}` : ''}`); await invoiceReview(main, id); } catch (e) { toast(e.message); } };
    $('#ireject').onclick = async () => { const reason = prompt(A('Reason for rejecting?', 'سبب الرفض؟')); if (reason == null) return; try { await api(`/api/invoices/${inv.id}/reject`, { body: { reason, version: inv.version } }); toast(t('done')); await invoiceReview(main, id); } catch (e) { toast(e.message); } };
  }
}
