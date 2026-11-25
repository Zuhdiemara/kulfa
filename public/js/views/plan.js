// @ts-check
// Automatic transfer orders (the transfer plan), the shortfall to purchasing and items to close.
import { A, api, can, ctx, empty, esc, pill, toast } from '../core.js';
import { nm, num } from '../i18n.js';

/** The morning transfer plan: what each site should get from the warehouse and the kitchen, and what purchasing must buy. */
export async function planCard(el) {
  if (!el) return;
  let j;
  try { j = await api('/api/transfer-plan'); } catch { el.innerHTML = ''; return; }
  const sites = j.plans.filter((/** @type {any} */ s) => s.lines.length);
  const shortTotal = j.shortfall.length;
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><h2>${A('Transfer plan for today', 'خطة التحويل لليوم')}</h2>${pill(A('Draft', 'مسودة'), 'warn')}</div>
    <p class="small muted">${A('From forecast use per site × days of cover (meat 3, poultry 2, others 1), less stock and deliveries on the way. Warehouse stock is shared out once across all sites, so no two branches count on the same stock.', 'من الاستهلاك المتوقع لكل موقع × أيام التغطية (اللحوم ٣، الدواجن ٢، الباقي ١)، ناقص الرصيد والتحويلات في الطريق. يُوزَّع رصيد المستودع مرة واحدة على كل المواقع، فلا يعتمد فرعان على الرصيد نفسه.')}</p>
    ${sites.length ? sites.map((/** @type {any} */ s) => `<details><summary><b>${esc(s.from_name)} → ${esc(s.name_en)}</b> · ${s.lines.length} ${A('items', 'صنف')}${s.lines.some((/** @type {any} */ l) => l.shortfall > 0) ? ' ' + pill(A('short', 'نقص'), 'bad') : ''}</summary>
      <div class="scroll"><table><thead><tr><th>${A('Item', 'الصنف')}</th><th class="n">${A('Need', 'الاحتياج')}</th><th class="n">${A('From stock', 'من الرصيد')}</th><th class="n">${A('Short', 'النقص')}</th><th>${A('Why', 'السبب')}</th></tr></thead><tbody>
      ${s.lines.map((/** @type {any} */ l) => `<tr><td>${esc(nm(l))}</td><td class="n">${num(l.need)} ${esc(l.unit)}</td><td class="n">${num(l.from_stock)}</td><td class="n">${l.shortfall > 0 ? `<b>${num(l.shortfall)}</b>` : '—'}</td><td class="small muted">${esc(l.reason)}</td></tr>`).join('')}</tbody></table></div></details>`).join('') : empty()}
    ${shortTotal ? `<p class="small" style="margin-top:8px"><b>${A('To purchasing', 'إلى المشتريات')}:</b> ${j.shortfall.map((/** @type {any} */ s) => `${esc(nm(s))} ${num(s.qty)} ${esc(s.unit)}`).join(' · ')}</p>` : ''}
    ${j.can_apply && sites.length ? `<div class="row" style="margin-top:8px"><button id="plan-go">${A('Create the transfers', 'أنشئ التحويلات')}${j.can_order && shortTotal ? A(' and purchase drafts', ' ومسودات الشراء') : ''}</button><span class="small muted">${A('Transfers are approved and wait for picking; purchase drafts need a second person.', 'التحويلات معتمدة وتنتظر التجهيز؛ مسودات الشراء تحتاج شخصًا آخر.')}</span></div>` : ''}</div>`;
  const go = el.querySelector('#plan-go');
  if (go) /** @type {HTMLButtonElement} */ (go).onclick = async () => {
    try { const r = await api('/api/transfer-plan/apply', { body: {} }); toast(`${r.transfers.length} ${A('transfers', 'تحويلات')} · ${r.purchase_drafts.filter((/** @type {any} */ x) => x.id).length} ${A('purchase drafts', 'مسودات شراء')}`); ctx.route(); } catch (e) { toast(/** @type {Error} */ (e).message); }
  };
}

/** Buttons on an open transfer: print the pick list; send what the warehouse could not pick to purchasing. */
export function transferExtras(/** @type {any} */ x) {
  const short = x.status === 'allocated' && x.lines.some((/** @type {any} */ l) => l.qty_allocated < l.qty_requested - 0.001);
  return `<a class="small" href="/api/transfers/${esc(x.id)}/picklist" target="_blank" rel="noopener">${A('Pick list', 'قائمة التجهيز')}</a>${short && can('po_create') ? ` <button class="ghost small" data-short="${esc(x.id)}">${A('Rest to purchasing', 'الباقي إلى المشتريات')}</button>` : ''}`;
}
export function bindTransferExtras(/** @type {HTMLElement} */ main) {
  main.querySelectorAll('[data-short]').forEach((b) => /** @type {HTMLButtonElement} */ (b).onclick = async () => {
    try { const r = await api(`/api/transfers/${/** @type {HTMLElement} */ (b).dataset.short}/shortfall`, { body: {} }); toast(`${r.purchase_drafts.filter((/** @type {any} */ x) => x.id).length} ${A('purchase drafts created', 'مسودات شراء أُنشئت')}`); } catch (e) { toast(/** @type {Error} */ (e).message); }
  });
}

/** Items to close (stopped items that were never closed). */
export async function closeItemsCard(/** @type {HTMLElement | null} */ el) {
  if (!el || !(can('mapping_edit') || can('policy_edit'))) return;
  let j; try { j = await api('/api/items/to-close'); } catch { return; }
  el.innerHTML = `<div class="card" style="margin-top:14px"><h2>${A('Items to close', 'أصناف للإقفال')}</h2><p class="small muted">${A('Active codes with no movement in 45 days, in no current recipe and sold by no supplier under a mapped description. Closing keeps their history.', 'أكواد نشطة بلا حركة منذ ٤٥ يومًا، وليست في أي وصفة حالية، ولا يبيعها مورد بوصف مربوط. الإقفال يحفظ سجلها.')}</p>
    ${j.items.length ? `<div class="scroll"><table><tbody>${j.items.map((/** @type {any} */ i) => `<tr><td><b>${esc(nm(i))}</b> <span class="small muted">${esc(i.item_id)}</span><div class="small muted">${i.reasons.map(esc).join(' · ')}</div></td><td class="n"><button class="ghost small" data-close="${esc(i.item_id)}">${A('Close', 'إقفال')}</button></td></tr>`).join('')}</tbody></table></div>` : empty()}</div>`;
  el.querySelectorAll('[data-close]').forEach((b) => /** @type {HTMLButtonElement} */ (b).onclick = async () => {
    try { await api(`/api/items/${/** @type {HTMLElement} */ (b).dataset.close}/close`, { body: { reason: 'No longer used' } }); toast(A('Closed', 'تم الإقفال')); closeItemsCard(el); } catch (e) { toast(/** @type {Error} */ (e).message); }
  });
}
