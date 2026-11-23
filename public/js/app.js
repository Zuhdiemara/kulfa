// @ts-check
// Kulfa demo front end: plain modules, no build step. Every action calls the API, which checks roles on the server.
import { lang, money, nm, num, pct, setLang, t } from './i18n.js';
import { icon } from './icons.js';
import { closeView } from './views/close.js';
import { ordersView } from './views/orders.js';
import { returnsView, suppliersView } from './views/suppliers.js';
import { peopleView } from './views/people.js';
import { serviceView } from './views/service.js';
import { backtestPanel, whatIfPanel } from './views/insights.js';
import { applyTheme, cycleTheme, themeName } from './theme.js';
import { $, A, api, barsCard, can, closeDrawer, ctx, date, drawer, empty, esc, finalityBanner, flushQueue, head, hijriOn, locName, locSelect, pill, queued, sar, setHijri, statusPill, table, toast } from './core.js';

let S = null; // session
let activeViewController = null;
/** @type {any} */ let dialogReturnFocus = null; // the command palette's focus return

$('#drawer-x').onclick = closeDrawer;
$('#drawer').onclick = (e) => { if (e.target.id === 'drawer') closeDrawer(); };
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeDrawer(); closePalette(); }
  if (e.key === 'Tab' && !$('#drawer').hidden) {
    const focusable = [...$('#drawer').querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && !x.hidden);
    if (focusable.length) { const first = focusable[0], last = focusable.at(-1); if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('.cmdk') ? closePalette() : openPalette(); }
});
const confPill = (c) => pill(`${t('confidence')}: ${t(c)}`, c === 'high' ? 'good' : c === 'medium' ? 'warn' : 'bad');
const gapPill = (g) => (g == null ? pill('—') : pill(`${g >= 0 ? '+' : ''}${num(g, 1)} ${t('pts')}`, g > 0.5 ? 'bad' : g < -0.5 ? 'good' : 'warn'));

