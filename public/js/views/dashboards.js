// @ts-check
// Overview, morning brief, cost variance, reports and break-even, anomalies.
import { lang, money, nm, num, pct, t } from '../i18n.js';
import { $, A, api, can, ctx, date, empty, esc, finalityBanner, head, locName, locSelect, pill, statusPill, table, toast } from '../core.js';
import { bindLines, confPill, costBars, driversHtml, gapPill, gapsHtml, r0btn } from './parts.js';
import { historyCard } from './plan.js';

export async function overview(main, args = []) {
  const o = await api(`/api/overview${args[0] ? `?brand=${encodeURIComponent(args[0])}` : ''}`);
  const k = o.kpis;
  main.innerHTML = head(t('nav_overview'), `${t('period')}: ${o.period[0]} → ${o.period[1]} · ${ctx.S.platform?.data_source === 'tenant' ? A('company data', 'بيانات الشركة') : A('fictional demo group', 'مجموعة تجريبية وهمية')}`) + `
  ${finalityBanner(o.finality)}${o.brands?.length > 1 ? `<div class="row" style="margin:10px 0"><label>${A('Brand', 'العلامة')} <select id="ov-brand"><option value="">${A('All brands', 'كل العلامات')}</option>${o.brands.map((b) => `<option value="${esc(b.id)}" ${b.id === o.brand ? 'selected' : ''}>${esc(nm(b))}</option>`).join('')}</select></label></div>` : ''}
  <div class="grid g4" style="margin-top:10px">
    <div class="card kpi"><div class="l">${t('group')} · ${t('actual')}</div><div class="v">${pct(o.group.actual_pct)}</div><div class="s">${t('theoretical')} ${pct(o.group.theo_pct)} · ${t('variance')} ${money(o.group.variance_value)}</div></div>
    <div class="card kpi"><div class="l">${t('net_sales')}</div><div class="v">${money(o.group.net_sales)}</div><div class="s">${o.branches.length} ${A('branch(es), 28 days', 'فرع، 28 يومًا')}</div></div>
    <div class="card kpi"><div class="l">${A('Receipts confirmed within 24 h', 'استلامات مؤكدة خلال 24 ساعة')}</div><div class="v">${pct(k.confirmation.within_24h_pct)}</div><div class="s">${A('median', 'الوسيط')} ${num(k.confirmation.median_h, 1)} h · ${k.overdue_transfers} ${t('overdue').toLowerCase()}</div></div>
    <div class="card kpi"><div class="l">${A('Recipe coverage of sales', 'تغطية الوصفات للمبيعات')}</div><div class="v">${pct(k.recipe_coverage_pct)}</div><div class="s">${k.duplicate_proposals} ${A('possible duplicate items', 'أصناف مكررة محتملة')} · ${k.invoices_in_review} ${A('invoices in review', 'فواتير قيد المراجعة')}</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">${o.branches.map((b) => `<div class="card"><div class="row" style="justify-content:space-between"><h2>${esc(locName(b.location))}</h2><div class="row">${gapPill(b.gap_to_target_pts)}${confPill(b.confidence)}</div></div>
    ${costBars(b)}<h3 style="margin-top:10px">${t('drivers')}</h3>${driversHtml(b.top, b.location)}
    <div class="row" style="margin-top:8px"><a href="#variance/${b.location}">${A('Open the variance explorer →', 'افتح مستكشف الفروقات ←')}</a></div></div>`).join('')}</div>
  <div class="grid g2" style="margin-top:14px">
    ${o.kitchen ? `<div class="card"><h2>${t('kitchen')}</h2><p class="small muted">${A('Raw ingredients used above what the kitchen recipes need for what was produced (yield).', 'المكونات الخام المستخدمة فوق حاجة وصفات المطبخ للإنتاج (المردود).')}</p><p>${t('variance')}: <b>${money(o.kitchen.variance_value)}</b></p>${driversHtml(o.kitchen.top, o.kitchen.location)}</div>` : ''}
    <div class="card"><h2>${A('Alerts', 'التنبيهات')}</h2>${o.alerts.length ? `<ul class="list">${o.alerts.map((a) => `<li>${pill(a.severity, a.severity === 'high' ? 'bad' : 'warn')} ${esc(a.kind.replace('_', ' '))}: ${esc(a.item_id || '')} ${a.detail?.pct ? `${a.detail.pct > 0 ? '+' : ''}${num(a.detail.pct, 1)}% · ${money(a.detail.monthly)}/${A('month', 'شهر')}` : ''}</li>`).join('')}</ul>` : `<p class="muted">${A('No new alerts in this copy yet. Approve the sample poultry invoice to see one.', 'لا تنبيهات جديدة بعد. اعتمد فاتورة الدواجن النموذجية لترى تنبيهًا.')}</p>`}
    <p class="small muted" style="margin-top:10px">${esc(o.group.note)} ${esc(o.valuation)}.</p></div>
  </div>`;
  if (o.brands?.length > 1) main.insertAdjacentHTML('beforeend', `<div class="card" style="margin-top:14px"><h2>${A('By brand', 'حسب العلامة')}</h2><div class="scroll"><table><thead><tr><th>${A('Brand', 'العلامة')}</th><th class="n">${A('Branches', 'الفروع')}</th><th class="n">${t('net_sales')}</th><th class="n">${t('actual')}</th><th class="n">${t('theoretical')}</th><th class="n">${t('variance')}</th></tr></thead><tbody>${o.brands.map((b) => `<tr><td>${esc(nm(b))}</td><td class="n">${b.branches}</td><td class="n">${money(b.net_sales)}</td><td class="n">${pct(b.actual_pct)}</td><td class="n">${pct(b.theo_pct)}</td><td class="n">${money(b.variance_value)}</td></tr>`).join('')}</tbody></table></div></div>`);
  $('#ov-brand')?.addEventListener('change', (e) => { location.hash = e.target.value ? `overview/${e.target.value}` : 'overview'; });
  bindLines(main);
}

