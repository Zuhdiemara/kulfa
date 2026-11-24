// @ts-check
// Small parts the screens share: confidence and gap pills, cost bars, drivers and gaps tables, line drill-downs.
import { lang, money, nm, num, pct, t } from '../i18n.js';
import { $, A, api, can, closeDrawer, ctx, date, drawer, empty, esc, locName, pill, table, toast } from '../core.js';

export const confPill = (c) => pill(`${t('confidence')}: ${t(c)}`, c === 'high' ? 'good' : c === 'medium' ? 'warn' : 'bad');

export const gapPill = (g) => (g == null ? pill('—') : pill(`${g >= 0 ? '+' : ''}${num(g, 1)} ${t('pts')}`, g > 0.5 ? 'bad' : g < -0.5 ? 'good' : 'warn'));


export function costBars(r) {
  const max = Math.max(r.actual_pct || 0, r.theo_pct || 0, r.target_pct || 0, 1) * 1.15;
  const b = (label, v, cls = '') => `<div class="bar"><span>${label}</span><span class="track"><span class="fill ${cls}" style="width:${(v || 0) / max * 100}%"></span>${r.target_pct ? `<span class="tick" style="inset-inline-start:${r.target_pct / max * 100}%" title="${t('target')}"></span>` : ''}</span><span class="num">${pct(v)}</span></div>`;
  return `<div class="bars">${b(t('actual'), r.actual_pct, 'a')}${b(t('theoretical'), r.theo_pct)}</div><div class="small muted">${A('White mark', 'العلامة البيضاء')} = ${t('target')} ${pct(r.target_pct)}</div>`;
}

export const gapsHtml = (gaps) => gaps?.length ? `<ul class="list">${gaps.map((g) => `<li><span class="pill ${g.severity === 'high' ? 'bad' : g.severity === 'medium' ? 'warn' : ''}">${t(g.severity)}</span> ${esc(lang === 'ar' ? g.ar : g.en)}${g.refs?.length ? `<div>${g.refs.slice(0, 6).map((r) => `<span class="ref">${esc(r)}</span>`).join('')}</div>` : ''}</li>`).join('')}</ul>` : `<p class="muted">${A('No gaps.', 'لا توجد فجوات.')}</p>`;

export const driversHtml = (ds, locId) => ds.length ? `<div class="scroll"><table><thead><tr><th>${t('item')}</th><th class="n">${t('variance')}</th><th class="n">${t('pts')}</th><th class="n">${t('waste')}</th><th class="n">${t('unexplained')}</th></tr></thead><tbody>${ds.map((d) => `<tr class="click" data-line="${esc(d.item_id)}" data-loc="${esc(locId)}"><td><b>${esc(nm(d))}</b><div class="small muted">${esc(d.facts[0])}</div>${d.hypotheses.map((h) => `<div class="small" style="color:var(--warn)">${A('Hypothesis', 'فرضية')}: ${esc(h)}</div>`).join('')}</td><td class="n">${money(d.variance_value)}</td><td class="n">${num(d.pts, 2)}</td><td class="n">${money(d.waste_value)}</td><td class="n">${money(d.unexplained_value)}</td></tr>`).join('')}</tbody></table></div>` : empty();

export function bindLines(root) {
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

export const myBranch = () => ctx.S.locations.find((l) => l.kind === 'branch')?.id || ctx.S.locations[0]?.id;

export const fileB64 = (f) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(f); });

export const r0btn = (l) => ((can('assistant') || can('view_group')) ? `<a href="#ai/investigate"><button class="ghost" type="button">${A('Investigate', 'حقّق')}</button></a>` : '');

export const statusPillText = (k) => A(k, { submitted: 'مُرسل', approved: 'معتمد', allocated: 'مخصص', dispatched: 'أُرسل', received: 'استُلم' }[k]);


export async function transferAction(x, a) {
  if (a !== 'receive') {
    try { await api(`/api/transfers/${x.id}/${a}`, { body: { request_id: crypto.randomUUID(), version: x.version } }); toast(t('done')); ctx.route(); } catch (e) { toast(e.message); }
    return;
  }
  drawer(`<h2>${t('receive')} · ${esc(x.code)}</h2><p class="small muted">${A('Count what arrived. Anything not received or damaged stays in transit until it arrives or the warehouse closes it as a loss.', 'عدّ ما وصل. ما لم يصل أو وصل تالفًا يبقى في الطريق حتى يصل أو يغلقه المستودع كعجز.')}</p>
    <div class="mobile-card">${x.lines.map((l) => { const open = Math.round((l.qty_dispatched - l.qty_received - l.qty_damaged) * 1000) / 1000; return open > 0 ? `<div class="card" style="margin-bottom:8px"><b>${esc(nm(l))}</b> <span class="small muted">${t('dispatched')} ${num(open)} ${esc(l.unit)}</span>
      <div class="row" style="margin-top:6px"><label>${t('received')}<br><input type="number" min="0" step="0.1" data-r="${l.item_id}" value="${open}"></label><label>${t('damaged')}<br><input type="number" min="0" step="0.1" data-dm="${l.item_id}" value="0"></label><label>${A('Note', 'ملاحظة')}<br><input data-n="${l.item_id}" size="14"></label></div></div>` : ''; }).join('')}
    <button id="rcv">${t('confirm')}</button></div>`);
  $('#rcv').onclick = async () => {
    const lines = x.lines.map((l) => ({ item_id: l.item_id, received: Number($(`[data-r="${l.item_id}"]`)?.value || 0), damaged: Number($(`[data-dm="${l.item_id}"]`)?.value || 0), note: $(`[data-n="${l.item_id}"]`)?.value || '' })).filter((l) => $(`[data-r="${l.item_id}"]`));
    try { const r = await api(`/api/transfers/${x.id}/receive`, { body: { lines, request_id: crypto.randomUUID(), version: x.version } }); closeDrawer(); toast(`${t('done')} · ${statusPillText(r.transfer.status) || r.transfer.status}`); ctx.route(); } catch (e) { toast(e.message, 'error'); }
  };
}
