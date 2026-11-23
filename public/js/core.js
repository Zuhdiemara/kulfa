// @ts-check
// Shared front-end helpers (assessment UX-1): the API client with idempotency keys and the offline queue, dialogs,
// pills, tables, charts, dates and the data-freshness banner. Screens import from here; app.js keeps the shell.
import { lang, nm, num, t } from './i18n.js';
import { icon } from './icons.js';

/** The session and the current screen's abort controller, set by the shell (app.js). */
export const ctx = { /** @type {any} */ S: null, /** @type {AbortController | null} */ ctrl: null, lastApiError: /** @type {string|null} */ (null) };
/** @param {string} s @param {any} [el] @returns {any} */
export const $ = (s, el = document) => el.querySelector(s);
export const esc = (/** @type {unknown} */ s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);
export const A = (/** @type {string} */ en, /** @type {string} */ ar) => (lang === 'ar' ? ar : en);
export const can = (/** @type {string} */ a) => !!ctx.S?.permissions.includes(a);
export const locName = (/** @type {string} */ id) => nm(ctx.S?.all_locations.find((/** @type {any} */ l) => l.id === id)) || id;

// --- Offline queue (UX-4): receipts, counts and waste logged without a connection are kept and sent later ---------------
const QUEUEABLE = [/^\/api\/waste$/, /^\/api\/counts$/, /^\/api\/transfers\/TR-[A-Z0-9]+\/receive(-all)?$/, /^\/api\/purchase-orders\/PO-[A-Z0-9]+\/receive$/];
const QKEY = 'kulfa_queue';
const readQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const writeQ = (/** @type {any[]} */ q) => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch { /* storage full or blocked: the action stays on screen */ } };
export const queued = () => readQ().length;
export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * Calls the API. Every change carries an Idempotency-Key, so a retry (or a replay from the offline queue) never
 * changes anything twice. A queueable change made offline is kept and returns { queued: true }.
 * @param {string} path @param {{ body?: any, detached?: boolean, key?: string }} [opts]
 */