export async function brief(main) {
  const mine = ctx.S.locations.filter((l) => l.kind === 'branch');
  const sel = location.hash.split('/')[1] || mine[0]?.id;
  const b = await api(`/api/brief?loc=${sel || ''}`);
  main.innerHTML = head(`${t('nav_brief')} · ${locName(b.location)}`, esc(lang === 'ar' ? b.note_ar : b.note), mine.length > 1 ? locSelect('bloc', b.location, ['branch']) : '') + `
  <div class="grid g3">
    <div class="card kpi"><div class="l">${A('Yesterday', 'أمس')} (${b.yesterday.date}) · ${t('net_sales')}</div><div class="v">${money(b.yesterday.net_sales)}</div><div class="s">${num(b.yesterday.covers, 0)} ${A('items sold', 'صنف مباع')}</div></div>
    <div class="card kpi"><div class="l">${A('Yesterday · expected food cost', 'أمس · تكلفة الطعام المتوقعة')}</div><div class="v">${pct(b.yesterday.theo_pct)}</div><div class="s">${money(b.yesterday.theo_cost)} ${A('from recipes', 'حسب الوصفات')}</div></div>
    <div class="card kpi"><div class="l">${t('period')} ${b.period.from} → ${b.period.to}</div><div class="v">${pct(b.period.actual_pct)}</div><div class="s">${t('target')} ${pct(b.period.target_pct)} ${gapPill(b.period.gap_to_target_pts)} ${confPill(b.period.confidence)}</div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>${A('Do today', 'مهام اليوم')}</h2>${b.actions.length ? `<ul class="list">${b.actions.map((a) => `<li><a href="#${a.view}">${esc(lang === 'ar' ? a.ar : a.en)}</a></li>`).join('')}</ul>` : `<p class="muted">${A('Nothing waiting for you.', 'لا شيء بانتظارك.')}</p>`}
      ${b.to_receive.length ? `<h3 style="margin-top:12px">${A('Arriving / in transit', 'في الطريق')}</h3><ul class="list">${b.to_receive.map((x) => `<li><b>${esc(x.code)}</b> ${A('from', 'من')} ${esc(locName(x.from))} · ${statusPill(x.status)} · ${x.lines} ${A('lines', 'أسطر')}</li>`).join('')}</ul>` : ''}</div>
    <div class="card"><h2>${t('drivers')} (${t('period')})</h2>${driversHtml(b.drivers, b.location)}</div>
  </div>
  <div class="card" style="margin-top:14px"><h2>${t('gaps')}</h2>${gapsHtml(b.gaps)}</div>`;
  const s = $('#bloc'); if (s) s.onchange = () => (location.hash = `brief/${s.value}`);
  bindLines(main);
  const extra = document.createElement('div'); extra.className = 'grid g2'; extra.style.marginTop = '14px';
  extra.innerHTML = `<div class="card"><h2>${A('Message for the manager', 'رسالة لمدير الفرع')}</h2><div id="b-msg" class="muted">${t('loading')}</div><a href="#ai/message" class="small">${A('More options →', 'خيارات أكثر ←')}</a></div><div class="card"><h2>${A('Use before expiry', 'استخدم قبل الانتهاء')}</h2><div id="b-exp" class="muted">${t('loading')}</div></div>`;
  main.append(extra);
  api(`/api/ai/brief-message?loc=${b.location}&lang=${lang}`).then((m) => ($('#b-msg').outerHTML = `<pre class="note" dir="auto" style="white-space:pre-wrap;font:inherit">${esc(m.text)}</pre>`)).catch((e) => ($('#b-msg').textContent = e.message));
  api(`/api/ai/expiry?loc=${b.location}`).then((x) => ($('#b-exp').outerHTML = x.flags.length ? `<ul class="list">${x.flags.map((f) => `<li>${esc(nm(f))}: ${num(f.surplus)} ${esc(f.unit)} ${A('surplus', 'فائض')}, ${f.days_left} ${A('day(s) left', 'يوم متبقٍ')}${f.dishes[0] ? ` · ${A('special', 'عرض')}: ${esc(f.dishes[0].name_en)}` : ''}</li>`).join('')}</ul>` : `<p class="muted">${A('Nothing at risk.', 'لا شيء معرض للانتهاء.')}</p>`)).catch(() => {});
}

