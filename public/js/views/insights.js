// @ts-check
// Price what-if (AI-3) and forecast quality (AI-2) panels for the AI tools screen. Both are computed by the rules;
// the panels only show the engine's results.
import { nm, num } from '../i18n.js';
import { A, api, barsCard, ctx, esc, pill, sar, toast } from '../core.js';

/** @param {HTMLElement} el */
export async function whatIfPanel(el) {
  el.innerHTML = `<p class="small muted">${A('Change the purchase price of an item or a category and see the food cost of every branch move. It flows through the kitchen recipes; sales, mix and portions stay as they were this period.', 'غيّر سعر شراء صنف أو فئة وشاهد تغيّر تكلفة الطعام لكل فرع. يمر التغيير عبر وصفات المطبخ؛ تبقى المبيعات والمزيج والحصص كما هي في هذه الفترة.')}</p>
    <div class="row"><label>${A('Item or category', 'الصنف أو الفئة')} <input id="wi-ph" value="${A('chicken', 'دجاج')}"></label><label>${A('Change %', 'التغير %')} <input id="wi-pct" type="number" step="0.5" value="10" style="width:90px"></label><button id="wi-go" class="small" type="button">${A('Recompute', 'أعد الحساب')}</button></div><div id="wi-out" style="margin-top:10px"></div>`;
  const run = async () => {
    const out = /** @type {HTMLElement} */ (el.querySelector('#wi-out'));
    try {
      const w = await api('/api/ai/what-if', { body: { phrase: /** @type {HTMLInputElement} */ (el.querySelector('#wi-ph')).value, pct: Number(/** @type {HTMLInputElement} */ (el.querySelector('#wi-pct')).value) } });
      out.innerHTML = `<p><b>${w.group.delta_month >= 0 ? '+' : ''}${sar(w.group.delta_month)}</b> ${A('a month across the branches', 'شهريًا عبر الفروع')} · ${A('food cost', 'تكلفة الطعام')} ${num(w.group.actual_pct_before, 2)}% → ${num(w.group.actual_pct_after, 2)}%</p>
        <p class="small">${A('Items', 'الأصناف')}: ${w.items.map((/** @type {any} */ i) => esc(nm(i))).join(', ')}</p>
        ${barsCard({ title: A('Change in food cost per month (SAR)', 'التغير في تكلفة الطعام شهريًا (ريال)'), unit: 'SAR', rows: w.branches.map((/** @type {any} */ b) => ({ label: b.name_en, value: b.delta_month })) })}
        <details><summary>${A('Method and limits', 'الطريقة والحدود')}</summary><ul class="small">${w.method.map((/** @type {string} */ m) => `<li>${esc(m)}</li>`).join('')}<li>${esc(w.uncertainty)}</li></ul></details>`;
    } catch (e) { out.innerHTML = `<p class="muted">${esc(/** @type {Error} */ (e).message)}</p>`; }
  };
  el.querySelector('#wi-go')?.addEventListener('click', run);
  await run();
}

/** @param {HTMLElement} el */
export async function backtestPanel(el) {
  const branches = ctx.S.locations.filter((/** @type {any} */ l) => l.kind === 'branch');
  if (!branches.length) { el.innerHTML = `<p class="muted">${A('No branch in your locations.', 'لا يوجد فرع ضمن مواقعك.')}</p>`; return; }
  const draw = async (/** @type {string} */ loc) => {
    try {
      const b = await api(`/api/ai/backtest?loc=${loc}`);
      el.innerHTML = `<div class="row"><select id="bt-loc" aria-label="${A('Branch', 'الفرع')}">${branches.map((/** @type {any} */ l) => `<option value="${l.id}" ${l.id === loc ? 'selected' : ''}>${esc(nm(l))}</option>`).join('')}</select>
        ${pill(`${A('error', 'الخطأ')} ${num(b.summary.wape, 1)}% · ${A('naive', 'الساذج')} ${num(b.summary.naive, 1)}%`, b.summary.wape != null && b.summary.naive != null && b.summary.wape <= b.summary.naive ? 'good' : 'warn')} ${pill(`${b.summary.beats_naive}/${b.summary.items} ${A('beat the naive baseline', 'تتفوق على الأساس الساذج')}`)}</div>
        <div class="scroll" style="margin-top:8px"><table><thead><tr><th>${A('Item', 'الصنف')}</th><th class="n">${A('Daily use', 'الاستهلاك اليومي')}</th><th class="n">${A('Forecast error', 'خطأ التوقع')}</th><th class="n">${A('Naive error', 'خطأ الساذج')}</th><th class="n">${A('Bias', 'الانحياز')}</th><th>${A('Method', 'الطريقة')}</th></tr></thead>
        <tbody>${b.rows.map((/** @type {any} */ r) => `<tr><td>${esc(nm(r))}</td><td class="n">${num(r.mean_daily, 2)} ${esc(r.unit)}</td><td class="n">${r.wape_chosen == null ? '—' : `${num(r.wape_chosen, 1)}%`}</td><td class="n">${r.wape_naive == null ? '—' : `${num(r.wape_naive, 1)}%`}</td><td class="n">${r.bias_pct == null ? '—' : `${r.bias_pct > 0 ? '+' : ''}${num(r.bias_pct, 1)}%`}</td><td>${r.beats_naive ? pill(esc(r.method.replace(/_/g, ' ')), 'good') : pill(A('no better than naive', 'ليس أفضل من الساذج'), 'warn')}</td></tr>`).join('')}</tbody></table></div>
        <ul class="small muted">${b.method.map((/** @type {string} */ m) => `<li>${esc(m)}</li>`).join('')}</ul>`;
      el.querySelector('#bt-loc')?.addEventListener('change', (e) => draw(/** @type {HTMLSelectElement} */ (e.target).value));
    } catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
  };
  await draw(branches[0].id);
}