export async function api(path, opts = {}) {
  const key = opts.body ? opts.key || newKey() : undefined;
  const send = () => fetch(path, { method: opts.body ? 'POST' : 'GET', headers: opts.body ? { 'content-type': 'application/json', 'idempotency-key': /** @type {string} */ (key) } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin', signal: opts.detached ? undefined : ctx.ctrl?.signal });
  let res;
  try {
    if (opts.body && !navigator.onLine && QUEUEABLE.some((r) => r.test(path))) throw new TypeError('offline');
    res = await send();
  } catch (e) {
    if (opts.body && e instanceof TypeError && QUEUEABLE.some((r) => r.test(path))) { writeQ([...readQ(), { path, body: opts.body, key, at: new Date().toISOString() }]); badge(); return { queued: true }; }
    throw e;
  }
  const j = await res.json().catch(() => ({ error: t('error') }));
  if (res.status === 401 && j.login) { location.href = j.login; throw new Error(j.error); }
  if (!res.ok) { const e = new Error(j.error || t('error')); ctx.lastApiError = e.message; throw e; }
  return j;
}
/** Sends what was queued offline, in order, with the original keys. Stops at the first network failure. */
export async function flushQueue() {
  let q = readQ(), sent = 0, failed = 0;
  while (q.length) {
    const it = q[0];
    try {
      const res = await fetch(it.path, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': it.key }, body: JSON.stringify(it.body), credentials: 'same-origin' });
      if (res.ok) sent++; else failed++; // a refused change (closed period, stock moved) is dropped and reported, not retried forever
    } catch { break; }
    q = q.slice(1); writeQ(q);
  }
  badge();
  if (sent || failed) toast(A(`${sent} change(s) made offline were sent${failed ? `; ${failed} were refused (see the audit trail)` : ''}.`, `أُرسل ${sent} تغيير تم أثناء الانقطاع${failed ? `؛ ورُفض ${failed}` : ''}.`), failed ? 'warn' : 'success');
}
function badge() {
  const n = queued(), el = $('#queue');
  if (!el) return;
  el.hidden = !n; el.innerHTML = `${icon('clock')}<span>${A(`${n} waiting to send`, `${n} بانتظار الإرسال`)}</span>`;
}
addEventListener('online', () => { flushQueue(); });
addEventListener('offline', badge);

// --- Feedback, dialogs, small parts ------------------------------------------------------------------------------------
let toastTimer = 0, returnFocus = /** @type {any} */ (null);
export function toast(/** @type {unknown} */ msg, kind = 'success') {
  if (kind === 'success' && ctx.lastApiError === String(msg)) { kind = 'error'; ctx.lastApiError = null; }
  const el = $('#toast'); if (!el) return;
  el.className = `toast ${kind}`; el.innerHTML = `${icon(kind === 'error' || kind === 'warn' ? 'alert' : 'check')}<span>${esc(msg)}</span>`;
  requestAnimationFrame(() => el.classList.add('on')); clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('on'), kind === 'error' ? 5200 : 3200);
}
export function closeDrawer() { const d = $('#drawer'); if (!d || d.hidden) return; d.hidden = true; returnFocus?.focus?.(); returnFocus = null; }
export function drawer(/** @type {string} */ html) { returnFocus = document.activeElement; $('#drawer-body').innerHTML = html.replace(/<h2(\s|>)/, '<h2 id="drawer-title"$1'); $('#drawer').hidden = false; $('#drawer-x').focus(); }
export const pill = (/** @type {unknown} */ txt, k = '') => `<span class="pill ${k}">${esc(txt)}</span>`;
const STATUS_AR = { submitted: 'مُرسل', approved: 'معتمد', allocated: 'مخصص', dispatched: 'مُرسل للفرع', partially_received: 'مستلم جزئيًا', received: 'مستلم', closed_short: 'مغلق بعجز', rejected: 'مرفوض', cancelled: 'ملغى', review: 'قيد المراجعة', draft: 'مسودة', deferred_cash: 'مؤجل (السيولة)', open: 'مفتوح', sent: 'مُرسل للمورد', confirmed: 'مؤكد من المورد', declined: 'رفضه المورد', closed: 'مغلق', credited: 'تمت التسوية', reopened: 'أعيد فتحه' };
export const statusPill = (/** @type {string} */ s) => pill(A(s.replace(/_/g, ' '), /** @type {any} */ (STATUS_AR)[s] || s),
  ['received', 'approved', 'confirmed', 'credited', 'closed'].includes(s) ? 'good' : ['rejected', 'closed_short', 'deferred_cash', 'declined', 'cancelled'].includes(s) ? 'bad' : ['review', 'partially_received', 'dispatched', 'sent', 'draft', 'reopened'].includes(s) ? 'warn' : 'blue');
export const empty = (/** @type {string} */ msg = '') => `<div class="empty">${msg ? esc(msg) : t('empty')}</div>`;
export const head = (/** @type {string} */ title, sub = '', right = '') => `<div class="head"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="row">${right}</div></div>`;
export const locSelect = (/** @type {string} */ id, /** @type {string} */ val, kinds = ['branch', 'kitchen', 'warehouse']) => `<select id="${id}">${ctx.S.locations.filter((/** @type {any} */ l) => kinds.includes(l.kind)).map((/** @type {any} */ l) => `<option value="${l.id}" ${l.id === val ? 'selected' : ''}>${esc(nm(l))}</option>`).join('')}</select>`;
export const sar = (/** @type {number|null|undefined} */ n) => (n == null ? '—' : `${A('SAR', 'ريال')} ${num(n, 2)}`);

// --- Dates (UX-6): Gregorian by default; Hijri (Umm al-Qura) shown beside it when switched on -----------------------------
const HKEY = 'kulfa_hijri';
export const hijriOn = () => { try { return localStorage.getItem(HKEY) === '1'; } catch { return false; } };
export const setHijri = (/** @type {boolean} */ on) => { try { localStorage.setItem(HKEY, on ? '1' : '0'); } catch { /* per-viewer convenience only */ } };
/** @param {string|null|undefined} d YYYY-MM-DD or an ISO time */
export function date(d) {
  if (!d) return '—';
  const day = String(d).slice(0, 10), dt = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return esc(d);
  const g = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(dt);
  if (!hijriOn()) return g;
  const h = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-islamic-umalqura-nu-latn' : 'en-u-ca-islamic-umalqura', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(dt);
  return `${g} <span class="muted">(${esc(h)})</span>`;
}

// --- Finality and freshness banner (F-2) ----------------------------------------------------------------------------------
/** @param {any} f the API's finality object */
export const finalityBanner = (f) => (!f ? '' : `<div class="check ${f.status === 'final' ? 'good' : f.stale_pos?.length ? 'warn' : 'blue'} small" role="status">${icon(f.status === 'final' ? 'lock' : 'clock')} <b>${f.status === 'final' ? A('Final', 'نهائي') : A('Provisional', 'مؤقت')}</b> · ${esc(lang === 'ar' ? f.ar : f.en)}</div>`);

// --- Charts (AI-3 answer cards and screens): simple horizontal bars, values from the API only ------------------------------
/** @param {{ title: string, unit: string, rows: { label: string, value: number, compare?: number }[] }} c */
export function barsCard(c) {
  if (!c?.rows?.length) return '';
  const max = Math.max(...c.rows.map((r) => Math.abs(r.value)), ...c.rows.map((r) => Math.abs(r.compare ?? 0)), 1e-9);
  const fmt = (/** @type {number} */ v) => (c.unit === '%' ? `${num(v, 1)}%` : c.unit === 'SAR' ? sar(v) : num(v, 2));
  return `<figure class="bars" aria-label="${esc(c.title)}"><figcaption>${esc(c.title)}</figcaption>${c.rows.map((r) => `<div class="bar"><div class="row" style="justify-content:space-between"><span>${esc(r.label)}</span><b>${fmt(r.value)}${r.compare != null ? ` <span class="muted">/ ${fmt(r.compare)}</span>` : ''}</b></div>
    <div class="track"><div class="fill ${r.value < 0 ? 'neg' : ''}" style="width:${Math.round((Math.abs(r.value) / max) * 100)}%"></div>${r.compare != null ? `<div class="tick" style="inset-inline-start:${Math.round((Math.abs(r.compare) / max) * 100)}%"></div>` : ''}</div></div>`).join('')}</figure>`;
}

// --- Table toolkit (UX-5): filter, choose columns, sort, export CSV; consistent empty state ---------------------------------
/**
 * @param {HTMLElement} box
 * @param {{ id: string, cols: { key: string, label: string, num?: boolean, html?: (r: any) => string, hidden?: boolean }[], rows: any[], empty?: string, actions?: (r: any) => string, onRender?: (box: HTMLElement) => void }} o
 */
export function table(box, o) {
  const pref = (() => { try { return JSON.parse(localStorage.getItem(`kulfa_tbl_${o.id}`) || '{}'); } catch { return {}; } })();
  const st = { q: '', sort: pref.sort || '', dir: pref.dir || 1, hide: new Set(pref.hide || o.cols.filter((c) => c.hidden).map((c) => c.key)) };
  const save = () => { try { localStorage.setItem(`kulfa_tbl_${o.id}`, JSON.stringify({ sort: st.sort, dir: st.dir, hide: [...st.hide] })); } catch { /* per-viewer convenience only */ } };
  const text = (/** @type {any} */ r) => o.cols.map((c) => String(r[c.key] ?? '')).join(' ').toLowerCase();
  const draw = () => {
    const cols = o.cols.filter((c) => !st.hide.has(c.key));
    let rows = o.rows.filter((r) => !st.q || text(r).includes(st.q));
    if (st.sort) rows = [...rows].sort((a, b) => { const x = a[st.sort], y = b[st.sort]; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''))) * st.dir; });
    box.innerHTML = `<div class="row tbl-tools"><input type="search" placeholder="${A('Filter…', 'تصفية…')}" aria-label="${A('Filter rows', 'تصفية الصفوف')}" value="${esc(st.q)}" data-q>
      <details class="cols"><summary>${A('Columns', 'الأعمدة')}</summary>${o.cols.map((c) => `<label><input type="checkbox" data-col="${c.key}" ${st.hide.has(c.key) ? '' : 'checked'}> ${esc(c.label)}</label>`).join('')}</details>
      <button class="small ghost" type="button" data-csv>${icon('download')}<span>CSV</span></button><span class="muted small">${rows.length} / ${o.rows.length}</span></div>
      ${rows.length ? `<div class="scroll"><table><thead><tr>${cols.map((c) => `<th class="${c.num ? 'n' : ''}"><button class="sort ghost small" type="button" data-sort="${c.key}" aria-label="${A('Sort by', 'ترتيب حسب')} ${esc(c.label)}">${esc(c.label)}${st.sort === c.key ? (st.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}${o.actions ? '<th></th>' : ''}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td class="${c.num ? 'n' : ''}">${c.html ? c.html(r) : esc(r[c.key] ?? '—')}</td>`).join('')}${o.actions ? `<td class="row">${o.actions(r)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : empty(o.empty)}`;
    const q = /** @type {HTMLInputElement} */ (box.querySelector('[data-q]'));
    q.addEventListener('input', () => { st.q = q.value.toLowerCase(); const pos = q.selectionStart; draw(); const n = /** @type {HTMLInputElement} */ (box.querySelector('[data-q]')); n.focus(); n.setSelectionRange(pos, pos); });
    box.querySelectorAll('[data-sort]').forEach((/** @type {any} */ b) => b.addEventListener('click', () => { st.dir = st.sort === b.dataset.sort ? -st.dir : 1; st.sort = b.dataset.sort; save(); draw(); }));
    box.querySelectorAll('[data-col]').forEach((/** @type {any} */ c) => c.addEventListener('change', () => { if (c.checked) st.hide.delete(c.dataset.col); else st.hide.add(c.dataset.col); save(); draw(); }));
    /** @type {HTMLElement} */ (box.querySelector('[data-csv]')).addEventListener('click', () => {
      const cell = (/** @type {unknown} */ v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const csv = [cols.map((c) => cell(c.label)).join(','), ...rows.map((r) => cols.map((c) => cell(r[c.key])).join(','))].join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = `${o.id}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    o.onRender?.(box);
  };
  draw();
}