export async function variance(main, args) {
  const l = args[0] || ctx.S.locations.find((x) => x.kind === 'branch')?.id || ctx.S.locations[0].id;
  let j = await api(`/api/cost?loc=${l}`);
  const closes = j.closes || [], pc = closes.find((c) => c.id === args[1]);
  if (pc) j = await api(`/api/cost?loc=${l}&from=${pc.period_from}&to=${pc.period_to}`);
  const r = j.run, T = r.totals;
  const isBranch = r.kind === 'branch';
  const periodSel = closes.length ? `<select id="vper" aria-label="${A('Period', 'الفترة')}"><option value="">${A('Current period (provisional)', 'الفترة الحالية (مؤقتة)')}</option>${closes.map((c) => `<option value="${c.id}" ${c.id === pc?.id ? 'selected' : ''}>${c.period_from} → ${c.period_to} (${A('final', 'نهائي')})</option>`).join('')}</select>` : '';
  main.innerHTML = head(`${t('nav_variance')} · ${esc(j.name)}`, `${t('period')} ${r.period_from} → ${r.period_to} · ${A('engine', 'المحرك')} ${esc(r.engine_version)}`, `${locSelect('vloc', l)}${periodSel}${r0btn(l)}<a class="ghost" href="/api/export/cost.csv?loc=${l}"><button class="ghost" type="button">${t('export_csv')}</button></a>`) + `
  <div class="grid g4">
    <div class="card kpi"><div class="l">${t('actual')}</div><div class="v">${isBranch ? pct(T.actual_pct) : money(T.actual_value)}</div><div class="s">${money(T.actual_value)}</div></div>
    <div class="card kpi"><div class="l">${t('theoretical')}</div><div class="v">${isBranch ? pct(T.theo_pct) : money(T.theo_value)}</div><div class="s">${money(T.theo_value)}</div></div>
    <div class="card kpi"><div class="l">${t('variance')}</div><div class="v">${isBranch ? `${num(T.variance_pts, 2)} ${t('pts')}` : money(T.variance_value)}</div><div class="s">${t('waste')} ${money(T.waste_value)} · ${t('unexplained')} ${money(T.unexplained_value)}</div></div>
    <div class="card kpi"><div class="l">${isBranch ? t('gap_to_target') : t('confidence')}</div><div class="v">${isBranch ? gapPill(T.gap_to_target_pts) : ''}</div><div class="s">${confPill(r.confidence)}</div></div>
  </div>
  ${isBranch && T.gap_to_target_pts != null ? `<div class="card" style="margin-top:14px"><h2>${A('Where the gap to target comes from', 'مصدر الفرق عن المستهدف')}</h2>
    <table><tbody><tr><td>${A('Recipes and prices themselves (theoretical − target)', 'الوصفات والأسعار نفسها (النظري − المستهدف)')}</td><td class="n">${num(T.theo_pct - T.target_pct, 2)} ${t('pts')}</td></tr>
    <tr><td>${A('Usage above the recipes (actual − theoretical)', 'استهلاك فوق الوصفات (الفعلي − النظري)')}</td><td class="n">${num(T.variance_pts, 2)} ${t('pts')}</td></tr>
    <tr><td class="small muted">${A('of which: price changes in the period moved theoretical cost by', 'منها: تغيّر الأسعار خلال الفترة حرّك التكلفة النظرية بمقدار')}</td><td class="n small">${num(T.price_effect_pts, 2)} ${t('pts')}</td></tr>
    <tr><td><b>${t('gap_to_target')}</b></td><td class="n"><b>${num(T.gap_to_target_pts, 2)} ${t('pts')}</b></td></tr></tbody></table></div>` : ''}
  <div class="card" style="margin-top:14px"><h2>${t('drivers')}</h2><p class="small muted">${A('Click a line for its source records.', 'اضغط على سطر لعرض سجلاته المصدرية.')}</p>${driversHtml(j.drivers, l)}</div>
  <div class="grid g2" style="margin-top:14px"><div class="card"><h2>${t('gaps')}</h2>${gapsHtml(r.gaps)}</div>
    <div class="card"><h2>${t('method')}</h2><p class="small"><b>${A('Valuation', 'التقييم')}:</b> ${esc(r.method.label)}</p><ul class="small">${r.method.formulas.map((f) => `<li>${esc(f)}</li>`).join('')}</ul><h3>${A('Treatments', 'المعالجات')}</h3><ul class="small">${r.method.treatments.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
    <p class="small muted">${A('Lineage', 'المصادر')}: ${t('opening')} <span class="ref">${esc(r.lineage.opening_count)}</span> ${t('closing')} <span class="ref">${esc(r.lineage.closing_count)}</span> · ${r.lineage.movements} ${A('movements', 'حركة')} · ${r.lineage.sales_lines} ${A('sales lines', 'سطر مبيعات')} · ${r.lineage.batches} ${A('batches', 'دفعة')}</p></div></div>
  ${j.break_even ? `<div class="card" style="margin-top:14px"><h2>${A('Monthly break-even', 'نقطة التعادل الشهرية')}</h2>${j.break_even.available ? `<p>${money(j.break_even.break_even_monthly)} · ${A('current run-rate', 'المعدل الحالي')} ${money(j.break_even.current_monthly_run_rate)} (${num(j.break_even.headroom_pct, 1)}%)</p>` : `<p>${A('Not shown, because these inputs are missing:', 'غير معروضة لأن هذه المدخلات مفقودة:')}</p><ul>${j.break_even.missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul><p class="small muted">${A('Finance enters them in Settings & policy.', 'يدخلها قسم المالية في الإعدادات والسياسات.')}</p>`}</div>` : ''}
  <div class="card" style="margin-top:14px"><h2>${A('All lines', 'كل الأسطر')}</h2><div class="scroll"><table><thead><tr><th>${t('item')}</th><th class="n">${t('opening')}</th><th class="n">${t('receipts')}</th><th class="n">${t('transfers_in')}</th><th class="n">${t('production_out')}</th><th class="n">${t('transfers_out')}</th><th class="n">${t('closing')}</th><th class="n">${t('actual')}</th><th class="n">${t('theoretical')}</th><th class="n">${t('variance')}</th></tr></thead><tbody>
    ${r.lines.map((x) => `<tr class="click" data-line="${esc(x.item_id)}" data-loc="${l}"><td>${esc(nm(x))}${x.food ? '' : ` ${pill(A('non-food', 'غير غذائي'))}`}</td><td class="n">${num(x.opening, 2)}</td><td class="n">${num(x.receipts, 2)}</td><td class="n">${num(x.transfers_in, 2)}</td><td class="n">${num(x.production_out, 2)}</td><td class="n">${num(x.transfers_out, 2)}</td><td class="n">${num(x.closing, 2)}</td><td class="n">${num(x.actual_qty, 2)}</td><td class="n">${num(x.theo_qty, 2)}</td><td class="n">${money(x.variance_value)}</td></tr>`).join('')}</tbody></table></div></div>`;
  $('#vloc').onchange = (e) => (location.hash = `variance/${e.target.value}${pc ? `/${pc.id}` : ''}`);
  $('#vper')?.addEventListener('change', (e) => { location.hash = `variance/${l}${e.target.value ? `/${e.target.value}` : ''}`; });
  main.querySelector('.head')?.insertAdjacentHTML('afterend', finalityBanner(j.finality));
  bindLines(main);
}