// --- Navigation -------------------------------------------------------------------------------------------------------
/** @type {any[]} */
const NAV = [
  ['inbox', () => true], ['brief', () => S.user.role !== 'driver' && S.user.role !== 'admin'],
  ['sep_perf'],
  ['overview', () => can('view_group')], ['variance', () => !['driver', 'receiver', 'admin'].includes(S.user.role)], ['profit', () => can('view_group') || S.user.role === 'branch_manager'],
  ['reports', () => can('view_group')], ['anomalies', () => can('view_group') || S.user.role === 'branch_manager'],
  ['sep_supply'],
  ['invoices', () => can('invoice_upload') || can('invoice_approve')], ['orders', () => can('recommend_view') || can('po_create') || can('po_receive')], ['purchasing', () => can('recommend_view')],
  ['suppliers', () => can('supplier_edit') || can('view_group') || can('recommend_view')], ['returns', () => can('return_create') || can('return_approve') || can('payment_record')],
  ['transfers', () => ['transfer_request', 'transfer_approve', 'transfer_allocate', 'transfer_dispatch', 'transfer_receive'].some(can)],
  ['sep_stock'],
  ['inventory', () => S.user.role !== 'driver'], ['production', () => can('production_record')], ['waste', () => can('waste_log')], ['recipes', () => can('view_group') || can('production_record')], ['master', () => can('mapping_edit') || can('view_group')],
  ['sep_finance'],
  ['close', () => can('view_group') || can('period_close')],
  ['sep_ai'],
  ['assistant', () => can('assistant')], ['ai', () => can('view_group') || can('policy_edit')],
  ['sep_admin'],
  ['people', () => can('user_admin')], ['settings', () => can('policy_edit') || can('view_group')], ['platform', () => can('view_group') || can('policy_edit')], ['service', () => can('view_group') || can('policy_edit') || can('user_admin')], ['audit', () => can('audit_view')],
];
const HOME = { ceo: 'overview', cost_controller: 'inbox', procurement: 'inbox', warehouse: 'inbox', branch_manager: 'inbox', receiver: 'inbox', driver: 'inbox', kitchen: 'inbox', admin: 'settings' };
function renderNav(cur) {
  const groups = { sep_perf: A('Performance', 'الأداء'), sep_supply: A('Supply chain', 'سلسلة الإمداد'), sep_stock: A('Stock & kitchen', 'المخزون والمطبخ'), sep_finance: A('Finance', 'المالية'), sep_ai: A('AI', 'الذكاء الاصطناعي'), sep_admin: A('Administration', 'الإدارة') };
  // A group heading shows only when at least one of its screens is visible to this role.
  const visible = []; let sep = null;
  for (const e of NAV) { if (e[0].startsWith('sep_')) sep = e; else if (e[1]()) { if (sep) { visible.push(sep); sep = null; } visible.push(e); } }
  $('#nav').innerHTML = visible.map(([k, ok]) => k.startsWith('sep_') ? `<div class="sep">${groups[k]}</div>` : ok() ? `<a href="#${k}" class="${k === cur ? 'on' : ''}"${k === cur ? ' aria-current="page"' : ''}>${icon(k)}<span>${t('nav_' + k)}</span>${k === 'inbox' && INBOX.open ? ` <span class="pill warn">${INBOX.open}</span>` : ''}</a>` : '').join('');
  $('#mobile-nav').innerHTML = NAV.filter(([k, ok]) => !k.startsWith('sep_') && ok()).map(([k]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(t('nav_' + k))}${k === 'inbox' && INBOX.open ? ` (${INBOX.open})` : ''}</option>`).join('');
}
function chrome() {
  $('#banner').textContent = t('demo_banner'); $('#brand-tag').textContent = t('tagline'); $('#brand-name').textContent = t('brand'); $('#mobile-nav-label').textContent = A('Screen', 'الشاشة');
  $('#who-label').textContent = t('signed_in_as'); $('#reset').textContent = t('reset'); $('#lang').innerHTML = `${icon('globe')}<span>${lang === 'ar' ? 'English' : 'العربية'}</span>`; $('#reset').innerHTML = `${icon('reset')}<span>${esc(t('reset'))}</span>`;
  if (!$('#theme')) {
    const right = $('.top-right'), mk = (/** @type {string} */ id) => { const b = document.createElement('button'); b.id = id; b.type = 'button'; b.className = 'ghost'; right.insertBefore(b, $('#lang')); return b; };
    const q = document.createElement('span'); q.id = 'queue'; q.className = 'pill warn'; q.hidden = true; q.setAttribute('role', 'status'); right.insertBefore(q, right.firstChild);
    mk('hijri').onclick = () => { setHijri(!hijriOn()); chrome(); route(); };
    mk('theme').onclick = () => { cycleTheme(); chrome(); };
    flushQueue();
  }
  $('#theme').innerHTML = `${icon('theme')}<span>${esc(themeName())}</span>`; $('#theme').title = A('Change the look: Aurora, Midnight, Light, Field (high contrast)', 'غيّر المظهر: أورورا، منتصف الليل، فاتح، ميداني (تباين عالٍ)');
  $('#hijri').innerHTML = `${icon('calendar')}<span>${hijriOn() ? A('Hijri on', 'الهجري مفعّل') : A('Hijri off', 'الهجري متوقف')}</span>`; $('#hijri').setAttribute('aria-pressed', String(hijriOn()));
  $('#kbar').innerHTML = `${icon('search')}<span>${A('Jump to…', 'انتقل إلى…')}</span><kbd>Ctrl K</kbd>`; $('#kbar').removeAttribute('aria-label'); $('#kbar').title = A('Jump to a screen', 'انتقل إلى شاشة');
  const demoAuth = !S.platform || S.platform.auth_mode === 'demo';
  $('#who').disabled = !demoAuth; $('#reset').hidden = !demoAuth || S.platform?.data_source === 'tenant';
  if (S.platform?.data_source === 'tenant' || !demoAuth) $('#banner').textContent = A(`${S.platform.app_env === 'production' ? 'Production' : 'Pilot'} · ${S.platform.data_source === 'tenant' ? 'company data' : 'demo data'} · signed in with your company account`, `${S.platform.app_env === 'production' ? 'تشغيل فعلي' : 'تجربة تشغيلية'} · ${S.platform.data_source === 'tenant' ? 'بيانات الشركة' : 'بيانات تجريبية'} · دخول بحساب الشركة`);
  document.title = S.platform?.data_source === 'tenant' ? 'Kulfa · Food cost control' : document.title;
  let lo = $('#logout'); if (S.platform?.logout && !lo) { lo = document.createElement('a'); lo.id = 'logout'; lo.href = S.platform.logout; lo.innerHTML = `<button class="ghost" type="button">${icon('logout')}<span>${A('Sign out', 'خروج')}</span></button>`; $('.top-right').append(lo); }
  $('#who').innerHTML = S.users.map((u) => `<option value="${u.id}" ${u.id === S.user.id ? 'selected' : ''}>${esc(roleName(u))}</option>`).join('');
}
const roleName = (u) => A(u.name, { 'U-CEO': 'الرئيس التنفيذي', 'U-CC': 'مراقب التكاليف', 'U-PROC': 'مدير المشتريات', 'U-WH': 'مدير المستودع', 'U-BM1': 'مدير الفرع أ', 'U-BM2': 'مدير الفرع ب', 'U-RCV1': 'مستلم الفرع أ', 'U-DRV': 'السائق', 'U-CK': 'مدير المطبخ المركزي', 'U-ADM': 'مسؤول النظام' }[u.id] || u.name);
$('#who').onchange = async (e) => { await api('/api/session', { body: { user: e.target.value } }); S = ctx.S = await api('/api/session'); location.hash = HOME[S.user.role]; route(); autopilot(); };
$('#mobile-nav').onchange = (e) => { location.hash = e.target.value; };
$('#lang').onclick = () => { setLang(lang === 'ar' ? 'en' : 'ar'); chrome(); route(); };
$('#reset').onclick = async () => { if (!confirm(A('Start a fresh copy of the demo data? Your changes in this copy will be gone.', 'هل تبدأ نسخة جديدة من البيانات؟ ستُفقد تغييراتك في هذه النسخة.'))) return; await api('/api/sandbox/new', { body: { user: S.user.id } }); S = ctx.S = await api('/api/session'); route(); autopilot(); toast(t('done')); };

async function route() {
  activeViewController?.abort(); activeViewController = new AbortController(); ctx.ctrl = activeViewController;
  const v = (location.hash.slice(1) || HOME[S.user.role]).split('/')[0];
  const allowed = NAV.find(([k]) => k === v)?.[1]?.() ?? false;
  const view = allowed ? v : HOME[S.user.role];
  renderNav(view);
  const main = $('#main'), seq = ++route.seq;
  main.innerHTML = `<div class="skel" aria-label="${t('loading')}"><i></i><div class="grid g4"><i></i><i></i><i></i><i></i></div><i></i></div>`;
  try { await VIEWS[view](main, location.hash.split('/').slice(1)); }
  catch (e) { if (seq !== route.seq || e.name === 'AbortError') return; main.innerHTML = `<div class="card"><h2>${t('error')}</h2><p>${esc(e.message)}</p><button class="ghost" id="retry-view">${A('Try again', 'حاول مجددًا')}</button></div>`; $('#retry-view').onclick = route; }
  if (seq === route.seq) animateIn(main);
  main.focus({ preventScroll: true });
}
route.seq = 0;
window.addEventListener('hashchange', route);
$('#kbar').onclick = () => openPalette();

// --- Motion: stagger the screen in, count KPI numbers up (skipped under reduced motion) -------------------------------
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function animateIn(root) {
  if (calm()) return;
  let i = 0;
  for (const el of root.children) {
    const kids = el.classList.contains('grid') ? [...el.children] : [el];
    for (const k of kids) { k.classList.remove('enter'); k.style.setProperty('--i', Math.min(i++, 12)); k.classList.add('enter'); }
  }
  root.querySelectorAll('.kpi .v').forEach(countUp);
}
function countUp(el) {
  if (el.children.length) return;
  const txt = el.textContent, m = txt.match(/^([^\d−-]*)(-|−)?([\d,]+(?:\.\d+)?)(.*)$/s);
  if (!m || /\d/.test(m[4])) return;
  const target = Number(m[3].replace(/,/g, '')), dec = (m[3].split('.')[1] || '').length, comma = m[3].includes(',') || target >= 1000;
  if (!isFinite(target) || target === 0) return;
  const fmt = (v) => `${m[1]}${m[2] || ''}${v.toLocaleString('en-GB', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: comma })}${m[4]}`;
  const t0 = performance.now(), dur = 900;
  const step = (now) => { const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3); el.textContent = fmt(target * e); if (p < 1) requestAnimationFrame(step); else el.textContent = txt; };
  el.textContent = fmt(0); requestAnimationFrame(step);
}

// --- Command palette (Ctrl/⌘ K): jump to any screen this role can open, or ask the assistant ---------------------------
function openPalette() {
  if (!S || $('.cmdk')) return;
  /** @type {any[]} */
  const items = NAV.filter(([k, ok]) => !k.startsWith('sep_') && ok()).map(([k]) => ({ k, label: t('nav_' + k) }));
  dialogReturnFocus = document.activeElement; const wrap = document.createElement('div'); wrap.className = 'cmdk'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', A('Jump to a screen', 'انتقل إلى شاشة'));
  wrap.innerHTML = `<div class="cmdk-box"><div class="cmdk-in">${icon('search')}<input id="cmdk-q" autocomplete="off" placeholder="${esc(A('Go to a screen, or type a question…', 'انتقل إلى شاشة أو اكتب سؤالًا…'))}" aria-label="${esc(A('Search', 'بحث'))}"><kbd>Esc</kbd></div><ul id="cmdk-list" role="listbox"></ul>
    <div class="foot"><span><kbd>↑</kbd> <kbd>↓</kbd> ${A('move', 'تنقّل')}</span><span><kbd>Enter</kbd> ${A('open', 'فتح')}</span></div></div>`;
  document.body.append(wrap);
  let sel = 0, list = items;
  const ask = can('assistant');
  const draw = () => {
    const q = $('#cmdk-q').value.trim().toLowerCase();
    list = items.filter((x) => !q || x.label.toLowerCase().includes(q) || x.k.includes(q));
    if (q && ask) list = [...list, { k: 'assistant', label: `${A('Ask', 'اسأل')}: “${$('#cmdk-q').value.trim()}”`, q: $('#cmdk-q').value.trim(), icon: 'sparkle' }];
    sel = Math.min(sel, Math.max(0, list.length - 1));
    $('#cmdk-list').innerHTML = list.map((x, i) => `<li role="option" data-i="${i}" class="${i === sel ? 'sel' : ''}" aria-selected="${i === sel}">${icon(x.icon || x.k)}<span>${esc(x.label)}</span>${x.q ? `<small>${A('assistant', 'المساعد')}</small>` : ''}</li>`).join('') || `<li class="muted">${t('empty')}</li>`;
    $('#cmdk-list').querySelectorAll('[data-i]').forEach((li) => { li.onmousemove = () => { if (sel !== +li.dataset.i) { sel = +li.dataset.i; draw(); } }; li.onclick = () => go(list[+li.dataset.i]); });
    $('#cmdk-list .sel')?.scrollIntoView({ block: 'nearest' });
  };
  const go = (x) => { if (!x) return; closePalette(); if (x.q) { try { sessionStorage.setItem('kulfa_ask', x.q); } catch {} } location.hash = x.k; if (location.hash.slice(1) === x.k) route(); };
  $('#cmdk-q').oninput = () => { sel = 0; draw(); };
  $('#cmdk-q').onkeydown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % Math.max(1, list.length); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + list.length) % Math.max(1, list.length); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(list[sel]); }
  };
  wrap.onclick = (e) => { if (e.target === wrap) closePalette(); };
  draw(); $('#cmdk-q').focus();
}
function closePalette() { const p = $('.cmdk'); if (!p) return; p.remove(); dialogReturnFocus?.focus?.(); dialogReturnFocus = null; }

// --- Shared pieces ----------------------------------------------------------------------------------------------------
function costBars(r) {
  const max = Math.max(r.actual_pct || 0, r.theo_pct || 0, r.target_pct || 0, 1) * 1.15;
  const b = (label, v, cls = '') => `<div class="bar"><span>${label}</span><span class="track"><span class="fill ${cls}" style="width:${(v || 0) / max * 100}%"></span>${r.target_pct ? `<span class="tick" style="inset-inline-start:${r.target_pct / max * 100}%" title="${t('target')}"></span>` : ''}</span><span class="num">${pct(v)}</span></div>`;
  return `<div class="bars">${b(t('actual'), r.actual_pct, 'a')}${b(t('theoretical'), r.theo_pct)}</div><div class="small muted">${A('White mark', 'العلامة البيضاء')} = ${t('target')} ${pct(r.target_pct)}</div>`;
}
const gapsHtml = (gaps) => gaps?.length ? `<ul class="list">${gaps.map((g) => `<li><span class="pill ${g.severity === 'high' ? 'bad' : g.severity === 'medium' ? 'warn' : ''}">${t(g.severity)}</span> ${esc(lang === 'ar' ? g.ar : g.en)}${g.refs?.length ? `<div>${g.refs.slice(0, 6).map((r) => `<span class="ref">${esc(r)}</span>`).join('')}</div>` : ''}</li>`).join('')}</ul>` : `<p class="muted">${A('No gaps.', 'لا توجد فجوات.')}</p>`;
const driversHtml = (ds, locId) => ds.length ? `<div class="scroll"><table><thead><tr><th>${t('item')}</th><th class="n">${t('variance')}</th><th class="n">${t('pts')}</th><th class="n">${t('waste')}</th><th class="n">${t('unexplained')}</th></tr></thead><tbody>${ds.map((d) => `<tr class="click" data-line="${esc(d.item_id)}" data-loc="${esc(locId)}"><td><b>${esc(nm(d))}</b><div class="small muted">${esc(d.facts[0])}</div>${d.hypotheses.map((h) => `<div class="small" style="color:var(--warn)">${A('Hypothesis', 'فرضية')}: ${esc(h)}</div>`).join('')}</td><td class="n">${money(d.variance_value)}</td><td class="n">${num(d.pts, 2)}</td><td class="n">${money(d.waste_value)}</td><td class="n">${money(d.unexplained_value)}</td></tr>`).join('')}</tbody></table></div>` : empty();
function bindLines(root) {
  root.querySelectorAll('[data-line]').forEach((tr) => { tr.tabIndex = 0; tr.setAttribute('role', 'button'); const open = async () => {
    const j = await api(`/api/cost/lineage?loc=${tr.dataset.loc}&item=${encodeURIComponent(tr.dataset.line)}`);
    const l = j.line;
    drawer(`<h2>${esc(nm(l))} · ${esc(locName(tr.dataset.loc))}</h2>
      <p class="small muted">${A('Every number below comes from these records. Open, receipts, transfers, production and counts make the actual; sales × recipes make the theoretical.', 'كل رقم أدناه مصدره هذه السجلات.')}</p>
      <table><tbody>${[['opening', l.opening], ['receipts', l.receipts], ['transfers_in', l.transfers_in], ['production_out', l.production_out], ['transfers_out', -l.transfers_out], ['closing', -l.closing]].map(([k, v]) => `<tr><td>${t(k)}</td><td class="n">${num(v, 3)} ${esc(l.unit)}</td></tr>`).join('')}
      <tr><td><b>${t('actual')}</b></td><td class="n"><b>${num(l.actual_qty, 3)}</b></td></tr><tr><td><b>${t('theoretical')}</b></td><td class="n"><b>${num(l.theo_qty, 3)}</b></td></tr>
      <tr><td>${t('waste')} (${A('recorded', 'مسجّل')})</td><td class="n">${num(l.waste_qty, 3)}</td></tr><tr><td>${t('unit_cost')}</td><td class="n">${money(l.unit_cost)}</td></tr><tr><td><b>${t('variance')}</b></td><td class="n"><b>${money(l.variance_value)}</b></td></tr></tbody></table>
      <p class="small">${t('closing')}: <span class="ref">${esc(j.counts.closing)}</span> ${t('opening')}: <span class="ref">${esc(j.counts.opening)}</span></p>
      <h3>${A('Recipes that use it', 'الوصفات التي تستخدمه')}</h3><p class="small">${j.recipes.map((r) => `${esc(r.name)} (${num(r.qty, 3)})`).join(' · ') || '—'}</p>
      <h3>${A('Movements in the period', 'الحركات خلال الفترة')} (${j.movements.length})</h3>
      <div class="scroll"><table><thead><tr><th>${t('date')}</th><th>${A('Type', 'النوع')}</th><th class="n">${t('qty')}</th><th>${A('Reference', 'المرجع')}</th><th>${A('By', 'بواسطة')}</th></tr></thead><tbody>${j.movements.map((m) => `<tr><td class="small">${esc(m.event_at.replace('T', ' ').slice(0, 16))}</td><td class="small">${esc(m.type.replace(/_/g, ' '))}</td><td class="n">${num(m.qty_base, 3)}</td><td><span class="ref">${esc(m.ref_id || m.id)}</span></td><td class="small">${esc(m.actor)}</td></tr>`).join('')}</tbody></table></div>
      <h3>${t('method')}</h3><ul class="small">${j.method.formulas.map((f) => `<li>${esc(f)}</li>`).join('')}<li>${esc(j.method.label)}</li></ul>`);
  }; tr.onclick = open; tr.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }; });
}

// --- Views ------------------------------------------------------------------------------------------------------------
const VIEWS = {
  async overview(main, args = []) {
    const o = await api(`/api/overview${args[0] ? `?brand=${encodeURIComponent(args[0])}` : ''}`);
    const k = o.kpis;
    main.innerHTML = head(t('nav_overview'), `${t('period')}: ${o.period[0]} → ${o.period[1]} · ${S.platform?.data_source === 'tenant' ? A('company data', 'بيانات الشركة') : A('fictional demo group', 'مجموعة تجريبية وهمية')}`) + `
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
  },

  async brief(main) {
    const mine = S.locations.filter((l) => l.kind === 'branch');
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
  },

  async variance(main, args) {
    const l = args[0] || S.locations.find((x) => x.kind === 'branch')?.id || S.locations[0].id;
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
  },

  async invoices(main, args) {
    if (args[0]) return invoiceReview(main, args[0]);
    const j = await api('/api/invoices');
    main.innerHTML = head(t('nav_invoices'), S.platform?.data_source === 'tenant' ? A(`Inbox. ${j.history} earlier invoices are posted.`, `صندوق الوارد. ${j.history} فاتورة سابقة مرحّلة.`) : A(`Inbox. ${j.history} earlier invoices from the fictional history are already posted.`, `صندوق الوارد. ${j.history} فاتورة سابقة من البيانات الوهمية مرحّلة مسبقًا.`)) + `
    <div class="card"><h2>${t('upload')}</h2>
      <div class="row"><input type="file" id="file" accept="image/png,image/jpeg,image/webp,application/pdf"> ${locSelect('iloc', S.locations[0]?.id)} <button id="up">${A('Read the invoice', 'اقرأ الفاتورة')}</button></div>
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
  },

  async master(main) {
    const j = await api('/api/master');
    main.innerHTML = head(t('nav_master'), A('Duplicates are suggested with their evidence. Nothing merges until the cost controller approves; a merge can be reversed and never rewrites history.', 'تُقترح الأصناف المكررة مع أدلتها. لا يُدمج شيء قبل اعتماد مراقب التكاليف؛ ويمكن عكس الدمج دون تغيير السجل.')) + `
    <div class="card"><h2>${A('Merge proposals', 'مقترحات الدمج')} (${j.proposals.length})</h2>${j.proposals.length ? `<ul class="list">${j.proposals.map((m) => `<li><div class="row" style="justify-content:space-between"><div><b>${esc(m.drop_id)}</b> → <b>${esc(m.keep_id)}</b> ${pill(`${Math.round(m.score * 100)}%`, 'blue')}</div>${j.can_decide ? `<div class="row"><button class="small" data-merge="${m.id}" data-a="approve">${t('approve')}</button><button class="small ghost" data-merge="${m.id}" data-a="reject">${t('reject')}</button></div>` : ''}</div><ul class="small">${m.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></li>`).join('')}</ul>` : empty()}
    ${j.decided.length ? `<h3 style="margin-top:12px">${A('Decided', 'تم البت فيها')}</h3><ul class="list">${j.decided.map((m) => `<li>${esc(m.drop_id)} → ${esc(m.keep_id)} ${statusPill(m.status)} <span class="small muted">${esc(m.decided_by)} · ${esc(m.decided_at)}</span> ${m.status === 'approved' && j.can_decide ? `<button class="small ghost" data-merge="${m.id}" data-a="reverse">${A('Reverse', 'عكس')}</button>` : ''}</li>`).join('')}</ul>` : ''}</div>
    <div class="card" style="margin-top:14px"><h2>${A('Items', 'الأصناف')} (${j.items.filter((i) => i.status === 'active').length} ${A('active', 'نشط')})</h2><div class="scroll"><table><thead><tr><th>ID</th><th>${t('item')}</th><th>${A('Category', 'الفئة')}</th><th>${t('unit')}</th><th>${A('Pack / MOQ', 'العبوة / الحد الأدنى')}</th><th class="n">${A('Movements', 'الحركات')}</th><th>${t('status')}</th></tr></thead><tbody>
      ${j.items.map((i) => `<tr><td><span class="ref">${esc(i.id)}</span></td><td>${esc(nm(i))}</td><td>${esc(i.category)}</td><td>${esc(i.base_unit)}</td><td class="small">${num(i.pack_size)} / ${num(i.moq)}</td><td class="n">${i.movements}</td><td>${i.status === 'active' ? '' : pill(i.status + (i.merged_into ? ` → ${i.merged_into}` : ''), 'warn')}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card" style="margin-top:14px"><h2>${A('Supplier descriptions → items', 'أوصاف الموردين ← الأصناف')}</h2><div class="scroll"><table><thead><tr><th>${t('supplier')}</th><th>${A('Their description', 'وصفهم')}</th><th>${t('unit')}</th><th class="n">${t('factor')}</th><th>${t('item')}</th><th>${A('Mapped by', 'رُبط بواسطة')}</th></tr></thead><tbody>
      ${j.supplier_items.map((s) => `<tr><td>${esc(nm(j.suppliers.find((x) => x.id === s.supplier_id)))}</td><td>${esc(s.source_desc)}</td><td>${esc(s.unit)}</td><td class="n">${num(s.factor)}</td><td><span class="ref">${esc(s.item_id)}</span></td><td class="small">${esc(s.mapped_by || '')}</td></tr>`).join('')}</tbody></table></div></div>`;
    main.querySelectorAll('[data-merge]').forEach((b) => b.onclick = async () => { try { await api(`/api/merges/${b.dataset.merge}/${b.dataset.a}`, { body: {} }); toast(t('done')); route(); } catch (e) { toast(e.message); } });
  },

  async inventory(main, args) {
    const l = args[0] || S.locations[0].id, j = await api(`/api/inventory?loc=${l}`);
    main.innerHTML = head(`${t('nav_inventory')} · ${esc(j.name)}`, A('Positions come from the movement ledger. Reserved is allocated to a transfer that has not left; in transit has left and is not yet confirmed.', 'الأرصدة محسوبة من سجل الحركات. المحجوز مخصص لتحويل لم يغادر؛ وما في الطريق غادر ولم يُؤكد استلامه.'), locSelect('inloc', l)) +
      (j.note ? `<p class="note">${esc(j.note)}</p>` : '') + `<div class="card"><div class="scroll"><table><thead><tr><th>${t('item')}</th><th class="n">${t('on_hand')}</th><th class="n">${t('reserved')}</th><th class="n">${t('available')}</th><th class="n">${t('in_transit')}</th><th>${t('unit')}</th><th class="n">${t('value')}</th></tr></thead><tbody>
      ${j.rows.map((r) => `<tr><td>${esc(nm(r))} ${r.status !== 'active' ? pill(r.status, 'warn') : ''}</td><td class="n">${num(r.on_hand)}</td><td class="n">${num(r.reserved)}</td><td class="n">${num(r.available)}</td><td class="n">${num(r.in_transit)}</td><td>${esc(r.unit)}</td><td class="n">${money(r.value)}</td></tr>`).join('')}</tbody></table></div></div>`;
    $('#inloc').onchange = (e) => (location.hash = `inventory/${e.target.value}`);
    // Spot counts: count on the phone; someone else approves; the difference posts as an adjustment.
    const canCount = (can('waste_log') || can('transfer_receive')) && S.user.locations.some((x) => x === '*' || x === l);
    const c = await api('/api/counts');
    const box = document.createElement('div'); box.className = 'card'; box.style.marginTop = '14px';
    box.innerHTML = `<div class="row" style="justify-content:space-between"><h2>${A('Spot counts', 'الجرد الجزئي')}</h2>${canCount ? `<button id="cstart">${A('Count items here', 'جرد أصناف هنا')}</button>` : ''}</div>
      <p class="small muted">${A('Counting key items often is what makes a daily actual food cost possible. A count is approved by someone other than the counter before the difference is posted.', 'الجرد المتكرر للأصناف الرئيسية هو ما يجعل تكلفة الطعام الفعلية اليومية ممكنة. يعتمد الجرد شخص غير من جرد قبل ترحيل الفرق.')}</p>
      ${c.counts.length ? `<ul class="list">${c.counts.map((k) => `<li><span class="ref">${esc(k.id)}</span> ${esc(locName(k.location_id))} · ${esc(k.count_date.replace('T', ' ').slice(0, 16))} · ${k.lines.length} ${A('items', 'أصناف')} · ${statusPill(k.status)} <span class="small muted">${A('by', 'بواسطة')} ${esc(k.counted_by)}</span>
        ${k.status === 'submitted' && c.can_approve ? `<button class="small" data-capp="${k.id}">${t('approve')}</button> <button class="small ghost" data-crej="${k.id}">${t('reject')}</button>` : ''}</li>`).join('')}</ul>` : ''}`;
    main.append(box);
    box.querySelectorAll('[data-capp],[data-crej]').forEach((/** @type {HTMLElement} */ b) => b.onclick = async () => { try { const r = await api(`/api/counts/${b.dataset.capp || b.dataset.crej}/${b.dataset.capp ? 'approve' : 'reject'}`, { body: {} }); toast(`${t('done')}${r.adjustments != null ? ` · ${r.adjustments} ${A('adjustments', 'تسويات')}` : ''}`); route(); } catch (e) { toast(e.message); } });
    if ($('#cstart')) $('#cstart').onclick = async () => {
      const plan = await api(`/api/ai/count-plan?loc=${l}`).catch(() => ({ items: [] })), pick = new Set(plan.items.map((x) => x.item_id));
      const rows = [...j.rows.filter((r) => pick.has(r.item_id)), ...j.rows.filter((r) => r.on_hand > 0 && !pick.has(r.item_id))].slice(0, 25);
      drawer(`<h2>${A('Spot count', 'جرد جزئي')} · ${esc(j.name)}</h2><p class="small muted">${A('Leave an item empty if you did not count it.', 'اترك الصنف فارغًا إن لم تجرده.')}</p><div class="row" style="margin-bottom:8px"><label><input type="checkbox" id="c-period"> ${A('Period-end stocktake (closing count)', 'جرد نهاية الفترة (جرد الإقفال)')}</label><input type="date" id="c-date" value="${esc(S.period?.[1] || '')}" max="${esc(S.today)}" aria-label="${A('Count date', 'تاريخ الجرد')}"></div><div class="mobile-card">${rows.map((r) => `<label class="row" style="justify-content:space-between;margin-bottom:6px"><span>${pick.has(r.item_id) ? pill(A('suggested', 'مقترح'), 'warn') + ' ' : ''}${esc(nm(r))} <span class="muted small">(${esc(r.unit)})</span></span><input type="number" min="0" step="0.1" data-cnt="${r.item_id}"></label>`).join('')}<button id="csend">${t('submit')}</button></div>`);
      $('#csend').onclick = async () => {
        const lines = [.../** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('[data-cnt]'))].filter((i) => i.value !== '').map((i) => ({ item_id: i.dataset.cnt, qty: Number(i.value) }));
        const period = /** @type {HTMLInputElement} */ ($('#c-period')).checked, cdate = /** @type {HTMLInputElement} */ ($('#c-date')).value;
        try { const r = await api('/api/counts', { body: { location: l, lines, ...(period ? { kind: 'closing', count_date: cdate } : {}) } }); closeDrawer(); if (r.queued) { toast(A('No connection: the count is saved and will be sent automatically.', 'لا يوجد اتصال: حُفظ الجرد وسيُرسل تلقائيًا.'), 'warn'); return; } toast(`${t('done')} · ${r.lines.filter((x) => Math.abs(x.difference) > 0.001).length} ${A('differences, waiting for approval', 'فروقات بانتظار الاعتماد')}`); route(); } catch (e) { toast(e.message, 'error'); }
      };
    };
  },

  async transfers(main) {
    const j = await api('/api/transfers');
    const steps = (s) => `<div class="steps">${['submitted', 'approved', 'allocated', 'dispatched', 'received'].map((k, i, all) => { const idx = all.indexOf(s === 'partially_received' ? 'dispatched' : s === 'closed_short' ? 'received' : s); return `<span class="${i < idx ? 'done' : i === idx ? 'on' : ''}">${statusPillText(k)}</span>`; }).join('')}</div>`;
    const actionsFor = (x) => {
      const b = [];
      if (x.status === 'submitted' && can('transfer_approve')) b.push(['approve', t('approve')], ['reject', t('reject')]);
      if (x.status === 'approved' && can('transfer_allocate')) b.push(['allocate', t('allocate')]);
      if (x.status === 'allocated' && can('transfer_dispatch')) b.push(['dispatch', t('dispatch')]);
      if (['dispatched', 'partially_received'].includes(x.status) && can('transfer_receive') && S.user.locations.some((l) => l === '*' || l === x.to_loc)) b.push(['receive', t('receive')]);
      if (x.status === 'partially_received' && can('transfer_close')) b.push(['close', t('close_short')]);
      return b.map(([a, l]) => `<button class="small ${a === 'reject' || a === 'close' ? 'ghost' : ''}" data-tr="${x.id}" data-a="${a}">${l}</button>`).join(' ');
    };
    main.innerHTML = head(t('nav_transfers'), A(`Receipt SLA: ${j.sla_hours} hours from dispatch.`, `مهلة تأكيد الاستلام: ${j.sla_hours} ساعة من الإرسال.`), `<input id="code" placeholder="${t('code_lookup')} (K4…)" size="14"><button class="ghost" id="find">${A('Find', 'بحث')}</button>`) + `
    <div class="grid">${j.open.length ? j.open.map((x) => `<div class="card mobile-card" style="max-width:none"><div class="row" style="justify-content:space-between"><div><b>${esc(x.code)}</b> · ${esc(x.from_name)} → ${esc(x.to_name)} ${x.urgent ? pill(A('urgent', 'عاجل'), 'warn') : ''} ${x.overdue ? pill(t('overdue'), 'bad') : ''}</div>${statusPill(x.status)}</div>${steps(x.status)}
      <div class="scroll" style="margin-top:8px"><table><thead><tr><th>${t('item')}</th><th class="n">${t('requested')}</th><th class="n">${A('Allocated', 'المخصص')}</th><th class="n">${t('dispatched')}</th><th class="n">${t('received')}</th><th class="n">${t('damaged')}</th>${x.status === 'approved' ? `<th class="n">${t('available')}</th>` : ''}</tr></thead><tbody>
      ${x.lines.map((l) => `<tr><td>${esc(nm(l))}</td><td class="n">${num(l.qty_requested)} ${esc(l.unit)}</td><td class="n">${num(l.qty_allocated)}</td><td class="n">${num(l.qty_dispatched)}</td><td class="n">${num(l.qty_received)}</td><td class="n">${num(l.qty_damaged)}</td>${x.status === 'approved' ? `<td class="n">${num(l.available)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
      <div class="row" style="margin-top:8px">${actionsFor(x) || `<span class="small muted">${A('Waiting for another role.', 'بانتظار دور آخر.')}</span>`}</div></div>`).join('') : `<div class="card">${empty()}</div>`}</div>
    ${can('transfer_request') ? `<div class="card" style="margin-top:14px"><h2>${t('request_transfer')}</h2><div class="row"><label>${t('from')} ${locSelect('tfrom', 'WH', ['warehouse', 'kitchen'])}</label><label>${t('to')} ${`<select id="tto">${S.locations.filter((l) => l.kind !== 'warehouse').map((l) => `<option value="${l.id}">${esc(nm(l))}</option>`).join('')}</select>`}</label><label><input type="checkbox" id="turgent"> ${A('Urgent', 'عاجل')}</label></div>
      <div id="tlines" class="grid" style="margin-top:8px"></div><div class="row" style="margin-top:8px"><button class="ghost small" id="tadd">${t('add_line')}</button><button id="tsend">${t('submit')}</button></div></div>` : ''}
    <div class="card" style="margin-top:14px"><h2>${A('Recently closed', 'المغلقة مؤخرًا')}</h2><div class="scroll"><table><thead><tr><th>${A('Code', 'الرمز')}</th><th>${t('from')}</th><th>${t('to')}</th><th>${t('dispatched')}</th><th>${A('Confirmed', 'تأكيد')}</th><th>${t('status')}</th></tr></thead><tbody>${j.recent.map((x) => `<tr><td>${esc(x.code)}</td><td>${esc(x.from_name)}</td><td>${esc(x.to_name)}</td><td class="small">${esc((x.dispatched_at || '').replace('T', ' ').slice(0, 16))}</td><td class="small">${esc((x.received_at || '').replace('T', ' ').slice(0, 16))}</td><td>${statusPill(x.status)}</td></tr>`).join('')}</tbody></table></div></div>`;
    const itemOpts = j.items.map((i) => `<option value="${i.id}">${esc(nm(i))} (${esc(i.unit)})</option>`).join('');
    const addLine = () => { const d = document.createElement('div'); d.className = 'row'; d.innerHTML = `<select class="ti">${itemOpts}</select><input type="number" class="tq" min="0" step="0.5" placeholder="${t('qty')}">`; $('#tlines').append(d); };
    if ($('#tadd')) { addLine(); $('#tadd').onclick = addLine; $('#tsend').onclick = async () => {
      const lines = [...main.querySelectorAll('#tlines .row')].map((r) => ({ item_id: $('.ti', r).value, qty: Number($('.tq', r).value) })).filter((l) => l.qty > 0);
      try { await api('/api/transfers', { body: { from_loc: $('#tfrom').value, to_loc: $('#tto').value, urgent: $('#turgent').checked, lines } }); toast(t('done')); route(); } catch (e) { toast(e.message); } }; }
    $('#find').onclick = async () => { try { const r = await api(`/api/transfers/code/${encodeURIComponent($('#code').value.trim().toUpperCase())}`); main.querySelector(`[data-tr="${r.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); toast(A('Found', 'تم العثور عليه')); } catch (e) { toast(e.message); } };
    main.querySelectorAll('[data-tr]').forEach((b) => b.onclick = () => transferAction(j.open.find((x) => x.id === b.dataset.tr), b.dataset.a));
  },

  async production(main) {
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
      try { const r = await api('/api/production', { body: { recipe_id: $('#pr').value, planned_qty: Number($('#pp').value), output_qty: Number($('#po').value), actual } }); toast(`${t('done')} · ${A('yield', 'المردود')} ${pct(r.yield_pct)}`); route(); } catch (e) { toast(e.message); } };
  },

  async waste(main) {
    const inv = await api(`/api/inventory?loc=${S.locations[0].id}`);
    main.innerHTML = head(t('nav_waste'), A('Recorded waste explains part of the variance. What is not recorded stays “unexplained”, never assumed to be waste.', 'الهدر المسجل يفسر جزءًا من الفرق. وما لا يُسجّل يبقى «غير مفسّر» ولا يُفترض أنه هدر.'), `<a href="#ai/voice"><button type="button">🎙 ${A('Say it instead', 'قلها بصوتك')}</button></a>`) + `
    <div class="card mobile-card"><div class="grid"><label>${t('location')} ${locSelect('wloc', S.locations[0].id, ['branch', 'kitchen', 'warehouse'])}</label>
      <label>${t('item')}<select id="witem">${inv.rows.map((r) => `<option value="${r.item_id}">${esc(nm(r))} (${esc(r.unit)})</option>`).join('')}</select></label>
      <label>${t('qty')}<br><input type="number" id="wq" min="0" step="0.1"></label>
      <label>${A('Reason', 'السبب')}<select id="wr">${[['spoilage', 'تلف'], ['preparation', 'تحضير'], ['over_production', 'إنتاج زائد'], ['returned', 'مرتجع من العميل'], ['other', 'أخرى']].map(([k, ar]) => `<option value="${k}">${A(k.replace('_', ' '), ar)}</option>`).join('')}</select></label>
      <button id="wsave">${t('save')}</button></div></div>`;
    $('#wsave').onclick = async () => { try { await api('/api/waste', { body: { location: $('#wloc').value, item_id: $('#witem').value, qty: Number($('#wq').value), reason: $('#wr').value } }); toast(t('done')); $('#wq').value = ''; } catch (e) { toast(e.message); } };
  },

  async purchasing(main) {
    const j = await api('/api/recommendations');
    main.innerHTML = head(t('nav_purchasing'), esc(j.note)) + `
    <div class="card"><div class="row" style="justify-content:space-between"><h2>${A('Draft recommendations', 'التوصيات المقترحة')}</h2><span class="small muted">${A('Daily cash limit for cash suppliers', 'حد السيولة اليومي لموردي النقد')}: ${money(j.cash_cap)}</span></div>
    <div class="scroll"><table><thead><tr><th></th><th>${t('item')}</th><th>${t('supplier')}</th><th class="n">${t('qty')}</th><th class="n">${t('value')}</th><th class="n">${A('Cover now → after (days)', 'التغطية الآن ← بعد (أيام)')}</th><th>${A('Why', 'السبب')}</th><th>${t('status')}</th></tr></thead><tbody>
    ${j.recommendations.map((r) => `<tr><td>${['draft', 'deferred_cash'].includes(r.status) && j.can_approve ? `<input type="checkbox" data-rec="${r.id}" ${r.status === 'draft' ? 'checked' : ''}>` : ''}</td><td><b>${esc(r.name_en)}</b><div class="small muted">${num(r.packs, 0)} × ${A('pack', 'عبوة')}</div></td><td>${esc(nm(j.suppliers.find((s) => s.id === r.supplier_id)))} ${pill(r.terms, r.terms === 'cash' ? 'warn' : 'blue')}</td><td class="n">${num(r.qty_base)} ${esc(r.unit)}<div class="small muted">${A('range', 'النطاق')} ${num(r.range[0], 0)}–${num(r.range[1], 0)}</div></td><td class="n">${money(r.value)}</td><td class="n">${num(r.cover_days_now, 1)} → ${num(r.cover_days_after, 1)}</td><td class="small">${esc(r.reason)}<details><summary>${A('Assumptions', 'الافتراضات')}</summary><ul>${r.assumptions.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></details></td><td>${statusPill(r.status)}${r.po_id ? `<div><span class="ref">${esc(r.po_id)}</span></div>` : ''}</td></tr>`).join('')}</tbody></table></div>
    ${j.can_approve ? `<div class="row" style="margin-top:10px"><label><input type="checkbox" id="override"> ${A('Approve above the cash limit (I confirm the cash is available)', 'اعتماد فوق حد السيولة (أؤكد توفر السيولة)')}</label><button id="rapprove">${A('Approve selected', 'اعتماد المحدد')}</button><button class="ghost" id="rreject">${A('Reject selected', 'رفض المحدد')}</button></div>` : `<p class="small muted">${A('Only procurement can approve.', 'الاعتماد للمشتريات فقط.')}</p>`}</div>
    <div class="card" style="margin-top:14px"><h2>${A('Approved purchase orders', 'أوامر الشراء المعتمدة')}</h2>${j.orders.length ? `<ul class="list">${j.orders.map((o) => `<li><span class="ref">${esc(o.id)}</span> ${esc(nm(j.suppliers.find((s) => s.id === o.supplier_id)))} · ${money(o.total)} · ${statusPill(o.status)} <span class="small muted">${A('approved by', 'اعتمدها')} ${esc(o.approved_by)} · ${A('not sent to the supplier (demo)', 'لم تُرسل للمورد (عرض)')}</span></li>`).join('')}</ul>` : empty()}</div>`;
    const decide = async (decision) => { const ids = [...main.querySelectorAll('[data-rec]:checked')].map((c) => c.dataset.rec); if (!ids.length) return toast(A('Select at least one', 'اختر واحدة على الأقل'));
      try { const r = await api('/api/recommendations/decide', { body: { ids, decision, override_cash: $('#override')?.checked } }); toast(decision === 'approve' ? `${A('Purchase orders', 'أوامر شراء')}: ${r.purchase_orders.join(', ')}` : t('done')); route(); } catch (e) { toast(e.message); } };
    if ($('#rapprove')) { $('#rapprove').onclick = () => decide('approve'); $('#rreject').onclick = () => decide('reject'); }
  },

  async recipes(main) {
    const j = await api('/api/recipes');
    main.innerHTML = head(t('nav_recipes'), `${A('Recipe coverage of net food sales', 'تغطية الوصفات لصافي المبيعات')}: <b>${pct(j.coverage.pct)}</b>${j.coverage.missing.length ? ` · ${A('without a recipe', 'بلا وصفة')}: ${j.coverage.missing.map((m) => `${esc(m.name_en)} (${money(m.net)})`).join(', ')}` : ''}`) + `
    ${j.can_edit ? `<div class="card"><h2>${A('Add a recipe version', 'إضافة إصدار وصفة')}</h2><p class="small muted">${A('Versions are effective-dated: the previous version ends the day before. Nothing is overwritten. Backdating a version changes past theoretical usage, so it is logged with a reason.', 'الإصدارات مؤرخة: ينتهي الإصدار السابق قبل يوم. لا يُستبدل شيء. التأريخ بأثر رجعي يغيّر الاستهلاك النظري السابق لذا يُسجّل مع السبب.')}</p>
      <div class="row"><label>${A('Menu item', 'صنف القائمة')}<select id="rm">${j.menu.map((m) => `<option value="${m.id}">${esc(nm(m))}</option>`).join('')}</select></label><label>${A('Effective from', 'يسري من')}<input type="date" id="rf" value="${S.period[0]}"></label><label>${A('Reason', 'السبب')}<input id="rn" size="30" placeholder="${A('e.g. party menu standard agreed with chef', 'مثال: معيار قائمة الحفلات المتفق عليه')}"></label></div>
      <div id="rl" class="grid" style="margin-top:8px"></div><div class="row" style="margin-top:8px"><button class="ghost small" id="radd">${t('add_line')}</button><button id="rsave">${t('save')}</button></div></div>` : ''}
    <div class="grid g2" style="margin-top:14px">${j.recipes.map((r) => `<div class="card"><div class="row" style="justify-content:space-between"><h3>${esc(r.menu ? nm(r.menu) : r.name_en)}</h3>${pill(r.kind, r.kind === 'prep' ? 'blue' : r.kind === 'event' ? 'warn' : '')}</div>
      ${r.versions.sort((a, b) => b.version - a.version).map((v) => `<div class="small"><b>v${v.version}</b> ${esc(v.effective_from)} → ${esc(v.effective_to || A('now', 'الآن'))} ${v.output_qty !== 1 ? `· ${A('makes', 'ينتج')} ${num(v.output_qty)} kg` : ''} ${v.note ? `· ${esc(v.note)}` : ''}<div class="muted">${v.lines.map((l) => `${esc(nm(j.items.find((i) => i.id === l.item_id)) || l.item_id)} ${num(l.qty_base, 3)}`).join(' · ')}</div></div>`).join('')}</div>`).join('')}</div>`;
    if (j.can_edit) {
      const opts = j.items.map((i) => `<option value="${i.id}">${esc(nm(i))} (${esc(i.base_unit)})</option>`).join('');
      const add = () => { const d = document.createElement('div'); d.className = 'row'; d.innerHTML = `<select class="ri">${opts}</select><input type="number" class="rq" min="0" step="0.001" placeholder="${A('qty per portion', 'الكمية للحصة')}">`; $('#rl').append(d); };
      add(); add(); $('#radd').onclick = add;
      $('#rsave').onclick = async () => { const lines = [...main.querySelectorAll('#rl .row')].map((r) => ({ item_id: $('.ri', r).value, qty: Number($('.rq', r).value) })).filter((l) => l.qty > 0);
        try { const r = await api('/api/recipes', { body: { menu_item_id: $('#rm').value, effective_from: $('#rf').value, note: $('#rn').value, lines } }); toast(`v${r.version} ${A('from', 'من')} ${r.effective_from}`); route(); } catch (e) { toast(e.message); } };
    }
  },

  async anomalies(main) {
    const j = await api('/api/anomalies');
    main.innerHTML = head(t('nav_anomalies'), A('Fixed thresholds on the records. Each item shows its evidence; causes are possibilities to check, not findings.', 'حدود ثابتة على السجلات. لكل بند أدلته؛ والأسباب احتمالات للتحقق وليست نتائج.')) +
      `<div class="card">${j.anomalies.length ? `<ul class="list">${j.anomalies.map((a) => `<li><div class="row" style="justify-content:space-between"><b>${esc(a.title)}</b><div class="row">${pill(a.kind.replace(/_/g, ' '), 'blue')}${pill(t(a.severity), a.severity === 'high' ? 'bad' : a.severity === 'medium' ? 'warn' : '')}</div></div><ul class="small">${a.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul><div class="small muted">${esc(a.note)}</div>${a.refs.length ? `<div>${a.refs.map((r) => `<span class="ref">${esc(r)}</span>`).join('')}</div>` : ''}</li>`).join('')}</ul>` : empty()}</div>`;
  },

  async reports(main) {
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
  },

  async assistant(main) {
    main.innerHTML = head(t('nav_assistant'), A('Answers come from read-only tools over the cost engine. Facts cite their records; hypotheses are labelled; it cannot approve, order or change anything.', 'الإجابات من أدوات للقراءة فقط فوق محرك التكلفة. الحقائق تذكر سجلاتها والفرضيات موسومة، ولا يستطيع الاعتماد أو الطلب أو التعديل.')) + `
    <div class="card"><div class="row"><input id="q" style="flex:1;min-width:240px" placeholder="${t('ask_placeholder')}"><button id="ask">${t('ask')}</button><label><input type="checkbox" id="ro"> ${t('rules_only')}</label></div>
      <div class="row small" style="margin-top:8px">${[A('Why is Branch A above its food-cost target this month? Show the top five drivers.', 'لماذا الفرع أ فوق مستهدف تكلفة الطعام هذا الشهر؟ اعرض أهم خمسة أسباب.'), A('Which supplier prices went up?', 'أي أسعار الموردين ارتفعت؟'), A('Late or partial transfers to Branch B?', 'التحويلات المتأخرة أو الجزئية إلى الفرع ب؟'), A('What data is missing for Branch A?', 'ما البيانات الناقصة للفرع أ؟'), A('Approve all pending invoices', 'اعتمد كل الفواتير المعلقة')].map((q) => `<button class="ghost small" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div></div>
    <div class="chat" id="chat" style="margin-top:14px"></div>`;
    const ask = async (q) => {
      if (!q) return;
      const chat = $('#chat'), box = document.createElement('div'); box.className = 'grid';
      box.innerHTML = `<div class="q">${esc(q)}</div><div class="ans">${t('loading')}</div>`; chat.prepend(box);
      try {
        const a = await api('/api/assistant', { body: { question: q, lang, rules_only: $('#ro').checked } });
        $('.ans', box).innerHTML = `<div class="sum">${esc(a.summary)}</div><div class="small muted">${t('summary_by')}: ${esc(a.summary_by)} · ${t('confidence')}: ${t(a.confidence)} · ${A('scope', 'النطاق')}: ${esc(a.scope.locations.join(', ') || '—')} ${esc(a.scope.period.join(' → '))}</div>
          ${a.card ? barsCard(a.card) : ''}${a.uncertainty ? `<div class="check warn small">${icon('info')} ${esc(a.uncertainty)}</div>` : ''}
          ${a.facts.length ? `<details open><summary>${t('facts')} (${a.facts.length})</summary><ul>${a.facts.map((f) => `<li>${esc(f.text)} ${f.refs.slice(0, 6).map((r) => `<span class="ref">${esc(r)}</span>`).join('')}</li>`).join('')}</ul></details>` : ''}
          ${a.inferences.length ? `<details><summary>${t('hypotheses')} (${a.inferences.length})</summary><ul>${a.inferences.map((f) => `<li>${esc(f.text)} <span class="small muted">(${esc(f.basis)})</span></li>`).join('')}</ul></details>` : ''}
          ${a.recommendations.length ? `<details open><summary>${t('recommendations')}</summary><ul>${a.recommendations.map((r) => `<li>${esc(r.text)} ${r.approval ? pill(`${A('approval', 'اعتماد')}: ${r.approval}`, 'warn') : pill(A('no approval needed', 'لا يتطلب اعتمادًا'))}</li>`).join('')}</ul></details>` : ''}
          ${a.gaps.length ? `<details><summary>${t('gaps')} (${a.gaps.length})</summary><ul>${a.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul></details>` : ''}
          ${a.method.length ? `<details><summary>${t('method')}</summary><ul>${a.method.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></details>` : ''}
          <details><summary>${A('Tools called', 'الأدوات المستدعاة')} (${a.tools.length})</summary><ul class="small">${a.tools.map((x) => `<li><code>${esc(x.name)}</code> ${esc(JSON.stringify(x.input))}</li>`).join('')}</ul></details>`;
      } catch (e) { $('.ans', box).textContent = e.message; }
    };
    $('#ask').onclick = () => { ask($('#q').value.trim()); $('#q').value = ''; };
    $('#q').onkeydown = (e) => { if (e.key === 'Enter') $('#ask').click(); };
    main.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => ask(b.dataset.q));
    let pending = null; try { pending = sessionStorage.getItem('kulfa_ask'); sessionStorage.removeItem('kulfa_ask'); } catch {}
    if (pending) ask(pending);
  },

  async audit(main) {
    const j = await api('/api/audit');
    main.innerHTML = head(t('nav_audit'), A('Every change in this copy: who, what and when. Append-only.', 'كل تغيير في هذه النسخة: من وماذا ومتى. للإضافة فقط.')) + `
    <div class="card"><div class="scroll"><table><thead><tr><th>${t('date')}</th><th>${A('Who', 'من')}</th><th>${A('Action', 'الإجراء')}</th><th>${A('Subject', 'الموضوع')}</th><th>${A('Detail', 'التفاصيل')}</th></tr></thead><tbody>${j.events.map((e) => `<tr><td class="small">${esc(e.at.replace('T', ' '))}</td><td>${esc(e.actor)} <span class="small muted">${esc(e.role)}</span></td><td>${esc(e.action.replace(/_/g, ' '))}</td><td><span class="ref">${esc(e.subject_id || '')}</span></td><td class="small"><code>${esc(JSON.stringify(e.detail || '').slice(0, 160))}</code></td></tr>`).join('') || `<tr><td colspan="5">${empty()}</td></tr>`}</tbody></table></div></div>
    <div class="card" style="margin-top:14px"><h2>${A('Assistant runs', 'تشغيلات المساعد')}</h2><div class="scroll"><table><thead><tr><th>${t('date')}</th><th>${A('Who', 'من')}</th><th>${A('Question', 'السؤال')}</th><th>${A('Tools', 'الأدوات')}</th><th>${A('Model', 'النموذج')}</th><th class="n">ms</th></tr></thead><tbody>${j.agent_runs.map((r) => `<tr><td class="small">${esc(r.at.replace('T', ' '))}</td><td>${esc(r.actor)}</td><td class="small">${esc(r.question)}</td><td class="small">${esc(r.tools.map((x) => x.name).join(', '))}</td><td class="small">${esc(r.model)}</td><td class="n">${r.ms}</td></tr>`).join('')}</tbody></table></div></div>`;
  },

  async settings(main) {
    const j = await api('/api/settings'), P = j.policy, ed = j.can_edit ? '' : 'disabled';
    const branches = S.all_locations.filter((l) => l.kind === 'branch');
    main.innerHTML = head(t('nav_settings'), A('Accounting policies are the client’s decisions. Until confirmed, the demo uses the defaults below and says so on every report.', 'السياسات المحاسبية قرار العميل. وحتى تأكيدها يستخدم العرض الإعدادات أدناه ويذكر ذلك في كل تقرير.')) + `
    <div class="grid g2"><div class="card"><h2>${A('Costing', 'احتساب التكلفة')}</h2><div class="grid">
      <label>${A('Inventory valuation', 'طريقة تقييم المخزون')}<select id="s-val" ${ed}><option value="weighted_average" ${P.valuation === 'weighted_average' ? 'selected' : ''}>${A('Weighted average', 'المتوسط المرجح')}</option><option value="latest_price" ${P.valuation === 'latest_price' ? 'selected' : ''}>${A('Latest purchase price', 'آخر سعر شراء')}</option></select></label>
      <label>${A('Staff meals', 'وجبات الموظفين')}<select id="s-staff" ${ed}><option value="consumption_only" ${P.staff_meals === 'consumption_only' ? 'selected' : ''}>${A('Expected usage, no sales value', 'استهلاك متوقع بلا قيمة مبيعات')}</option><option value="excluded" ${P.staff_meals === 'excluded' ? 'selected' : ''}>${A('Excluded (shows as variance)', 'مستبعدة (تظهر كفرق)')}</option></select></label>
      <label>${A('Refunds', 'المرتجعات')}<select id="s-ref" ${ed}><option value="consumption_kept" ${P.refunds === 'consumption_kept' ? 'selected' : ''}>${A('Sales reversed, ingredients still used', 'تُعكس المبيعات وتبقى المكونات مستهلكة')}</option><option value="consumption_reversed" ${P.refunds === 'consumption_reversed' ? 'selected' : ''}>${A('Sales and ingredients reversed', 'تُعكس المبيعات والمكونات')}</option></select></label>
      <label><input type="checkbox" id="s-pack" ${P.packaging_in_food_cost ? 'checked' : ''} ${ed}> ${A('Include packaging in food cost', 'تضمين التغليف في تكلفة الطعام')}</label>
      <label><input type="checkbox" id="s-vatc" ${P.vat_confirmed ? 'checked' : ''} ${ed}> ${A('Input VAT rule confirmed by the client', 'قاعدة ضريبة المدخلات مؤكدة من العميل')}</label>
      <label>${A('VAT rate (e.g. 0.15) — only used once confirmed', 'نسبة الضريبة (مثل 0.15) — تُستخدم بعد التأكيد فقط')}<input type="number" step="0.01" id="s-vat" value="${P.vat_rate ?? ''}" ${ed}></label></div></div>
    <div class="card"><h2>${A('Thresholds and limits', 'الحدود')}</h2><div class="grid">
      ${[['price_alert_pct', A('Price alert at (%)', 'تنبيه السعر عند (%)')], ['transfer_sla_hours', A('Receipt SLA (hours)', 'مهلة الاستلام (ساعات)')], ['cash_cap_daily', A('Daily cash limit for cash suppliers (SAR)', 'حد السيولة اليومي لموردي النقد (ريال)')], ['review_days', A('Purchase review cycle (days)', 'دورة مراجعة الشراء (أيام)')]].map(([k, l]) => `<label>${l}<input type="number" id="s-${k}" value="${P[k]}" ${ed}></label>`).join('')}</div></div></div>
    <div class="card" style="margin-top:14px"><h2>${A('Targets and break-even inputs (per branch)', 'المستهدفات ومدخلات نقطة التعادل (لكل فرع)')}</h2><div class="scroll"><table><thead><tr><th>${t('location')}</th><th>${A('Food-cost target %', 'مستهدف تكلفة الطعام %')}</th><th>${A('Monthly fixed costs (SAR)', 'التكاليف الثابتة الشهرية (ريال)')}</th><th>${A('Other variable costs % of sales', 'تكاليف متغيرة أخرى % من المبيعات')}</th></tr></thead><tbody>
      ${branches.map((b) => `<tr><td>${esc(nm(b))}</td><td><input type="number" step="0.5" data-t="${b.id}" value="${P.targets[b.id] ?? ''}" ${ed}></td><td><input type="number" data-f="${b.id}" value="${P.fixed_costs[b.id] ?? ''}" placeholder="${A('not provided', 'غير مقدّم')}" ${ed}></td><td><input type="number" step="0.5" data-o="${b.id}" value="${P.other_variable_pct[b.id] ?? ''}" placeholder="${A('not provided', 'غير مقدّم')}" ${ed}></td></tr>`).join('')}</tbody></table></div>
      ${j.can_edit ? `<button id="ssave" style="margin-top:10px">${t('save')}</button>` : `<p class="small muted">${A('Only the cost controller or an administrator can change policies. Every change is audited.', 'تغيير السياسات لمراقب التكاليف أو المسؤول فقط. وكل تغيير يُدقق.')}</p>`}</div>
    <div class="card" style="margin-top:14px"><h2>${A('About this demo', 'عن هذا العرض')}</h2><p class="small">${A('Free-tier stack: Cloudflare Workers, D1 and static assets; Groq and Workers AI free tiers for reading photos and wording answers, with a daily cap after which everything runs on rules. Each visitor gets a private copy of the fictional data for 48 hours. Production would use the client’s identity provider, a document-AI service and a managed database in-region.', 'بنية مجانية: Cloudflare Workers وD1؛ وطبقات Groq وWorkers AI المجانية لقراءة الصور وصياغة الإجابات مع حد يومي تعمل بعده القواعد وحدها. لكل زائر نسخة خاصة من البيانات الوهمية لمدة 48 ساعة.')}</p><p class="small muted">v${esc(S.version)} · ${A('sandbox', 'النسخة')} ${esc(S.sandbox)}</p></div>`;
    const ap = await api('/api/autopilot/status');
    const box = document.createElement('div'); box.className = 'card'; box.style.marginTop = '14px';
    box.innerHTML = `<h2>${A('Autopilot', 'الطيار الآلي')}</h2><p class="small muted">${A('Each morning it prepares these tasks for the right roles. It never posts stock or money by itself.', 'يجهّز كل صباح هذه المهام للأدوار المناسبة، ولا يرحّل مخزونًا أو مالًا بنفسه.')}</p>
      <div class="grid g2">${ap.kinds.map((k) => `<label><input type="checkbox" data-ap="${k.kind}" ${ap.switches[k.kind] === false ? '' : 'checked'} ${j.can_edit ? '' : 'disabled'}> ${esc(A(k.en, k.ar))}</label>`).join('')}</div>
      ${j.can_edit ? `<button class="ghost" id="ap-save" style="margin-top:8px">${t('save')}</button>` : ''}`;
    main.append(box);
    if ($('#ap-save')) $('#ap-save').onclick = async () => { const sw = Object.fromEntries([.../** @type {NodeListOf<HTMLInputElement>} */ (box.querySelectorAll('[data-ap]'))].map((c) => [c.dataset.ap, c.checked])); try { await api('/api/settings', { body: { autopilot: sw } }); toast(t('done')); autopilot(true); } catch (e) { toast(e.message); } };
    if (!j.can_edit) return;
    $('#ssave').onclick = async () => {
      const v = (id) => $(id).value === '' ? null : Number($(id).value);
      const map = (attr) => Object.fromEntries([...main.querySelectorAll(`[data-${attr}]`)].map((i) => [i.dataset[attr], i.value === '' ? null : Number(i.value)]));
      const body = { valuation: $('#s-val').value, staff_meals: $('#s-staff').value, refunds: $('#s-ref').value, packaging_in_food_cost: $('#s-pack').checked, vat_confirmed: $('#s-vatc').checked, vat_rate: v('#s-vat'),
        price_alert_pct: v('#s-price_alert_pct'), transfer_sla_hours: v('#s-transfer_sla_hours'), cash_cap_daily: v('#s-cash_cap_daily'), review_days: v('#s-review_days'),
        targets: Object.fromEntries(Object.entries(map('t')).filter(([, x]) => x != null)), fixed_costs: map('f'), other_variable_pct: map('o') };
      try { await api('/api/settings', { body }); toast(t('done')); } catch (e) { toast(e.message); }
    };
  },
};
// --- AI tools: the 13 ideas, each with a rules-only path and a clear "draft, a person confirms" step ---------------------
/** @type {[string, string, string, () => boolean][]} */
const AI_IDEAS = [
  ['recipe', 'Recipe card → draft recipe', 'بطاقة وصفة ← مسودة وصفة', () => can('policy_edit') || can('production_record')],
  ['voice', 'Voice logging (Arabic or English)', 'التسجيل الصوتي (عربي أو إنجليزي)', () => can('waste_log') || can('transfer_receive')],
  ['count', 'What to count today', 'ماذا نجرد اليوم', () => true],
  ['message', 'Morning message', 'رسالة الصباح', () => S.locations.some((l) => l.kind === 'branch')],
  ['match', 'Smarter item matching', 'مطابقة أذكى للأصناف', () => can('invoice_review')],
  ['investigate', 'Variance investigator', 'محقق الفروقات', () => (can('assistant') || can('view_group')) && S.locations.some((l) => l.kind === 'branch')],
  ['portion', 'Portion checks', 'فحص الحصص', () => can('waste_log') || can('view_group')],
  ['menu', 'Menu engineering', 'هندسة القائمة', () => can('view_group') || S.user.role === 'branch_manager'],
  ['events', 'Event and party costing', 'تسعير المناسبات والحفلات', () => can('policy_edit') || S.user.role === 'branch_manager'],
  ['forecast', 'Forecast with the Saudi calendar', 'التنبؤ بالتقويم السعودي', () => can('recommend_view')],
  ['suppliers', 'Supplier benchmark and negotiation', 'مقارنة الموردين والتفاوض', () => can('recommend_view')],
  ['expiry', 'Use before expiry', 'الاستخدام قبل انتهاء الصلاحية', () => true],
  ['pos', 'POS pattern alerts', 'تنبيهات أنماط نقاط البيع', () => ['ceo', 'cost_controller', 'branch_manager', 'admin'].includes(S.user.role)],
  ['whatif', 'Price what-if', 'ماذا لو تغيّر السعر', () => can('view_group') || S.user.role === 'branch_manager'],
  ['backtest', 'Forecast quality (backtest)', 'جودة التنبؤ (اختبار رجعي)', () => can('recommend_view') || can('view_group') || can('waste_log')],
];
const myBranch = () => S.locations.find((l) => l.kind === 'branch')?.id || S.locations[0]?.id;
const fileB64 = (f) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(f); });
const AI = {
  whatif: whatIfPanel, backtest: backtestPanel,
  async recipe(el) {
    const smp = await api('/api/ai/recipe-samples');
    el.innerHTML = `<div class="row">${Object.entries(smp.samples).map(([k, v]) => `<button class="ghost small" data-rs="${k}">${esc(v.title)}</button>`).join('')}</div>
      <textarea id="rc-text" rows="5" style="width:100%;margin-top:8px" placeholder="${A('Paste or type a recipe card (first line: the dish; then one ingredient per line)', 'الصق بطاقة الوصفة (السطر الأول: الصنف ثم مكوّن في كل سطر)')}"></textarea>
      <div class="row"><input type="file" id="rc-file" accept="image/png,image/jpeg,image/webp" capture="environment"><button id="rc-go">${A('Draft the recipe', 'صغ مسودة الوصفة')}</button></div><div id="rc-out"></div>`;
    el.querySelectorAll('[data-rs]').forEach((b) => b.onclick = () => ($('#rc-text').value = smp.samples[b.dataset.rs].text));
    $('#rc-go').onclick = async () => {
      const f = $('#rc-file').files[0];
      try {
        const r = await api('/api/ai/recipe-draft', { body: f ? { data: await fileB64(f), mime: f.type } : { text: $('#rc-text').value } });
        $('#rc-out').innerHTML = `<p class="small">${A('Dish', 'الصنف')}: <b>${esc(r.dish || '—')}</b> → ${r.menu_item_id ? `<span class="ref">${esc(r.menu_item_id)}</span>` : pill(A('not on the menu', 'غير موجود في القائمة'), 'warn')} · ${A('portions', 'حصص')} ${r.portions} · ${A('read by', 'قرأها')} <code>${esc(r.by)}</code></p>
          <table><thead><tr><th>${A('As written', 'كما كُتب')}</th><th>${t('item')}</th><th class="n">${A('Per portion', 'للحصة')}</th><th class="n">${t('confidence')}</th></tr></thead><tbody>${r.lines.map((l) => `<tr><td>${esc(l.text)}</td><td>${l.item_id ? `<span class="ref">${esc(l.item_id)}</span> ${esc(l.name_en)}` : pill(A('choose', 'اختر'), 'bad')}${l.note ? `<div class="small" style="color:var(--warn)">${esc(l.note)}</div>` : ''}</td><td class="n">${num(l.qty_base, 3)}</td><td class="n">${Math.round(l.confidence * 100)}%</td></tr>`).join('')}</tbody></table>
          ${r.warnings.map((w) => `<div class="check info">${esc(w)}</div>`).join('')}
          ${r.menu_item_id && can('policy_edit') && r.lines.every((l) => l.item_id && l.qty_base != null) ? `<div class="row"><label>${A('Effective from', 'يسري من')} <input type="date" id="rc-from" value="${S.period[0]}"></label><button id="rc-save">${A('Save as recipe version', 'احفظ كإصدار وصفة')}</button></div>` : ''}`;
        if ($('#rc-save')) $('#rc-save').onclick = async () => { try { const s2 = await api('/api/recipes', { body: { menu_item_id: r.menu_item_id, effective_from: $('#rc-from').value, note: `Drafted from a recipe card (${r.by}), reviewed by ${S.user.id}`, lines: r.lines.map((l) => ({ item_id: l.item_id, qty: l.qty_base })) } }); toast(`v${s2.version} ${A('saved', 'حُفظ')}`); } catch (e) { toast(e.message); } };
      } catch (e) { toast(e.message); }
    };
  },
  async voice(el) {
    const l0 = S.user.locations.find((x) => x !== '*') || myBranch();
    el.innerHTML = `<div class="row"><label>${t('location')} ${locSelect('vo-loc', l0, ['branch', 'kitchen', 'warehouse'])}</label><button id="vo-mic" class="ghost">🎙 ${A('Hold to talk', 'اضغط للتحدث')}</button></div>
      <div class="row" style="margin-top:6px"><input id="vo-text" style="flex:1;min-width:240px" placeholder="${A('e.g. رميت ٢ كيلو طماطم خربانة, or: received 40 kg minced beef, 1 short', 'مثال: رميت ٢ كيلو طماطم خربانة، أو: وصل ٤٠ كيلو لحم مفروم ناقص ١')}"><button id="vo-go">${A('Read it', 'افهمها')}</button></div>
      <div class="row small" style="margin-top:6px">${['رميت ٢ كيلو طماطم خربانة', 'threw away half a kilo of lettuce, spoiled', 'وصل ٤٠ كيلو لحم مفروم، ناقص ١', 'burnt 3 burger buns'].map((x) => `<button class="ghost small" data-vx="${esc(x)}">${esc(x)}</button>`).join('')}</div><div id="vo-out"></div>`;
    el.querySelectorAll('[data-vx]').forEach((b) => b.onclick = () => { $('#vo-text').value = b.dataset.vx; $('#vo-go').click(); });
    const show = (r) => {
      const ok2 = !r.missing.length;
      $('#vo-out').innerHTML = `<div class="card" style="margin-top:8px"><p><b>${r.kind === 'waste' ? A('Waste', 'هدر') : r.kind === 'receipt' ? A('Receipt', 'استلام') : '?'}</b>: ${esc(r.name_en || '—')} ${r.qty_base != null ? `· ${num(r.qty_base, 3)}` : ''} ${r.reason ? `· ${esc(r.reason)}` : ''} ${r.transfer_code ? `· ${esc(r.transfer_code)} ${A('received', 'المستلم')} ${num(r.received)} ${A('short', 'العجز')} ${num(r.short)}` : ''}</p>
        <p class="small muted">“${esc(r.text)}” · ${A('understood by', 'فهمها')} <code>${esc(r.by)}</code>${r.heard_by ? ` · ${A('heard by', 'سمعها')} <code>${esc(r.heard_by)}</code>` : ''} · ${t('confidence')} ${Math.round(r.confidence * 100)}%</p>
        ${r.missing.map((m) => `<div class="check warn">${esc(m)}</div>`).join('')}${ok2 ? `<button id="vo-ok">${t('confirm')}</button>` : ''}</div>`;
      if ($('#vo-ok')) $('#vo-ok').onclick = async () => {
        try {
          if (r.kind === 'waste') await api('/api/waste', { body: { location: r.location, item_id: r.item_id, qty: r.qty_base, reason: r.reason } });
          else await api(`/api/transfers/${r.transfer_id}/receive`, { body: { lines: [{ item_id: r.item_id, received: r.received, damaged: r.damaged || 0 }], request_id: crypto.randomUUID() } });
          toast(t('done')); $('#vo-out').innerHTML = '';
        } catch (e) { toast(e.message); }
      };
    };
    $('#vo-go').onclick = async () => { try { show(await api('/api/ai/voice', { body: { text: $('#vo-text').value, location: $('#vo-loc').value } })); } catch (e) { toast(e.message); } };
    let rec = null, chunks = [];
    const mic = $('#vo-mic');
    const start = async () => { try { const st = await navigator.mediaDevices.getUserMedia({ audio: true }); rec = new MediaRecorder(st); chunks = []; rec.ondataavailable = (e) => chunks.push(e.data); rec.onstop = async () => { st.getTracks().forEach((x) => x.stop()); const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' }); const b64 = await fileB64(blob); try { show(await api('/api/ai/voice', { body: { audio: b64, mime: blob.type, location: $('#vo-loc').value } })); } catch (e) { toast(e.message); } }; rec.start(); mic.textContent = '● ' + A('Listening… release to stop', 'أستمع… اترك للإيقاف'); } catch { toast(A('Microphone not available: type instead', 'الميكروفون غير متاح: اكتب بدلًا من ذلك')); } };
    const stop = () => { if (rec && rec.state === 'recording') { rec.stop(); mic.textContent = '🎙 ' + A('Hold to talk', 'اضغط للتحدث'); } };
    mic.onpointerdown = start; mic.onpointerup = stop; mic.onpointerleave = stop;
  },
  async count(el) {
    const l = S.locations.find((x) => x.kind === 'branch')?.id || S.locations[0].id;
    el.innerHTML = `<div class="row">${locSelect('cp-loc', l)}</div><div id="cp-out"></div>`;
    const draw = async () => { const r = await api(`/api/ai/count-plan?loc=${$('#cp-loc').value}`); $('#cp-out').innerHTML = `<ol>${r.items.map((x) => `<li><b>${esc(nm(x))}</b> <span class="small muted">(${num(x.on_hand)} ${esc(x.unit)} ${A('on the book', 'دفتريًا')})</span><div class="small">${x.reasons.map(esc).join(' · ')}</div></li>`).join('')}</ol><p class="small muted">${A('Count these in Inventory → Count items here. A different person approves the count.', 'اجرد هذه من المخزون ← جرد أصناف هنا. يعتمد الجرد شخص آخر.')}</p><a href="#inventory/${$('#cp-loc').value}">${A('Go to inventory →', 'إلى المخزون ←')}</a>`; };
    $('#cp-loc').onchange = draw; await draw();
  },
  async message(el) {
    el.innerHTML = `<div class="row">${locSelect('mm-loc', myBranch(), ['branch'])}<select id="mm-lang"><option value="ar" ${lang === 'ar' ? 'selected' : ''}>العربية</option><option value="en" ${lang === 'en' ? 'selected' : ''}>English</option></select><button id="mm-go">${A('Write it', 'اكتبها')}</button></div><div id="mm-out"></div>`;
    $('#mm-go').onclick = async () => { try { const r = await api(`/api/ai/brief-message?loc=${$('#mm-loc').value}&lang=${$('#mm-lang').value}`);
      $('#mm-out').innerHTML = `<pre class="note" dir="auto" style="white-space:pre-wrap;font:inherit">${esc(r.text)}</pre><p class="small muted">${A('Written by', 'كتبها')} <code>${esc(r.by)}</code> · ${esc(r.channel_note)}</p><div class="row"><button class="ghost small" id="mm-copy">${A('Copy', 'نسخ')}</button><a href="mailto:?subject=${encodeURIComponent('Morning brief')}&body=${encodeURIComponent(r.text)}">${A('Open in email', 'افتح في البريد')}</a></div>`;
      $('#mm-copy').onclick = () => navigator.clipboard?.writeText(r.text).then(() => toast(t('done'))); } catch (e) { toast(e.message); } };
    $('#mm-go').click();
  },
  async match(el) {
    el.innerHTML = `<div class="row"><input id="mt-d" style="flex:1;min-width:220px" value="صدور دجاج طازجة"><button id="mt-go">${A('Match', 'طابق')}</button></div><div class="row small">${['جبنة موزاريلا مبشورة', 'تشيدر شرائح', 'زيت دوار الشمس ١٨ لتر', 'BEEF MINCE 20% FAT'].map((x) => `<button class="ghost small" data-mt="${esc(x)}">${esc(x)}</button>`).join('')}</div><div id="mt-out"></div>`;
    el.querySelectorAll('[data-mt]').forEach((b) => b.onclick = () => { $('#mt-d').value = b.dataset.mt; $('#mt-go').click(); });
    $('#mt-go').onclick = async () => { try { const r = await api('/api/ai/match', { body: { desc: $('#mt-d').value } });
      const list = (c) => c.map((x) => `${esc(x.name_en)} <span class="small muted">${Math.round(x.score * 100)}%</span>`).join(' · ');
      $('#mt-out').innerHTML = `<p><b>${A('Words and vocabulary', 'الكلمات والمفردات')}</b>: ${r.lexical.via === 'supplier_map' ? A('known supplier description', 'وصف مورد معروف') : list(r.lexical.candidates) || '—'}</p><p><b>${A('Embeddings', 'التضمينات')}</b>: ${r.semantic ? list(r.semantic.candidates) : esc(r.note)}</p>`; } catch (e) { toast(e.message); } };
    $('#mt-go').click();
  },
  async investigate(el) {
    el.innerHTML = `<div class="row">${locSelect('iv-loc', myBranch(), ['branch'])}<button id="iv-go">${A('Investigate', 'حقّق')}</button></div><div id="iv-out"></div>`;
    $('#iv-go').onclick = async () => { const r = await api(`/api/ai/investigate?loc=${$('#iv-loc').value}`);
      $('#iv-out').innerHTML = `<p class="small muted">${esc(r.note)} ${t('gap_to_target')}: ${gapPill(r.gap_to_target_pts)}</p><ol>${r.hypotheses.map((h) => `<li style="margin-bottom:10px"><b>${esc(h.title)}</b> ${pill(h.strength, h.strength === 'strong' ? 'bad' : h.strength === 'moderate' ? 'warn' : '')}<ul class="small">${h.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul><div class="small"><b>${A('Check', 'التحقق')}:</b> ${esc(h.check)}</div></li>`).join('')}</ol>`; };
    $('#iv-go').click();
  },
  async portion(el) {
    const r = await api('/api/ai/portions'), l0 = S.user.locations.find((x) => x !== '*') || myBranch();
    const opts = r.menu.flatMap((m) => m.items.map((i) => `<option value="${m.id}|${i.item_id}">${esc(nm(m))} · ${esc(i.name_en)} (${num(i.standard_g, 0)} g)</option>`)).join('');
    el.innerHTML = `<table><thead><tr><th>${t('location')}</th><th>${A('Dish · ingredient', 'الصنف · المكوّن')}</th><th class="n">${A('Checks', 'الفحوص')}</th><th class="n">${A('Standard', 'المعيار')}</th><th class="n">${A('Average', 'المتوسط')}</th><th></th></tr></thead><tbody>${r.summary.map((x) => `<tr><td>${esc(locName(x.location_id))}</td><td>${esc(x.name)} · ${esc(x.item)}</td><td class="n">${x.n}</td><td class="n">${num(x.standard_g, 0)} g</td><td class="n">${num(x.avg_g, 0)} g (${num(x.avg_pct, 0)}%)</td><td>${x.flag ? pill(x.flag === 'over' ? A('over-portioned', 'حصة زائدة') : A('under', 'حصة ناقصة'), 'bad') : ''}</td></tr>`).join('')}</tbody></table>
      <h3 style="margin-top:10px">${A('Weigh a portion', 'زن حصة')}</h3><div class="row"><label>${t('location')} ${locSelect('pc-loc', l0, ['branch'])}</label><select id="pc-di">${opts}</select><input type="number" id="pc-g" placeholder="g" min="1"><button id="pc-save">${t('save')}</button></div>
      <h3 style="margin-top:10px">${A('Or estimate from a photo of the plate', 'أو قدّر من صورة الطبق')}</h3><div class="row">${Object.entries(r.samples).map(([k, v]) => `<button class="ghost small" data-ps="${k}">${esc(v.title)}</button>`).join('')}<input type="file" id="pc-file" accept="image/png,image/jpeg,image/webp" capture="environment"><button class="ghost" id="pc-photo">${A('Estimate', 'قدّر')}</button></div><div id="pc-out"></div>
      <p class="small muted">${A('Photos are of food only, never of people. A photo estimate below 60% confidence is “inconclusive” and is not recorded unless a person confirms it.', 'الصور للطعام فقط وليست للأشخاص. التقدير بثقة أقل من 60٪ «غير حاسم» ولا يُسجّل إلا إذا أكده شخص.')}</p>`;
    $('#pc-save').onclick = async () => { const [m, i] = $('#pc-di').value.split('|'); try { const x = await api('/api/ai/portions', { body: { location: $('#pc-loc').value, menu_item_id: m, item_id: i, measured_g: Number($('#pc-g').value), method: 'scale' } }); toast(`${num(x.pct, 0)}% ${A('of standard', 'من المعيار')}`); route(); } catch (e) { toast(e.message); } };
    const estimate = async (body) => { try { const x = await api('/api/ai/portions/estimate', { body }); if (!x.ok) return toast(x.error);
      $('#pc-out').innerHTML = `<p>${A('Estimate', 'التقدير')}: <b>${num(x.estimate_g, 0)} g</b> vs ${num(x.standard_g, 0)} g (${num(x.pct, 0)}%) · ${t('confidence')} ${Math.round(x.confidence * 100)}% · <code>${esc(x.by)}</code> ${x.conclusive ? '' : pill(A('inconclusive', 'غير حاسم'), 'warn')}</p><button class="ghost small" id="pc-rec">${A('Record this estimate', 'سجّل هذا التقدير')}</button>`;
      $('#pc-rec').onclick = async () => { try { await api('/api/ai/portions', { body: { location: $('#pc-loc').value, menu_item_id: body.menu_item_id, item_id: body.item_id, measured_g: x.estimate_g, method: 'photo', confidence: x.confidence, confirmed: !x.conclusive && confirm(A('The estimate is inconclusive. Record it anyway as confirmed by you?', 'التقدير غير حاسم. هل تسجله بتأكيدك؟')) } }); toast(t('done')); route(); } catch (e) { toast(e.message); } }; } catch (e) { toast(e.message); } };
    el.querySelectorAll('[data-ps]').forEach((b) => b.onclick = () => { const s2 = r.samples[b.dataset.ps]; estimate({ sample: b.dataset.ps, menu_item_id: s2.menu_item_id, item_id: s2.item_id }); });
    $('#pc-photo').onclick = async () => { const f = $('#pc-file').files[0]; if (!f) return toast(A('Choose a photo', 'اختر صورة')); const [m, i] = $('#pc-di').value.split('|'); estimate({ data: await fileB64(f), mime: f.type, menu_item_id: m, item_id: i }); };
  },
  async menu(el) {
    el.innerHTML = `<div class="row">${can('view_group') ? `<select id="me-loc"><option value="">${t('group')}</option>${S.locations.filter((l) => l.kind === 'branch').map((l) => `<option value="${l.id}">${esc(nm(l))}</option>`).join('')}</select>` : locSelect('me-loc', myBranch(), ['branch'])}
      <label>${A('If', 'إذا')} <select id="me-item"><option value="I-CHK">Chicken breast</option><option value="I-MOZ">Mozzarella</option><option value="I-BEEF">Minced beef</option><option value="I-OIL">Frying oil</option></select></label><label>${A('changes by', 'تغيّر بنسبة')} <input type="number" id="me-pct" value="15" style="width:70px">%</label><button id="me-go">${A('Show', 'اعرض')}</button></div><div id="me-out"></div>`;
    $('#me-go').onclick = async () => { const r = await api(`/api/ai/menu?loc=${$('#me-loc').value}&item=${$('#me-item').value}&pct=${$('#me-pct').value}`);
      const cls = { star: A('star', 'نجم'), plowhorse: A('plowhorse', 'حصان عمل'), puzzle: A('puzzle', 'لغز'), dog: A('dog', 'ضعيف') };
      $('#me-out').innerHTML = `<div class="scroll"><table><thead><tr><th>${A('Dish', 'الصنف')}</th><th class="n">${A('Price', 'السعر')}</th><th class="n">${A('Cost', 'التكلفة')}</th><th class="n">${A('Food cost', 'نسبة التكلفة')}</th><th class="n">${A('Margin', 'الهامش')}</th><th class="n">${A('Mix', 'الحصة')}</th><th>${A('Class', 'التصنيف')}</th></tr></thead><tbody>${r.rows.map((x) => `<tr><td>${esc(nm(x))}</td><td class="n">${num(x.price)}</td><td class="n">${num(x.cost)}</td><td class="n">${pct(x.food_cost_pct)}</td><td class="n">${num(x.margin)}</td><td class="n">${pct(x.mix_pct)}</td><td>${pill(cls[x.class], x.class === 'star' ? 'good' : x.class === 'dog' ? 'bad' : 'blue')}</td></tr>`).join('')}</tbody></table></div>
        ${r.scenario ? `<h3 style="margin-top:10px">${esc(r.scenario.name_en)} ${r.scenario.pct > 0 ? '+' : ''}${r.scenario.pct}%: ${A('dishes affected', 'الأصناف المتأثرة')}</h3>${r.scenario.options.map((o) => `<div class="card" style="margin-bottom:8px"><b>${esc(o.name_en)}</b> ${pct(o.pct_before)} → ${pct(o.pct_after)} ${o.over_target ? pill(A('over target', 'فوق المستهدف'), 'bad') : ''}<ul class="small">${o.options.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}` : ''}<p class="small muted">${esc(r.method)}</p>`; };
    $('#me-go').click();
  },
  async events(el) {
    el.innerHTML = `<div class="row"><label>${t('location')} ${locSelect('ev-loc', myBranch(), ['branch'])}</label></div><textarea id="ev-t" rows="2" style="width:100%" placeholder="80 guests, shawarma plates and fattoush, Thursday"></textarea><div class="row small">${['80 guests, shawarma plates and fattoush, Thursday', 'حفلة ٥٠ شخص يوم الخميس: صحن شاورما وسلطة فتوش وكيكة', '30 guests, lobster thermidor, tomorrow'].map((x) => `<button class="ghost small" data-ev="${esc(x)}">${esc(x)}</button>`).join('')}</div><button id="ev-go">${A('Cost it', 'سعّرها')}</button><div id="ev-out"></div><h3 style="margin-top:12px">${A('Planned events', 'المناسبات المخططة')}</h3><div id="ev-list"></div>`;
    el.querySelectorAll('[data-ev]').forEach((b) => b.onclick = () => { $('#ev-t').value = b.dataset.ev; $('#ev-go').click(); });
    const list = async () => { const r = await api('/api/ai/events'); $('#ev-list').innerHTML = r.events.length ? `<ul class="list">${r.events.map((e) => `<li>${esc(e.date)} · ${esc(e.title)} · ${e.guests} ${A('guests', 'ضيف')} · ${A('cost', 'التكلفة')} ${money(e.cost)} · ${A('quote', 'السعر المقترح')} ${money(e.quote)}</li>`).join('')}</ul>` : `<p class="small muted">${t('empty')}</p>`; };
    $('#ev-go').onclick = async () => { try { const r = await api('/api/ai/event-draft', { body: { text: $('#ev-t').value, location: $('#ev-loc').value } });
      $('#ev-out').innerHTML = `<div class="card" style="margin-top:8px"><p><b>${esc(r.title)}</b> · ${r.guests ?? '?'} ${A('guests', 'ضيف')} · ${esc(r.date || '?')} · <code>${esc(r.by)}</code></p><table><tbody>${r.dishes.map((x) => `<tr><td>${esc(x.name_en)}</td><td class="n">${x.portions} × ${money(x.cost_per_portion)}</td></tr>`).join('')}<tr><td><b>${A('Food cost', 'تكلفة الطعام')}</b></td><td class="n"><b>${money(r.cost)}</b></td></tr><tr><td>${A('Quote at', 'السعر عند')} ${r.target_pct}% ${A('food cost (before VAT)', 'تكلفة طعام (قبل الضريبة)')}</td><td class="n">${money(r.quote_net)}</td></tr></tbody></table>
        <details><summary>${A('Ingredients', 'المكونات')} (${r.lines.length})</summary><ul class="small">${r.lines.map((l) => `<li>${esc(l.name_en)}: ${num(l.qty_base)} ${esc(l.unit)}</li>`).join('')}</ul></details>${r.warnings.map((w) => `<div class="check warn">${esc(w)}</div>`).join('')}
        ${r.guests && r.date && r.dishes.length ? `<button id="ev-save">${A('Add to planned demand', 'أضفها للطلب المخطط')}</button>` : ''}</div>`;
      if ($('#ev-save')) $('#ev-save').onclick = async () => { try { const x = await api('/api/ai/events', { body: { draft: r } }); toast(x.note); list(); } catch (e) { toast(e.message); } }; } catch (e) { toast(e.message); } };
    list();
  },
  async forecast(el) {
    el.innerHTML = `<div class="row">${locSelect('fc-loc', myBranch(), ['branch', 'kitchen'])}<select id="fc-item">${['I-BEEF', 'I-MOZ', 'P-CHKCOOK', 'I-BUN', 'I-LET', 'I-CHK'].map((x) => `<option>${x}</option>`).join('')}</select><button id="fc-go">${A('Forecast', 'تنبأ')}</button></div><div id="fc-out"></div>`;
    $('#fc-go').onclick = async () => { try { const r = await api(`/api/ai/forecast?loc=${$('#fc-loc').value}&item=${$('#fc-item').value}`), f = r.forecast;
      const max = Math.max(...r.history.map((x) => x.qty), ...f.daily.map((x) => x.qty), 1);
      const bar = (q, c) => `<span style="display:inline-block;width:6px;height:${Math.max(2, (q / max) * 60)}px;background:${c};margin-inline-end:2px;vertical-align:bottom" title="${num(q)}"></span>`;
      $('#fc-out').innerHTML = `<div style="height:66px;margin:8px 0">${r.history.map((x) => bar(x.qty, 'var(--blue)')).join('')}${f.daily.map((x) => bar(x.qty, 'var(--amber)')).join('')}</div><p class="small">${A('Blue: last 4 weeks (recipe usage). Orange: next 14 days.', 'الأزرق: آخر 4 أسابيع. البرتقالي: 14 يومًا القادمة.')} ${A('Chosen', 'المختار')}: <b>${esc(f.chosen.replace(/_/g, ' '))}</b> · ${A('error on the last week', 'الخطأ في الأسبوع الأخير')}: ${Object.entries(f.scores).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v == null ? '—' : v + '%'}`).join(' · ')}</p><p class="small muted">${esc(f.note)} ${A('Today', 'اليوم')}: ${esc(r.today.names.join(', ') || A('no special day', 'لا مناسبة'))} (Hijri ${r.today.hijri_day}/${r.today.hijri_month})</p>
        <p class="small">${f.daily.filter((x) => x.flags.length).map((x) => `${x.date}: ${x.flags.join(', ')}`).join(' · ')}</p>`; } catch (e) { toast(e.message); } };
    $('#fc-go').click();
  },
  async suppliers(el) {
    const r = await api('/api/ai/suppliers'), sn = (id) => nm(r.suppliers.find((s) => s.id === id));
    el.innerHTML = `<h3>${A('Cheaper source for the same item', 'مصدر أرخص لنفس الصنف')}</h3>${r.alternatives.map((a) => `<div class="card" style="margin-bottom:8px"><b>${esc(a.name_en)}</b>: ${esc(sn(a.current.supplier_id))} ${money(a.current.price)}/${esc(a.unit)} → ${esc(sn(a.alternative.supplier_id))} ${money(a.alternative.price)} (${esc(a.alternative.source)}) · ${A('about', 'حوالي')} ${money(a.saving_month)}/${A('month', 'شهر')}<div class="small muted">${esc(a.note)}</div><button class="ghost small" data-ng="${a.item_id}">${A('Draft a price-review email', 'صغ رسالة مراجعة سعر')}</button></div>`).join('') || `<p class="muted">${t('empty')}</p>`}
      <h3>${A('Slow price creep', 'الزحف التدريجي للسعر')}</h3>${r.creep.map((c) => `<div class="card" style="margin-bottom:8px"><b>${esc(c.name_en)}</b> (${esc(sn(c.supplier_id))}): ${money(c.from)} → ${money(c.to)} ${A('over', 'خلال')} ${c.invoices} ${A('invoices', 'فواتير')} · +${num(c.pct_per_30_days, 1)}% ${A('per 30 days', 'كل 30 يومًا')}, ${A('no single step above', 'دون قفزة تتجاوز')} ${num(c.largest_single_step_pct, 1)}% <button class="ghost small" data-ng="${c.item_id}">${A('Draft email', 'صغ رسالة')}</button></div>`).join('') || `<p class="muted">${t('empty')}</p>`}<div id="ng-out"></div><p class="small muted">${esc(r.basis)}</p>`;
    el.querySelectorAll('[data-ng]').forEach((b) => b.onclick = async () => { try { const x = await api('/api/ai/negotiation', { body: { item_id: b.dataset.ng, lang } }); $('#ng-out').innerHTML = `<pre class="note" dir="auto" style="white-space:pre-wrap;font:inherit">${esc(x.text)}</pre><p class="small muted">${esc(x.note)} · <code>${esc(x.by)}</code></p>`; } catch (e) { toast(e.message); } });
  },
  async expiry(el) {
    const r = await api('/api/ai/expiry');
    el.innerHTML = r.flags.length ? `<ul class="list">${r.flags.map((f) => `<li><b>${esc(nm(f))}</b> · ${esc(locName(f.location_id))} · ${num(f.on_hand)} ${esc(f.unit)} · ${A('about', 'حوالي')} ${num(f.surplus)} ${A('will not be used in time', 'لن يُستخدم في الوقت')} · ${f.days_left} ${A('day(s) left', 'يوم متبقٍ')}
      <div class="small">${f.dishes.length ? `${A('Special', 'عرض خاص')}: ${f.dishes.map((x) => `${esc(x.name_en)} (${x.portions_to_use} ${A('portions', 'حصة')})`).join(' · ')}` : ''}${f.transfer ? ` · ${A('or transfer to', 'أو حوّله إلى')} ${esc(locName(f.transfer.to))} (${A('uses', 'يستهلك')} ${num(f.transfer.daily_use)}/${A('day', 'يوم')})` : ''}${!f.dishes.length && !f.transfer ? A('No dish uses this code: likely dead stock under an old item code.', 'لا يستخدمه أي صنف: غالبًا مخزون راكد تحت كود قديم.') : ''}</div></li>`).join('')}</ul><p class="small muted">${esc(r.flags[0].basis)}</p>` : `<p class="muted">${A('Nothing at risk.', 'لا شيء معرض للانتهاء.')}</p>`;
  },
  async pos(el) {
    const r = await api('/api/ai/pos-patterns');
    if (!r.enabled) { el.innerHTML = `<div class="check info">${esc(r.reason)}</div>${can('policy_edit') ? `<button class="ghost" id="pos-on">${A('Enable (I confirm an HR policy is in place)', 'تفعيل (أؤكد وجود سياسة موارد بشرية)')}</button>` : ''}`; if ($('#pos-on')) $('#pos-on').onclick = async () => { if (!confirm(A('Enable POS pattern alerts? Confirm the client has an agreed HR policy for reviewing them.', 'تفعيل تنبيهات أنماط نقاط البيع؟ أكد وجود سياسة موارد بشرية متفق عليها.'))) return; await api('/api/settings', { body: { pos_patterns_enabled: true } }); toast(t('done')); route(); }; return; }
    el.innerHTML = r.patterns.length ? `<ul class="list">${r.patterns.map((x) => `<li><b>${esc(x.code)}</b> · ${esc(locName(x.location_id))} · ${esc(x.shift)} · ${esc(x.wording)} <span class="small muted">p=${x.p_value}</span></li>`).join('')}</ul>` : `<p class="muted">${esc(r.reason || A('No pattern above the rule.', 'لا نمط يتجاوز القاعدة.'))}</p>`;
    el.innerHTML += `<p class="small muted">${esc(r.rule || '')} ${A('Pseudonymous codes only; review with the void reasons and the HR policy.', 'رموز مستعارة فقط؛ تُراجع مع أسباب الإلغاء وسياسة الموارد البشرية.')}</p>`;
  },
};
Object.assign(VIEWS, { close: closeView, orders: ordersView, suppliers: suppliersView, returns: returnsView, people: peopleView, service: serviceView });

VIEWS.ai = async (main, args) => {
  const list = AI_IDEAS.filter(([, , , ok]) => ok());
  main.innerHTML = head(A('AI tools', 'أدوات الذكاء الاصطناعي'), A('Thirteen AI features. Each one drafts or ranks; rules compute the numbers; a person confirms anything that changes stock, money or records. Every one also works with no model.', 'ثلاث عشرة ميزة: كل منها يصوغ أو يرتب، والقواعد تحسب الأرقام، والشخص يؤكد أي تغيير على المخزون أو المال أو السجلات. وكلها تعمل حتى دون نموذج.')) +
    `<div class="row" style="margin-bottom:12px">${list.map(([k, en, ar], i) => `<a class="pill blue" href="#ai/${k}">${i + 1}. ${esc(A(en, ar))}</a>`).join(' ')}</div>` +
    list.map(([k, en, ar]) => `<div class="card" id="ai-${k}" style="margin-bottom:14px"><h2>${esc(A(en, ar))}</h2><div data-ai="${k}"><p class="muted">${t('loading')}</p></div></div>`).join('');
  for (const [k] of list) { const el = main.querySelector(`[data-ai="${k}"]`); try { await AI[k](el); } catch (e) { el.innerHTML = `<p class="muted">${esc(e.message)}</p>`; } }
  if (args[0]) document.getElementById(`ai-${args[0]}`)?.scrollIntoView({ block: 'start' });
};

VIEWS.profit = async (main) => {
  const j = await api('/api/ai/profit');
  const area = { sales: A('Sales', 'المبيعات'), cost: A('Cost', 'التكلفة'), waste: A('Waste', 'الهدر'), quality: A('Quality', 'الجودة') };
  const DAY_AR = { Sunday: 'أحد', Monday: 'اثنين', Tuesday: 'ثلاثاء', Wednesday: 'أربعاء', Thursday: 'خميس', Friday: 'جمعة', Saturday: 'سبت' };
  const conf = (c) => pill(t(c), c === 'high' ? 'good' : c === 'medium' ? 'warn' : '');
  const branchCard = (b) => `<div class="card"><h2>${esc(locName(b.location))}</h2>
    <div class="grid g3"><div class="kpi"><div class="l">${A('Net sales / month', 'صافي المبيعات شهريًا')}</div><div class="v">${money(b.net_sales_month)}</div></div>
    <div class="kpi"><div class="l">${A('Gross profit / month', 'إجمالي الربح شهريًا')}</div><div class="v">${money(b.gross_profit_month)}</div><div class="s">${pct(b.gp_pct)} ${A('after food cost', 'بعد تكلفة الطعام')}</div></div>
    <div class="kpi"><div class="l">${A('Food cost', 'تكلفة الطعام')}</div><div class="v">${pct(b.food_cost_pct)}</div></div></div>
    <p class="small" style="margin-top:8px"><b>${A('Average day by weekday', 'متوسط اليوم حسب أيام الأسبوع')}:</b> ${b.weekdays.map((w) => `${esc(A(w.day.slice(0, 3), DAY_AR[w.day]))} <span style="color:${w.vs_average_pct < -8 ? 'var(--bad)' : w.vs_average_pct > 8 ? 'var(--good)' : 'inherit'}">${w.vs_average_pct > 0 ? '+' : ''}${num(w.vs_average_pct, 0)}%</span>`).join(' · ')}</p>
    <p class="small"><b>${A('Top profit contributors', 'الأكثر مساهمة في الربح')}:</b> ${b.top_contributors.map((x) => `${esc(nm(x))} (${A('margin', 'هامش')} ${money(x.margin)})`).join(' · ')}</p>
    <p class="small"><b>${A('Quality', 'الجودة')}:</b> ${A('refunds', 'المرتجعات')} ${num(b.quality.refunds_per_1000)} · ${A('comps', 'المجاني')} ${num(b.quality.comps_per_1000)} · ${A('voids', 'الملغاة')} ${num(b.quality.voids_per_1000)} ${A('per 1,000 sold', 'لكل 1000 مباع')} · ${A('portions within ±10%', 'الحصص ضمن ±10٪')}: ${b.quality.portion_compliance_pct == null ? '—' : pct(b.quality.portion_compliance_pct)}</p></div>`;
  const oppRow = (o) => `<tr><td><input type="checkbox" data-op="${esc(o.id)}" ${o.gp_month > 0 && !o.one_off ? 'checked' : ''} aria-label="${esc(o.title)}"></td>
    <td>${pill(area[o.area], o.area === 'sales' ? 'good' : o.area === 'quality' ? 'blue' : 'warn')}</td>
    <td><b>${esc(o.title)}</b><div class="small muted">${esc(o.method)}</div><details class="small"><summary>${A('How, KPI and guardrail', 'الطريقة والمؤشر وضابط الجودة')}</summary><ul>${o.actions.map((a) => `<li>${esc(a)}</li>`).join('')}</ul><div>${A('Track', 'المؤشر')}: ${esc(o.kpi)}</div><div>${A('Guardrail', 'ضابط الجودة')}: ${esc(o.guardrail)}</div>${o.overlaps ? `<div class="muted">${A('Overlaps with', 'يتداخل مع')} ${esc(o.overlaps)}: ${A('counted once', 'يُحسب مرة واحدة')}</div>` : ''}</details></td>
    <td class="n">${money(o.gp_month)}${o.one_off ? `<div class="small muted">${A('one-off', 'لمرة واحدة')}</div>` : ''}</td><td>${conf(o.confidence)}</td><td>${esc(o.effort)}</td><td class="small">${esc(o.owner)}</td></tr>`;
  main.innerHTML = head(A('Profit studio', 'استوديو الأرباح'), esc(j.note)) + `
  <div class="grid ${j.branches.length > 1 ? 'g2' : ''}">${j.branches.map(branchCard).join('')}</div>
  <div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2>${A('Profit plan', 'خطة الأرباح')}</h2><div class="row"><button class="ghost small" id="pf-all">${A('Select all', 'تحديد الكل')}</button><button id="pf-sim">${A('What if we do the selected?', 'ماذا لو نفذنا المحدد؟')}</button></div></div>
    <div id="pf-sim-out"></div>
    <div class="scroll"><table><thead><tr><th></th><th>${A('Area', 'المجال')}</th><th>${A('Opportunity', 'الفرصة')}</th><th class="n">${A('SAR / month', 'ريال شهريًا')}</th><th>${t('confidence')}</th><th>${A('Effort', 'الجهد')}</th><th>${A('Owner', 'المسؤول')}</th></tr></thead><tbody>${j.opportunities.map(oppRow).join('')}</tbody></table></div></div>
  <div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2>${A('Advisor note', 'ملاحظة المستشار')}</h2><button class="ghost small" id="pf-adv">${A('Write it', 'اكتبها')}</button></div><div id="pf-adv-out" class="muted small">${A('A short, numbered plan from the top opportunities.', 'خطة مختصرة مرقمة من أهم الفرص.')}</div></div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>${A('Grow sales', 'زيادة المبيعات')}</h2>
      <h3>${A('Add-on sales vs the best branch', 'المبيعات الإضافية مقارنة بأفضل فرع')}</h3>${j.attach.length ? `<ul class="small">${j.attach.map((a) => `<li><b>${esc(a.name_en)}</b> · ${esc(locName(a.location))}: ${num(a.rate)} → ${num(a.best_rate)} ${A('per main', 'لكل طبق رئيسي')} · ${money(a.gp_month)}/${A('month', 'شهر')}</li>`).join('')}</ul>` : `<p class="muted small">${t('empty')}</p>`}
      ${j.branches.map((b) => `<h3>${A('Price tests', 'اختبارات السعر')} · ${esc(locName(b.location))}</h3><div class="scroll"><table class="small"><tbody>${b.price_tests.map((x) => `<tr><td>${esc(x.name_en)} (${num(x.price)})</td>${x.tests.map((te) => `<td>→ ${num(te.new_price)}: +${money(te.gp_month_if_no_loss)} · ${A('pays unless volume falls more than', 'مربح ما لم تنخفض الكمية أكثر من')} ${num(te.breakeven_volume_loss_pct, 1)}%</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        ${b.mix.length ? `<p class="small"><b>${A('Mix shift', 'تحويل المزيج')}:</b> ${b.mix.map((m) => `${esc(m.from)} → ${esc(m.to)} (${num(m.share_pct, 0)}%): +${money(m.gp_month)}`).join(' · ')}</p>` : ''}`).join('')}</div>
    <div class="card"><h2>${A('Cut waste', 'تقليل الهدر')}</h2>
      <p class="small">${A('Recorded waste', 'الهدر المسجل')}: <b>${money(j.waste.recorded_month)}</b>/${A('month', 'شهر')} (${num(j.waste.recorded_pct_of_purchases)}% ${A('of purchases', 'من المشتريات')}) · ${j.waste.by_reason.map((r) => `${esc(r.reason.replace('_', ' '))} ${money(r.value_month)}`).join(' · ')}</p>
      <div class="scroll"><table class="small"><thead><tr><th>${t('item')}</th><th>${t('location')}</th><th>${A('Reason', 'السبب')}</th><th class="n">${t('value')}</th></tr></thead><tbody>${j.waste.pareto.map((x) => `<tr><td>${esc(x.name_en)}</td><td>${esc(locName(x.location))}</td><td>${esc(x.reason.replace('_', ' '))}</td><td class="n">${money(x.value)}</td></tr>`).join('')}</tbody></table></div>
      ${j.waste.kitchen_overproduction.length ? `<p class="small"><b>${A('Kitchen over-production', 'إنتاج زائد في المطبخ')}:</b> ${j.waste.kitchen_overproduction.map((o) => `${esc(o.name_en)} ${money(o.value_month)}/${A('month', 'شهر')}`).join(' · ')}</p>` : ''}
      ${j.waste.expiry_at_risk.length ? `<p class="small"><b>${A('At risk of expiry', 'معرض للانتهاء')}:</b> ${j.waste.expiry_at_risk.map((e) => `${esc(e.name_en)} (${esc(locName(e.location))}) ${money(e.value)}`).join(' · ')}</p>` : ''}
      ${j.production.length ? `<h3>${A('Kitchen production plan (next 2 days)', 'خطة إنتاج المطبخ (يومان)')}</h3><div class="scroll"><table class="small"><thead><tr><th>${t('item')}</th><th class="n">${A('Need', 'المطلوب')}</th><th class="n">${A('Held', 'المتوفر')}</th><th class="n">${A('Make', 'أنتج')}</th><th class="n">${A('Over-made, last 2 weeks', 'زيادة آخر أسبوعين')}</th></tr></thead><tbody>${j.production.map((x) => `<tr><td>${esc(x.name_en)}</td><td class="n">${num(x.need_next_2_days)}</td><td class="n">${num(x.held)}</td><td class="n"><b>${num(x.make)}</b></td><td class="n">${x.last_2_weeks.over_pct == null ? '—' : pct(x.last_2_weeks.over_pct)}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>
  </div>
  <div class="card" style="margin-top:14px"><h2>${A('Quality guardrails', 'ضوابط الجودة')}</h2><ul class="small">${(j.branches[0]?.quality.guardrails || []).map((g) => `<li>${esc(g)}</li>`).join('')}</ul></div>`;
  const ids = () => [...main.querySelectorAll('[data-op]:checked')].map((c) => c.dataset.op);
  $('#pf-all').onclick = () => main.querySelectorAll('[data-op]').forEach((c) => (c.checked = true));
  $('#pf-sim').onclick = async () => {
    try {
      const r = await api('/api/ai/profit/simulate', { body: { ids: ids() } });
      $('#pf-sim-out').innerHTML = `<div class="grid g4" style="margin:8px 0"><div class="kpi card"><div class="l">${A('Gross profit / month now', 'إجمالي الربح الشهري الآن')}</div><div class="v">${money(r.gp_month_now)}</div></div>
        <div class="kpi card"><div class="l">${A('After the selected moves', 'بعد الخطوات المحددة')}</div><div class="v">${money(r.gp_month_after)}</div><div class="s">+${money(r.uplift_month)}/${A('month', 'شهر')}</div></div>
        <div class="kpi card"><div class="l">${A('Food cost', 'تكلفة الطعام')}</div><div class="v">${pct(r.food_cost_pct_now)} → ${pct(r.food_cost_pct_after)}</div></div>
        <div class="kpi card"><div class="l">${A('One-off savings', 'وفر لمرة واحدة')}</div><div class="v">${money(r.one_off_saving)}</div></div></div>
        <p class="small muted">${esc(r.note)}${r.skipped_overlaps.length ? ` ${A('Counted once', 'حُسب مرة واحدة')}: ${r.skipped_overlaps.map(esc).join(', ')}.` : ''}</p>`;
    } catch (e) { toast(e.message); }
  };
  $('#pf-adv').onclick = async () => { try { const r = await api(`/api/ai/profit/advisor?lang=${lang}`); $('#pf-adv-out').outerHTML = `<pre class="note" dir="auto" style="white-space:pre-wrap;font:inherit">${esc(r.text)}</pre><p class="small muted">${A('Written by', 'كتبها')} <code>${esc(r.by)}</code></p>`; } catch (e) { toast(e.message); } };
  $('#pf-sim').click();
};
// --- Autopilot: run the day's stages in the background, then show the inbox ------------------------------------------
const INBOX = { open: 0, running: false };
async function autopilot(force = false) {
  if (INBOX.running) return; INBOX.running = true;
  try {
    const st = await api('/api/autopilot/status'), done = new Set(st.done.map((x) => x.stage));
    for (const stage of st.stages) if (force || !done.has(stage)) await api('/api/autopilot/run', { body: { stage } });
    const tk = await api('/api/tasks'); INBOX.open = tk.tasks.filter((x) => x.status === 'open').length;
    renderNav((location.hash.slice(1) || HOME[S.user.role]).split('/')[0]);
    if ((location.hash.slice(1) || HOME[S.user.role]).startsWith('inbox')) route();
  } catch {} finally { INBOX.running = false; }
}
VIEWS.inbox = async (main) => {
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
  const act2 = async (fn) => { try { await fn(); toast(t('done')); await autopilot(true); route(); } catch (e) { toast(e.message); } };
  const leave = (b) => { const li = b.closest('li'); if (li && !calm()) li.classList.add('leaving'); };
  main.querySelectorAll('[data-done]').forEach((b) => b.onclick = () => { leave(b); act2(() => api(`/api/tasks/${encodeURIComponent(b.dataset.done)}/done`, { body: {} })); });
  main.querySelectorAll('[data-dismiss]').forEach((b) => b.onclick = () => { leave(b); act2(() => api(`/api/tasks/${encodeURIComponent(b.dataset.dismiss)}/dismiss`, { body: {} })); });
  main.querySelectorAll('[data-q="receive_all"]').forEach((b) => b.onclick = () => { if (confirm(A('Confirm that every dispatched item arrived in full?', 'تأكيد وصول كل الأصناف المرسلة كاملة؟'))) act2(() => api(`/api/transfers/${b.dataset.tr}/receive-all`, { body: {} })); });
  main.querySelectorAll('[data-q="approve_clean"]').forEach((b) => b.onclick = () => act2(async () => { const r = await api('/api/invoices/approve-clean', { body: {} }); toast(`${r.approved.length} ${A('approved', 'معتمدة')}, ${r.skipped.length} ${A('need a look', 'تحتاج مراجعة')}`); }));
  $('#ap-run').onclick = () => { toast(A('Running…', 'جارٍ التشغيل…')); autopilot(true); };
};
const r0btn = (l) => ((can('assistant') || can('view_group')) ? `<a href="#ai/investigate"><button class="ghost" type="button">${A('Investigate', 'حقّق')}</button></a>` : '');
const statusPillText = (k) => A(k, { submitted: 'مُرسل', approved: 'معتمد', allocated: 'مخصص', dispatched: 'أُرسل', received: 'استُلم' }[k]);

async function transferAction(x, a) {
  if (a !== 'receive') {
    try { await api(`/api/transfers/${x.id}/${a}`, { body: { request_id: crypto.randomUUID(), version: x.version } }); toast(t('done')); route(); } catch (e) { toast(e.message); }
    return;
  }
  drawer(`<h2>${t('receive')} · ${esc(x.code)}</h2><p class="small muted">${A('Count what arrived. Anything not received or damaged stays in transit until it arrives or the warehouse closes it as a loss.', 'عدّ ما وصل. ما لم يصل أو وصل تالفًا يبقى في الطريق حتى يصل أو يغلقه المستودع كعجز.')}</p>
    <div class="mobile-card">${x.lines.map((l) => { const open = Math.round((l.qty_dispatched - l.qty_received - l.qty_damaged) * 1000) / 1000; return open > 0 ? `<div class="card" style="margin-bottom:8px"><b>${esc(nm(l))}</b> <span class="small muted">${t('dispatched')} ${num(open)} ${esc(l.unit)}</span>
      <div class="row" style="margin-top:6px"><label>${t('received')}<br><input type="number" min="0" step="0.1" data-r="${l.item_id}" value="${open}"></label><label>${t('damaged')}<br><input type="number" min="0" step="0.1" data-dm="${l.item_id}" value="0"></label><label>${A('Note', 'ملاحظة')}<br><input data-n="${l.item_id}" size="14"></label></div></div>` : ''; }).join('')}
    <button id="rcv">${t('confirm')}</button></div>`);
  $('#rcv').onclick = async () => {
    const lines = x.lines.map((l) => ({ item_id: l.item_id, received: Number($(`[data-r="${l.item_id}"]`)?.value || 0), damaged: Number($(`[data-dm="${l.item_id}"]`)?.value || 0), note: $(`[data-n="${l.item_id}"]`)?.value || '' })).filter((l) => $(`[data-r="${l.item_id}"]`));
    try { const r = await api(`/api/transfers/${x.id}/receive`, { body: { lines, request_id: crypto.randomUUID(), version: x.version } }); closeDrawer(); toast(`${t('done')} · ${statusPillText(r.transfer.status) || r.transfer.status}`); route(); } catch (e) { toast(e.message, 'error'); }
  };
}

async function invoiceReview(main, id) {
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
    ${inv.status === 'review' && can('invoice_approve') ? `<div class="row" style="margin-top:10px"><button id="iapprove" ${groups.block.length ? 'disabled' : ''}>${t('approve')}</button><button class="ghost" id="ireject">${t('reject')}</button>${inv.created_by === S.user.id ? `<span class="small muted">${A('You uploaded it: someone else must approve.', 'أنت من رفعها: يجب أن يعتمدها شخص آخر.')}</span>` : ''}</div>` : ''}</div>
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

(async function start() {
  setLang(lang);
  try { S = ctx.S = await api('/api/session'); chrome(); route(); autopilot(); }
  catch (e) { $('#main').innerHTML = `<div class="card"><h1>${t('error')}</h1><p>${esc(e.message)}</p><button class="ghost" id="boot-retry">${A('Try again', 'حاول مجددًا')}</button></div>`; $('#boot-retry').onclick = () => location.reload(); }
})();
window.addEventListener('offline', () => toast(A('You are offline. Changes are disabled until the connection returns.', 'أنت غير متصل. تتوقف التغييرات حتى عودة الاتصال.'), 'warn'));
window.addEventListener('online', () => toast(A('Connection restored.', 'عاد الاتصال.')));
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => null));

// --- Platform & integrations: production readiness, AI providers, hooks, pilot data import ------------------------------
const ST = { done: ['good', A('Done', 'مكتمل')], partial: ['warn', A('Partly', 'جزئي')], todo: ['bad', A('To do', 'مطلوب')], manual: ['blue', A('Off-system', 'خارج النظام')] };
const CAPS = { llm: [A('Text and reasoning', 'النصوص والتحليل'), 'sparkles', A('Assistant answers, messages, investigator, recipe drafts', 'إجابات المساعد والرسائل والمحقق ومسودات الوصفات')], vision: [A('Reading photos and documents', 'قراءة الصور والمستندات'), 'invoices', A('Invoice photos, recipe cards, plate photos', 'صور الفواتير وبطاقات الوصفات وصور الأطباق')], speech: [A('Speech to text', 'تحويل الكلام إلى نص'), 'chat', A('Arabic voice logging of waste and receipts', 'تسجيل الهدر والاستلام بالصوت بالعربية')], embed: [A('Meaning search (embeddings)', 'البحث بالمعنى'), 'cpu', A('Matching supplier wording to items in Arabic and English', 'مطابقة أوصاف الموردين بالأصناف بالعربية والإنجليزية')] };
VIEWS.platform = async (main) => {
  const [P, PR] = await Promise.all([api('/api/platform'), api('/api/platform/pricing')]), admin = can('policy_edit');
  const envChip = (k, v, ic) => `<span class="pill ${v.ok ? 'good' : 'warn'}">${icon(ic)} ${esc(k)}: ${esc(v.label)}</span>`;
  const areas = [...new Set(P.checks.map((c) => c.area))];
  main.innerHTML = head(t('nav_platform'), A('What is ready for production, which provider each AI feature uses, and how the client’s systems plug in. Every setting here is also a configuration value, documented in docs/.', 'ما الجاهز للتشغيل الفعلي، وأي مزود يستخدمه كل خيار ذكاء اصطناعي، وكيف تتصل أنظمة العميل. كل إعداد هنا قيمة إعداد موثقة في docs/.')) + `
  <div class="grid g4">
    <div class="card kpi"><div class="l">${A('Production readiness', 'الجاهزية للتشغيل')}</div><div class="v">${P.score}%</div><div class="s">${P.checks.filter((c) => c.status === 'done').length}/${P.checks.length} ${A('checks done', 'فحوص مكتملة')}</div></div>
    <div class="card kpi"><div class="l">${A('Environment', 'البيئة')}</div><div class="v">${esc(P.app_env)}</div><div class="s">${A('release', 'الإصدار')} ${esc(P.release || '—')}</div></div>
    <div class="card kpi"><div class="l">${A('Sign-in', 'تسجيل الدخول')}</div><div class="v">${esc({ demo: A('Demo', 'تجريبي'), oidc: 'SSO', 'cf-access': 'Access' }[P.auth_mode])}</div><div class="s">${P.auth_mode === 'demo' ? A('persona picker', 'اختيار الدور') : 'OpenID Connect'}</div></div>
    <div class="card kpi"><div class="l">${A('Data', 'البيانات')}</div><div class="v">${P.data_source === 'tenant' ? A('Company', 'الشركة') : A('Fictional', 'وهمية')}</div><div class="s">${A('documents in', 'المستندات في')} ${esc(P.storage.documents)}</div></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2>${icon('shield')} ${A('Readiness checklist', 'قائمة الجاهزية')}</h2><span class="small muted">${A('Computed live from this deployment’s configuration and data', 'محسوبة مباشرة من إعدادات هذا النشر وبياناته')}</span></div>
    <div class="bars" style="margin:4px 0 14px"><div class="bar" style="grid-template-columns:1fr 60px"><span class="track"><span class="fill a" style="width:${P.score}%"></span></span><span class="num">${P.score}%</span></div></div>
    ${areas.map((a) => `<h3 style="margin-top:12px">${esc(a)}</h3><ul class="list">${P.checks.filter((c) => c.area === a).map((c) => `<li><div class="row" style="justify-content:space-between"><b>${esc(c.title)}</b>${pill(ST[c.status][1], ST[c.status][0])}</div><div class="small">${esc(c.detail)}</div><div class="small muted">${icon('key')} ${esc(c.how)}</div></li>`).join('')}</ul>`).join('')}</div>
  <div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2>${icon('cpu')} ${A('AI providers', 'مزودو الذكاء الاصطناعي')}</h2><span class="small muted">${A('Today', 'اليوم')}: ${P.ai.used_today}/${P.ai.cap} ${A('calls (daily cap)', 'استدعاء (الحد اليومي)')}</span></div>
    <p class="small muted">${A('Each capability tries its providers in order and falls back to the next; with none, the rules answer. Only providers whose keys are set on this deployment can be switched on. Numbers always come from the cost engine, never from a model.', 'كل قدرة تجرب مزوديها بالترتيب وتنتقل للتالي عند الفشل؛ وبدونهم تجيب القواعد. يمكن تفعيل المزودين المضبوطة مفاتيحهم فقط. الأرقام دائمًا من محرك التكلفة لا من النموذج.')}</p>
    <div class="grid g2">${P.capabilities.map((c) => capCard(c, P.overrides[c.capability], admin)).join('')}</div></div>
  <div class="card" style="margin-top:14px"><h2>${icon('plug')} ${A('Integrations', 'التكاملات')}</h2>
    <div class="scroll"><table><thead><tr><th>${A('Endpoint', 'نقطة الاتصال')}</th><th>${A('Security', 'الحماية')}</th><th>${t('status')}</th><th></th></tr></thead><tbody>
    ${P.integrations.endpoints.map((e) => `<tr><td><code>${e.method} ${esc(e.path)}</code></td><td class="small">${esc(e.auth)}</td><td>${e.configured ? pill(A('ready', 'جاهز'), 'good') : pill(A('needs a secret', 'يحتاج مفتاحًا'), 'warn')}${P.integrations.hooks[e.id] ? ` ${pill(`${P.integrations.hooks[e.id].n} ${A('received', 'مستلم')}`, 'blue')}` : ''}</td>
      <td>${['pos', 'invoices'].includes(e.id) && admin ? `<button class="small ghost" data-hook="${e.id}">${icon('play')}<span>${A('Run a signed test', 'جرّب طلبًا موقّعًا')}</span></button>` : e.method === 'GET' && e.id !== 'ready' ? `<a href="${esc(e.path)}"><button class="small ghost" type="button">${icon('download')}<span>${A('Download', 'تنزيل')}</span></button></a>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div id="hook-out"></div>
    <div class="grid g2" style="margin-top:12px">
      <div class="note"><b>${icon('webhook')} ${A('Outbound events', 'الأحداث الصادرة')}</b><div class="small">${P.integrations.events.map((e) => `<span class="ref">${esc(e)}</span>`).join(' ')}</div>
        <div class="small" style="margin-top:6px">${A('Webhook', 'Webhook')}: ${P.integrations.channels.webhook ? pill(P.integrations.channels.webhook_signed ? A('signed', 'موقّع') : A('not signed', 'غير موقّع'), P.integrations.channels.webhook_signed ? 'good' : 'warn') : pill(A('not set', 'غير مضبوط'))} · WhatsApp: ${P.integrations.channels.whatsapp ? pill(A('set', 'مضبوط'), 'good') : pill(A('not set', 'غير مضبوط'))}</div>
        ${admin ? `<button class="small ghost" id="ev-test" style="margin-top:8px">${icon('play')}<span>${A('Send a test event', 'أرسل حدثًا تجريبيًا')}</span></button><div id="ev-out" class="small"></div>` : ''}</div>
      <div class="note"><b>${icon('shield')} ${A('How hooks are protected', 'كيف تُحمى نقاط الاتصال')}</b><div class="small">${A('HMAC-SHA256 signature over the timestamp and body, rejected after 5 minutes; every delivery is de-duplicated by its external id; payloads are validated row by row and nothing is half-imported; every accepted delivery is audited.', 'توقيع HMAC-SHA256 على الوقت والمحتوى ويُرفض بعد 5 دقائق؛ كل إرسال يُمنع تكراره بمعرّفه الخارجي؛ يُتحقق من كل سطر ولا يُستورد شيء جزئيًا؛ وكل إرسال مقبول يُسجّل في التدقيق.')}</div></div>
    </div></div>
  <div class="card" style="margin-top:14px" id="infra"></div>
  <div class="card" style="margin-top:14px"><h2>${icon('database')} ${A('Company data import', 'استيراد بيانات الشركة')}</h2>
    <p class="small muted">${P.imports.can_commit ? A('Pilot mode: validated files replace the master data of that kind.', 'وضع التجربة: الملفات السليمة تحل محل البيانات الأساسية من نوعها.') : A('Demo mode: files are validated against the demo data (references, units, dates) but not stored. Set DATA_SOURCE=tenant to commit.', 'الوضع التجريبي: تُفحص الملفات مقابل البيانات التجريبية دون حفظ. اضبط DATA_SOURCE=tenant للحفظ.')}</p>
    ${P.imports.gaps?.length ? `<div class="check warn">${P.imports.gaps.map(esc).join(' · ')}</div>` : ''}
    <div class="row"><select id="im-kind">${P.imports.kinds.map((k) => `<option value="${k}">${k}.csv${P.imports.master ? ` (${P.imports.master[k]})` : ''}</option>`).join('')}</select><input type="file" id="im-file" accept=".csv,text/csv">
      ${admin ? `<button class="ghost" id="im-check">${icon('check')}<span>${A('Validate', 'افحص')}</span></button>${P.imports.can_commit ? `<button id="im-commit">${icon('upload')}<span>${A('Import', 'استورد')}</span></button>` : ''}` : ''}
      <a id="im-tpl" href="/api/templates/${P.imports.kinds[0]}.csv">${A('Template', 'القالب')}</a></div>
    <div id="im-out" style="margin-top:8px"></div></div>`;
  infraCard($('#infra'), PR);
  // Provider chain editing
  main.querySelectorAll('[data-cap]').forEach((card) => {
    const cap = card.dataset.cap, list = () => [...card.querySelectorAll('[data-pid]')];
    card.querySelectorAll('[data-mv]').forEach((b) => b.onclick = () => { const li = b.closest('[data-pid]'); if (b.dataset.mv === 'up' && li.previousElementSibling) li.previousElementSibling.before(li); if (b.dataset.mv === 'down' && li.nextElementSibling) li.nextElementSibling.after(li); });
    const save = async (chain) => { try { await api('/api/platform/providers', { body: { capability: cap, chain } }); toast(t('done')); route(); } catch (e) { toast(e.message); } };
    card.querySelector('[data-save]')?.addEventListener('click', () => save(list().filter((li) => li.querySelector('input').checked).map((li) => li.dataset.pid)));
    card.querySelector('[data-reset]')?.addEventListener('click', () => save(null));
    card.querySelector('[data-test]')?.addEventListener('click', async (ev) => {
      const out = card.querySelector('.test-out'); out.innerHTML = `<span class="muted">${t('loading')}</span>`; ev.target.disabled = true;
      try { const r = await api(`/api/platform/test/${cap}`, { body: {} }); out.innerHTML = `${pill(r.ok ? A('working', 'يعمل') : A('not answering', 'لا يستجيب'), r.ok ? 'good' : 'bad')} <span class="small">${esc(r.provider || '—')} ${r.model ? `· <code>${esc(r.model)}</code>` : ''} · ${r.ms} ms · ${esc(r.detail)}</span>`; }
      catch (e) { out.textContent = e.message; } finally { ev.target.disabled = false; }
    });
  });
  main.querySelectorAll('[data-hook]').forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try {
      const r = await api(`/api/platform/hook-test/${b.dataset.hook}`, { body: {} });
      $('#hook-out').innerHTML = `<div class="note" style="margin-top:10px">${pill(r.accepted ? A('accepted', 'مقبول') : A('rejected', 'مرفوض'), r.accepted ? 'good' : 'bad')} <span class="small">${A('Signed with', 'موقّع بـ')} ${esc(r.signed_with)} · ${r.invoice_id ? `${A('invoice', 'فاتورة')} <a href="#invoices/${esc(r.invoice_id)}">${esc(r.invoice_id)}</a> ${A('is waiting for review', 'بانتظار المراجعة')}` : `${r.accepted} ${A('line(s) added to sales', 'سطر أضيف للمبيعات')}`}</span>
        <details style="margin-top:6px"><summary class="small">${A('Payload sent', 'المحتوى المرسل')}</summary><pre class="small" dir="ltr" style="white-space:pre-wrap;max-height:220px;overflow:auto">${esc(JSON.stringify(r.payload, null, 2))}</pre></details></div>`;
      route.seq; // keep the result on screen
    } catch (e) { toast(e.message); } finally { b.disabled = false; }
  });
  if ($('#ev-test')) $('#ev-test').onclick = async () => { try { const r = await api('/api/platform/event-test', { body: {} }); $('#ev-out').innerHTML = r.results.length ? r.results.map((x) => `${esc(x.channel)}: ${pill(x.ok ? 'OK' : String(x.status), x.ok ? 'good' : 'bad')}`).join(' ') : A('No channel is configured on this deployment, so nothing was sent.', 'لا توجد قناة مضبوطة في هذا النشر، فلم يُرسل شيء.'); } catch (e) { toast(e.message); } };
  $('#im-kind').onchange = () => ($('#im-tpl').href = `/api/templates/${$('#im-kind').value}.csv`);
  const runImport = async (commit) => {
    const f = $('#im-file').files[0]; if (!f) return toast(A('Choose a CSV file first', 'اختر ملف CSV أولًا'));
    if (f.size > 3_000_000) return toast(A('The file is larger than 3 MB', 'الملف أكبر من 3 ميغابايت'));
    try {
      const r = await api('/api/import/master', { body: { kind: $('#im-kind').value, csv: await f.text(), commit } });
      $('#im-out').innerHTML = r.errors.length ? `<div class="check block">${r.errors.length} ${A('problem(s); nothing was imported', 'مشكلة؛ لم يُستورد شيء')}</div><div class="scroll"><table><thead><tr><th>${A('Row', 'السطر')}</th><th>${A('Problem', 'المشكلة')}</th></tr></thead><tbody>${r.errors.map((e) => `<tr><td class="n">${e.row}</td><td>${esc(e.error)}</td></tr>`).join('')}</tbody></table></div>`
        : `<div class="check info">${r.valid} ${A('row(s) valid', 'سطر سليم')}${r.committed ? ` · ${A('imported', 'استُورد')}` : ''}${r.note ? ` · ${esc(r.note)}` : ''}</div>`;
      if (r.committed) route();
    } catch (e) { toast(e.message); }
  };
  if ($('#im-check')) $('#im-check').onclick = () => runImport(false);
  if ($('#im-commit')) $('#im-commit').onclick = () => runImport(true);
};
function capCard(c, override, admin) {
  const [title, ic, uses] = CAPS[c.capability];
  const order = [...c.providers].sort((a, b) => (a.position || 99) - (b.position || 99));
  return `<div class="card" data-cap="${c.capability}"><div class="row" style="justify-content:space-between"><h3>${icon(ic)} ${esc(title)}</h3>${c.active ? pill(`${A('using', 'يستخدم')} ${c.providers.find((p) => p.id === c.active).label}`, 'good') : pill(A('rules only', 'القواعد فقط'), 'warn')}</div>
    <div class="small muted">${esc(uses)} · <code>${esc(c.var)}</code>${override != null ? ` · ${pill(A('changed on this screen', 'عُدّل من هذه الشاشة'), 'blue')}` : ''}</div>
    <ul class="list" style="margin-top:8px">${order.map((p) => `<li data-pid="${esc(p.id)}" style="${p.configured ? '' : 'opacity:.55'}"><div class="row" style="justify-content:space-between">
      <label class="row" style="gap:8px"><input type="checkbox" ${p.in_chain ? 'checked' : ''} ${admin && p.configured ? '' : 'disabled'}> <b>${esc(p.label)}</b></label>
      <div class="row" style="gap:6px">${p.configured ? pill(A('key set', 'المفتاح مضبوط'), 'good') : pill(A('no key', 'بلا مفتاح'))}${pill(p.cost, p.cost === 'free tier' ? 'blue' : '')}${admin && p.configured ? `<button class="small ghost" data-mv="up" aria-label="up">${icon('up2')}</button><button class="small ghost" data-mv="down" aria-label="down">${icon('down2')}</button>` : ''}</div></div>
      <div class="small muted">${p.model ? `<code>${esc(p.model)}</code> · ` : ''}${A('processed in', 'المعالجة في')}: ${esc(p.residency)}</div></li>`).join('')}</ul>
    ${admin ? `<div class="row" style="margin-top:8px"><button class="small" data-save>${t('save')}</button><button class="small ghost" data-reset>${A('Deployment default', 'الافتراضي للنشر')}</button><button class="small ghost" data-test>${icon('play')}<span>${A('Test', 'اختبر')}</span></button></div>` : ''}
    <div class="test-out" style="margin-top:6px"></div></div>`;
}

// Infrastructure options and monthly cost: pick an option per component; totals update live. Quote-only options are listed, never guessed.
const BASIS = { official: ['good', 'vendor price', 'سعر المورد'], 'third-party': ['warn', 'verify', 'يُتحقق منه'], estimate: ['blue', 'estimate', 'تقدير'], quote: ['', 'quote needed', 'يحتاج عرض سعر'] };
const usd = (c) => (c == null ? '—' : Array.isArray(c) ? (c[0] === c[1] ? `$${num(c[0], 0)}` : `$${num(c[0], 0)}–${num(c[1], 0)}`) : `$${num(c, c < 10 && c % 1 ? 2 : 0)}`);
/** @param {HTMLElement} box @param {any} PR */
function infraCard(box, PR) {
  const KEY = 'kulfa_infra';
  let st = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '') || null; } catch { return null; } })() || { scenario: 'production', choice: {} };
  const scale = () => (st.scenario === 'pilot' ? 'pilot' : 'production');
  const pick = (c) => st.choice[`${st.scenario}:${c.id}`] || c.pick[st.scenario];
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* private mode: choices last for the visit */ } };
  const draw = () => {
    let lo = 0, hi = 0; const quotes = [];
    const rows = PR.components.map((c) => {
      const o = c.options.find((x) => x.id === pick(c)) || c.options[0], cost = o.cost[scale()], b = BASIS[o.basis];
      if (cost == null) quotes.push(o.name); else if (Array.isArray(cost)) { lo += cost[0]; hi += cost[1]; } else { lo += cost; hi += cost; }
      const res = o.residency === 'Saudi Arabia' ? [A('In KSA', 'داخل المملكة'), 'good'] : o.residency === 'Outside KSA' ? [A('Outside KSA', 'خارج المملكة'), 'warn'] : [A('Depends', 'حسب الإعداد'), 'blue'];
      return `<tr><td><b>${esc(c.name)}</b><div class="small muted">${esc(c.what)}</div></td>
        <td><select data-comp="${c.id}" aria-label="${esc(c.name)}" style="max-width:100%">${c.options.map((x) => `<option value="${x.id}" ${x.id === o.id ? 'selected' : ''}>${esc(x.name)}${x.id === c.pick[st.scenario] ? ' ★' : ''}</option>`).join('')}</select>
          <div class="small" style="margin-top:4px">${esc(o.price)}</div><div class="small muted">${esc(o.note)}${o.config ? ` <code>${esc(o.config)}</code>` : ''}</div></td>
        <td>${pill(res[0], res[1])}</td>
        <td class="n"><b>${usd(cost)}</b><div>${pill(A(b[1], b[2]), b[0])}</div>${o.source ? `<a class="small" href="${esc(o.source)}" target="_blank" rel="noopener noreferrer">${A('source', 'المصدر')}</a>` : ''}</td></tr>`;
    }).join('');
    const w = PR.workloads[scale()], inKsa = PR.components.filter((c) => (c.options.find((x) => x.id === pick(c)) || c.options[0]).residency === 'Saudi Arabia').length;
    box.innerHTML = `<div class="row" style="justify-content:space-between"><h2>${icon('cloud')} ${A('Infrastructure options and monthly cost', 'خيارات البنية التحتية والتكلفة الشهرية')}</h2>
      <div class="row" role="tablist">${[['pilot', A('Pilot', 'التجربة')], ['production', A('Production', 'التشغيل الفعلي')], ['ksa', A('Production in KSA', 'تشغيل داخل المملكة')]].map(([k, l]) => `<button class="small ${st.scenario === k ? '' : 'ghost'}" role="tab" aria-selected="${st.scenario === k}" data-scen="${k}">${l}</button>`).join('')}</div></div>
      <p class="small muted">${esc(w.label)} · ${num(w.invoices, 0)} ${A('invoices', 'فاتورة')} · ${num(w.assistant_calls, 0)} ${A('AI answers', 'إجابة ذكاء اصطناعي')} · ${num(w.speech_hours, 0)} ${A('voice hours a month', 'ساعة صوت شهريًا')}. ${A('List prices in USD checked', 'أسعار القوائم بالدولار بتاريخ')} ${esc(PR.checked)}; ★ = ${A('recommended', 'الموصى به')}. ${A('Volumes are assumptions until the client confirms them.', 'الأحجام افتراضات حتى يؤكدها العميل.')}</p>
      <div class="grid g3" style="margin:6px 0 12px"><div class="card kpi"><div class="l">${A('Monthly running cost', 'التكلفة الشهرية')}</div><div class="v">${usd([Math.round(lo), Math.round(hi)])}</div><div class="s">${A('≈ SAR', '≈ ريال')} ${num(lo * 3.75, 0)}–${num(hi * 3.75, 0)}</div></div>
        <div class="card kpi"><div class="l">${A('Data processed in KSA', 'بيانات تُعالج داخل المملكة')}</div><div class="v">${inKsa}/${PR.components.length}</div><div class="s">${A('components', 'مكونات')}</div></div>
        <div class="card kpi"><div class="l">${A('Needs a quote', 'تحتاج عرض سعر')}</div><div class="v">${quotes.length}</div><div class="s">${quotes.length ? A('not included in the total', 'غير مشمولة في الإجمالي') : A('everything priced', 'كل شيء مسعّر')}</div></div></div>
      ${quotes.length ? `<div class="check warn small">${A('Quote needed for', 'يحتاج عرض سعر')}: ${quotes.map(esc).join(' · ')}</div>` : ''}
      <div class="scroll"><table><thead><tr><th>${A('Component', 'المكوّن')}</th><th>${A('Option', 'الخيار')}</th><th>${A('Data in', 'البيانات في')}</th><th class="n">${A('Per month', 'شهريًا')}</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="row" style="margin-top:8px"><button class="small ghost" id="infra-reset">${A('Back to the recommended set', 'العودة للخيارات الموصى بها')}</button><span class="small muted">${A('Full comparison and sources: docs/INFRASTRUCTURE_AND_PRICING.md', 'المقارنة الكاملة والمصادر: docs/INFRASTRUCTURE_AND_PRICING.md')}</span></div>`;
    box.querySelectorAll('[data-scen]').forEach((/** @type {HTMLElement} */ b) => b.addEventListener('click', () => { st.scenario = b.dataset.scen; save(); draw(); }));
    box.querySelectorAll('[data-comp]').forEach((/** @type {HTMLSelectElement} */ sel) => sel.addEventListener('change', () => { st.choice[`${st.scenario}:${sel.dataset.comp}`] = sel.value; save(); draw(); }));
    box.querySelector('#infra-reset').addEventListener('click', () => { st.choice = Object.fromEntries(Object.entries(st.choice).filter(([k]) => !k.startsWith(`${st.scenario}:`))); save(); draw(); });
  };
  draw();
}
