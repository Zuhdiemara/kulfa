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
  const fromPos = x.requested_by === 'SYS-POS' ? `${pill(A('from the POS', 'من نظام نقاط البيع'), 'ok')} <span class="small muted">${A('for', 'ليوم')} ${esc((x.sla_due || '').slice(0, 10))}</span> ` : '';
  return `${fromPos}<a class="small" href="/api/transfers/${esc(x.id)}/picklist" target="_blank" rel="noopener">${A('Pick list', 'قائمة التجهيز')}</a>${short && can('po_create') ? ` <button class="ghost small" data-short="${esc(x.id)}">${A('Rest to purchasing', 'الباقي إلى المشتريات')}</button>` : ''}`;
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

/** Orders from the POS (journey step 1): branches keep ordering in the POS; orders arrive here as transfer requests. */
export async function posOrdersCard(/** @type {HTMLElement | null} */ el) {
  if (!el || !(can('transfer_approve') || can('view_group'))) return;
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>${A('Orders from the POS', 'الطلبات من نظام نقاط البيع')}</h2>
    <p class="small muted">${A('Branches and the kitchen keep ordering in the POS at night. Each order arrives here as a transfer request (raw items from the warehouse, sauces and cooked meats from the kitchen). Orders after 09:00 go to the next day’s run unless marked urgent.', 'تستمر الفروع والمطبخ في الطلب عبر نظام نقاط البيع ليلًا. يصل كل طلب هنا كطلب تحويل (المواد الخام من المستودع، والصوصات واللحوم المطبوخة من المطبخ). الطلبات بعد الساعة ٩ صباحًا تُجدول لليوم التالي ما لم تكن عاجلة.')}</p>
    <div class="row"><button class="ghost small" id="pos-sim">${A('Receive tonight’s POS orders (demo)', 'استلم طلبات الليلة من نظام نقاط البيع (تجريبي)')}</button><span class="small muted" id="pos-res"></span></div></div>`;
  const b = /** @type {HTMLButtonElement} */ (el.querySelector('#pos-sim'));
  b.onclick = async () => { b.disabled = true; try { const r = await api('/api/demo/pos-orders', { body: {} }); toast(`${r.transfers.length} ${A('transfer requests from the POS', 'طلبات تحويل من نظام نقاط البيع')} · ${r.late} ${A('after 09:00', 'بعد ٩ صباحًا')}`); ctx.route(); } catch (e) { toast(/** @type {Error} */ (e).message); b.disabled = false; } };
}

/** What was sent to the POS (wish 5, challenge 3): approved invoices as purchases, approved counts as stock counts. */
export async function posSyncCard(/** @type {HTMLElement | null} */ el) {
  if (!el) return;
  let j; try { j = await api('/api/pos-sync'); } catch { return; }
  el.innerHTML = `<div class="card" style="margin-top:14px"><h2>${A('Sent to the POS', 'المُرسل إلى نظام نقاط البيع')}</h2>
    <p class="small muted">${A('Every approved invoice goes to the POS as a purchase, and every approved count as a stock count, so nobody re-keys them. Target', 'كل فاتورة معتمدة تُرسل إلى نظام نقاط البيع كمشتريات، وكل جرد معتمد كجرد مخزون، فلا يُعاد إدخالها. الوجهة')}: ${esc(j.target)}</p>
    ${j.documents.length ? `<div class="scroll"><table><thead><tr><th>${A('Document', 'المستند')}</th><th>${A('Ref', 'المرجع')}</th><th>${A('Location', 'الموقع')}</th><th class="n">${A('Lines', 'البنود')}</th><th>${A('Status', 'الحالة')}</th></tr></thead><tbody>
      ${j.documents.map((/** @type {any} */ x) => `<tr><td>${x.type === 'pos.purchase' ? A('Purchase', 'مشتريات') : A('Stock count', 'جرد')}</td><td><span class="ref">${esc(x.ref)}</span></td><td>${esc(x.location)}</td><td class="n">${x.lines}</td><td>${pill(x.status, x.status.startsWith('delivered') ? 'ok' : 'warn')}</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="small muted">${A('Nothing yet: approve an invoice or a count and it appears here.', 'لا شيء بعد: اعتمد فاتورة أو جردًا وسيظهر هنا.')}</p>`}</div>`;
}

/** Food cost before Kulfa (the client's last 3–6 months of target vs actual): the diagnostic's baseline. */
export async function historyCard(/** @type {HTMLElement | null} */ el) {
  if (!el) return;
  let j; try { j = await api('/api/history'); } catch { return; }
  const months = [...new Set(j.rows.map((/** @type {any} */ r) => r.month))];
  const cell = (/** @type {any} */ r) => r ? `${num(r.actual_pct, 1)}% <span class="small ${r.actual_pct - r.target_pct > 0 ? 'bad' : 'muted'}">(${r.actual_pct - r.target_pct > 0 ? '+' : ''}${num(r.actual_pct - r.target_pct, 1)})</span>` : '—';
  el.innerHTML = `<div class="card" style="margin-top:14px"><h2>${A('Before Kulfa: target vs actual by month', 'قبل كلفة: المستهدف مقابل الفعلي شهريًا')}</h2>
    <p class="small muted">${A('The client’s own monthly figures (here fictional) are the baseline every improvement is measured against. Points above target in brackets.', 'أرقام العميل الشهرية (هنا وهمية) هي الأساس الذي يُقاس عليه أي تحسن. النقاط فوق المستهدف بين قوسين.')}</p>
    ${months.length ? `<div class="scroll"><table><thead><tr><th>${A('Branch', 'الفرع')}</th>${months.map((m) => `<th class="n">${esc(m)}</th>`).join('')}<th class="n">${A('Now (Kulfa)', 'الآن (كلفة)')}</th></tr></thead><tbody>
      ${j.current.map((/** @type {any} */ c) => `<tr><td style="white-space:nowrap"><b>${esc(c.name)}</b> <span class="small muted">${A('target', 'المستهدف')} ${num(c.target_pct, 1)}%</span></td>${months.map((m) => `<td class="n">${cell(j.rows.find((/** @type {any} */ r) => r.month === m && r.location_id === c.location_id))}</td>`).join('')}<td class="n"><b>${num(c.actual_pct, 1)}%</b></td></tr>`).join('')}</tbody></table></div>` : empty()}
    ${j.can_import ? `<details style="margin-top:8px"><summary>${A('Import the client’s history (CSV)', 'استيراد تاريخ العميل (CSV)')}</summary><textarea id="hist-csv" rows="4" style="width:100%">${esc(j.template)}</textarea><div class="row"><button class="small" id="hist-go">${A('Import', 'استيراد')}</button><span class="small" id="hist-res"></span></div></details>` : ''}</div>`;
  const go = el.querySelector('#hist-go');
  if (go) /** @type {HTMLButtonElement} */ (go).onclick = async () => { try { const r = await api('/api/history/import', { body: { csv: /** @type {HTMLTextAreaElement} */ (el.querySelector('#hist-csv')).value } }); /** @type {HTMLElement} */ (el.querySelector('#hist-res')).textContent = r.errors.length ? r.errors.join(' · ') : `${r.imported} ${A('rows imported', 'صفًا مستوردًا')}`; if (!r.errors.length) historyCard(el); } catch (e) { toast(/** @type {Error} */ (e).message); } };
}