export async function reports(main) {
  const o = await api('/api/overview');
  main.innerHTML = head(t('nav_reports'), A('Monthly scorecard and pilot KPIs. Break-even needs inputs only finance can approve.', 'بطاقة الأداء الشهرية ومؤشرات التجربة. نقطة التعادل تحتاج مدخلات يعتمدها قسم المالية.')) + `
  <div class="card"><h2>${A('Branch scorecard', 'بطاقة أداء الفروع')}</h2><div class="scroll"><table><thead><tr><th>${t('location')}</th><th class="n">${t('net_sales')}</th><th class="n">${t('actual')}</th><th class="n">${t('theoretical')}</th><th class="n">${t('target')}</th><th class="n">${t('gap_to_target')}</th><th class="n">${t('waste')}</th><th class="n">${t('unexplained')}</th><th>${t('confidence')}</th><th></th></tr></thead><tbody>
  ${o.branches.map((b) => `<tr><td>${esc(locName(b.location))}</td><td class="n">${money(b.net_sales)}</td><td class="n">${pct(b.actual_pct)}</td><td class="n">${pct(b.theo_pct)}</td><td class="n">${pct(b.target_pct)}</td><td class="n">${gapPill(b.gap_to_target_pts)}</td><td class="n">${money(b.waste_value)}</td><td class="n">${money(b.unexplained_value)}</td><td>${confPill(b.confidence)}</td><td><a href="/api/export/cost.csv?loc=${b.location}">CSV</a></td></tr>`).join('')}</tbody></table></div></div>
  <div class="card" style="margin-top:14px"><h2>${A('Pilot KPI baseline (from this demo data)', 'خط الأساس لمؤشرات التجربة (من بيانات العرض)')}</h2><table><tbody>
    <tr><td>${A('Receipts confirmed within 24 hours', 'الاستلامات المؤكدة خلال 24 ساعة')}</td><td class="n">${pct(o.kpis.confirmation.within_24h_pct)}</td></tr>
    <tr><td>${A('Median hours from dispatch to confirmation', 'الوسيط بالساعات من الإرسال إلى التأكيد')}</td><td class="n">${num(o.kpis.confirmation.median_h, 1)}</td></tr>
    <tr><td>${A('Recipe coverage of net food sales', 'تغطية الوصفات لصافي المبيعات')}</td><td class="n">${pct(o.kpis.recipe_coverage_pct)}</td></tr>
    <tr><td>${A('Active raw item codes', 'أكواد الأصناف الخام النشطة')}</td><td class="n">${o.kpis.active_items}</td></tr>
    <tr><td>${A('Possible duplicate items', 'أصناف مكررة محتملة')}</td><td class="n">${o.kpis.duplicate_proposals}</td></tr></tbody></table>
    <p class="small muted">${A('In a real pilot these are measured in week 1–2 from the client’s own data, and targets are agreed after that.', 'في التجربة الفعلية تُقاس هذه في الأسبوع 1–2 من بيانات العميل وتُتفق الأهداف بعدها.')}</p></div>
  <div class="card" style="margin-top:14px"><h2>${t('templates')}</h2><p class="small muted">${A('The POS may not have an API: CSV import is the guaranteed fallback. Rows are validated and previewed before anything is saved.', 'قد لا يوفر نظام نقاط البيع واجهة برمجية: استيراد CSV بديل مضمون. تُتحقق الأسطر وتُعرض قبل الحفظ.')}</p>
    <div class="row">${['pos_sales.csv', 'items.csv', 'supplier_items.csv', 'recipes.csv', 'opening_counts.csv'].map((f) => `<a href="/api/templates/${f}">${f}</a>`).join(' · ')}</div>
    ${can('policy_edit') ? `<h3 style="margin-top:12px">${A('Import POS sales (CSV)', 'استيراد مبيعات نقاط البيع (CSV)')}</h3><textarea id="csv" rows="4" style="width:100%" placeholder="sale_date,location_id,menu_item_id,qty,gross,discount,vat,net,flag"></textarea><div class="row"><button class="ghost" id="cprev">${A('Validate', 'تحقق')}</button><button id="ccommit">${A('Import', 'استيراد')}</button></div><div id="cres" class="small"></div>` : ''}</div>`;
  const run = async (commit) => { try { const r = await api('/api/import/pos', { body: { csv: $('#csv').value, commit } }); $('#cres').innerHTML = r.committed ? `${t('done')}: ${r.rows}` : `${A('Valid rows', 'أسطر صحيحة')}: ${r.valid}${r.errors.length ? `<ul>${r.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}`; } catch (e) { toast(e.message); } };
  if ($('#cprev')) { $('#cprev').onclick = () => run(false); $('#ccommit').onclick = () => run(true); }
  const hc = document.createElement('div'); main.querySelector('.card')?.after(hc); historyCard(hc);
}

export async function anomalies(main) {
  const j = await api('/api/anomalies');
  main.innerHTML = head(t('nav_anomalies'), A('Fixed thresholds on the records. Each item shows its evidence; causes are possibilities to check, not findings.', 'حدود ثابتة على السجلات. لكل بند أدلته؛ والأسباب احتمالات للتحقق وليست نتائج.')) +
    `<div class="card">${j.anomalies.length ? `<ul class="list">${j.anomalies.map((a) => `<li><div class="row" style="justify-content:space-between"><b>${esc(a.title)}</b><div class="row">${pill(a.kind.replace(/_/g, ' '), 'blue')}${pill(t(a.severity), a.severity === 'high' ? 'bad' : a.severity === 'medium' ? 'warn' : '')}</div></div><ul class="small">${a.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul><div class="small muted">${esc(a.note)}</div>${a.refs.length ? `<div>${a.refs.map((r) => `<span class="ref">${esc(r)}</span>`).join('')}</div>` : ''}</li>`).join('')}</ul>` : empty()}</div>`;
}
