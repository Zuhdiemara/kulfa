// @ts-check
// Kulfa demo front end: plain modules, no build step. Every action calls the API, which checks roles on the server.
import { lang, setLang, t } from './i18n.js';
import { icon } from './icons.js';
import { closeView } from './views/close.js';
import * as dashboards from './views/dashboards.js';
import * as operations from './views/operations.js';
import * as aiViews from './views/ai.js';
import * as adminViews from './views/admin.js';
import { autopilot, inbox, INBOX } from './views/inbox.js';
import { agent } from './views/agent.js';
import { ordersView } from './views/orders.js';
import { returnsView, suppliersView } from './views/suppliers.js';
import { peopleView } from './views/people.js';
import { serviceView } from './views/service.js';
import { cycleTheme, themeName } from './theme.js';
import { $, A, api, can, closeDrawer, ctx, drawer, empty, esc, flushQueue, hijriOn, pill, setHijri, toast } from './core.js';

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
/** Every screen, by its route name. Screens live in public/js/views/; this file is the shell. */
const VIEWS = { overview: dashboards.overview, brief: dashboards.brief, variance: dashboards.variance, reports: dashboards.reports, anomalies: dashboards.anomalies,
  invoices: operations.invoices, master: operations.master, inventory: operations.inventory, transfers: operations.transfers, production: operations.production, waste: operations.waste, purchasing: operations.purchasing, recipes: operations.recipes,
  agent, assistant: aiViews.assistant, ai: aiViews.ai, profit: aiViews.profit, inbox, audit: adminViews.audit, settings: adminViews.settings, platform: adminViews.platform,
  close: closeView, orders: ordersView, suppliers: suppliersView, returns: returnsView, people: peopleView, service: serviceView };

// --- Navigation -------------------------------------------------------------------------------------------------------
/** @type {any[]} */
const NAV = [
  ['agent', () => can('view_group') || can('policy_edit')], ['inbox', () => true], ['brief', () => S.user.role !== 'driver' && S.user.role !== 'admin'],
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
const HOME = { ceo: 'agent', cost_controller: 'inbox', procurement: 'inbox', warehouse: 'inbox', branch_manager: 'inbox', receiver: 'inbox', driver: 'inbox', kitchen: 'inbox', admin: 'settings' };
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
Object.assign(ctx, { route, renderNav, HOME, calm: () => matchMedia('(prefers-reduced-motion: reduce)').matches, VIEWS });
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

(async function start() {
  setLang(lang);
  try { S = ctx.S = await api('/api/session'); chrome(); route(); autopilot(); }
  catch (e) { $('#main').innerHTML = `<div class="card"><h1>${t('error')}</h1><p>${esc(e.message)}</p><button class="ghost" id="boot-retry">${A('Try again', 'حاول مجددًا')}</button></div>`; $('#boot-retry').onclick = () => location.reload(); }
})();
window.addEventListener('offline', () => toast(A('You are offline. Receipts, counts and waste you enter are kept and sent when the connection returns; other changes wait.', 'أنت غير متصل. تُحفظ الاستلامات والجرد والهدر وتُرسل عند عودة الاتصال؛ وتنتظر التغييرات الأخرى.'), 'warn'));
window.addEventListener('online', () => toast(A('Connection restored.', 'عاد الاتصال.')));
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => null));

