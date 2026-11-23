// @ts-check
// Running the service (INF-4, SaaS-1, SaaS-2, C-5, AI-4): operations checks, the plan and this month's usage, AI usage
// and limits per company, and onboarding with restaurant business templates.
import { money, num } from '../i18n.js';
import { icon } from '../icons.js';
import { A, api, can, esc, head, pill, toast } from '../core.js';

const ST = /** @type {Record<string, [string, string, string]>} */ ({ ok: ['good', 'OK', 'سليم'], warn: ['warn', 'Watch', 'انتبه'], fail: ['bad', 'Act now', 'تصرّف الآن'] });

/** @param {HTMLElement} main */
export async function serviceView(main) {
  const [ops, plan, ai, ob] = await Promise.all([can('policy_edit') || can('user_admin') ? api('/api/ops/status').catch(() => null) : null, api('/api/platform/plan').catch(() => null), api('/api/platform/ai-usage').catch(() => null), api('/api/onboarding').catch(() => null)]);
  const meter = (/** @type {string} */ label, /** @type {any} */ m, /** @type {(v:number)=>string} */ fmt) => `<div class="bar"><div class="row" style="justify-content:space-between"><span>${label}</span><b>${fmt(m.used)}${m.limit != null ? ` / ${fmt(m.limit)}` : ` · ${A('no limit', 'بلا حد')}`}</b></div><div class="track"><div class="fill ${m.pct >= 90 ? 'neg' : ''}" style="width:${Math.min(100, m.pct ?? 0)}%"></div></div></div>`;
  main.innerHTML = head(A('Service & operations', 'الخدمة والتشغيل'), A('Health checks, the plan and its usage, AI spend, and getting a new company ready.', 'فحوصات السلامة، والخطة واستخدامها، وإنفاق الذكاء الاصطناعي، وتجهيز شركة جديدة.')) + `
  <div class="grid g2">
    ${ops ? `<div class="card"><div class="row" style="justify-content:space-between"><h2>${A('Operations checks', 'فحوصات التشغيل')}</h2>${pill(A(ST[ops.status][1], ST[ops.status][2]), ST[ops.status][0])}</div>
      <ul class="list">${ops.checks.map((/** @type {any} */ c) => `<li>${pill(A(ST[c.status][1], ST[c.status][2]), ST[c.status][0])} <b>${esc(c.id.replace(/_/g, ' '))}</b> · ${esc(c.en)} <span class="small muted">(${esc(c.threshold)})</span></li>`).join('')}</ul>
      <p class="small muted">${A('Failing checks also go out as signed ops.alert events (once a day each); the runbook says what to do for each.', 'ترسل الفحوصات الفاشلة أيضًا كأحداث ops.alert موقّعة (مرة يوميًا لكل فحص).')}</p></div>` : ''}
    ${plan ? `<div class="card"><div class="row" style="justify-content:space-between"><h2>${A('Plan & usage', 'الخطة والاستخدام')}</h2>${pill(A(plan.plan.en, plan.plan.ar), 'blue')}</div>
      ${meter(A('Locations', 'المواقع'), plan.metrics.locations, (v) => num(v, 0))}${meter(A('Active people this month', 'الأشخاص النشطون هذا الشهر'), plan.metrics.users, (v) => num(v, 0))}
      ${meter(A('Invoices this month', 'الفواتير هذا الشهر'), plan.metrics.invoices, (v) => num(v, 0))}${meter(A('AI spend this month (USD, estimated)', 'إنفاق الذكاء الاصطناعي هذا الشهر (دولار، تقديري)'), plan.metrics.ai_usd, (v) => num(v, 2))}
      ${meter(A('Documents (GB)', 'المستندات (غيغابايت)'), plan.metrics.docs_gb, (v) => num(v, 2))}
      <p class="small muted">${esc(A(plan.note, 'الخطة يحددها مزوّد الخدمة. الأسعار في اتفاقية الخدمة.'))} ${A('Support', 'الدعم')}: ${esc(plan.plan.support)}.</p>
      <a href="/api/platform/usage.csv"><button class="small ghost" type="button">${icon('download')}<span>${A('Usage statement (CSV)', 'كشف الاستخدام (CSV)')}</span></button></a></div>` : ''}
  </div>
  ${ai ? `<div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2>${A('AI usage this month', 'استخدام الذكاء الاصطناعي هذا الشهر')}</h2><span class="muted small">${num(ai.totals.calls, 0)} ${A('calls', 'استدعاء')} · ${A('about', 'حوالي')} USD ${num(ai.totals.usd, 2)} · ${A('today', 'اليوم')} ${num(ai.totals.today_calls, 0)}</span></div>
    ${ai.lines.length ? `<div class="scroll"><table><thead><tr><th>${A('Capability', 'القدرة')}</th><th>${A('Provider · model', 'المزوّد · النموذج')}</th><th class="n">${A('Calls', 'الاستدعاءات')}</th><th class="n">${A('Errors', 'الأخطاء')}</th><th class="n">${A('Tokens in / out', 'الرموز داخل / خارج')}</th><th class="n">${A('Avg time', 'متوسط الزمن')}</th><th class="n">USD</th></tr></thead>
      <tbody>${ai.lines.map((/** @type {any} */ l) => `<tr><td>${esc(l.capability)}</td><td>${esc(l.provider)} · <span class="small">${esc(l.model)}</span>${l.estimated ? ` ${pill(A('estimated', 'تقديري'))}` : ''}</td><td class="n">${num(l.calls, 0)}</td><td class="n">${num(l.errors, 0)}</td><td class="n">${num(l.tokens_in, 0)} / ${num(l.tokens_out, 0)}</td><td class="n">${num(l.avg_ms, 0)} ms</td><td class="n">${num(l.usd, 4)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted">${A('No model calls this month: everything ran on the rules.', 'لا استدعاءات هذا الشهر: كل شيء عمل بالقواعد.')}</p>`}
    <p class="small muted">${esc(A(ai.note, 'التكلفة تقديرية من أسعار القائمة. فاتورة المزوّد هي المرجع.'))}</p>
    ${can('policy_edit') ? `<div class="row"><label>${A('Calls a day', 'استدعاءات يوميًا')} <input id="ai-day" type="number" min="0" value="${ai.limits.daily_calls}"></label><label>${A('Monthly budget (USD, empty = plan)', 'الميزانية الشهرية (دولار، فارغ = الخطة)')} <input id="ai-month" type="number" min="0" step="1" value="${ai.limits.monthly_usd ?? ''}"></label><button class="small" id="ai-save" type="button">${A('Save limits', 'حفظ الحدود')}</button></div><p class="small muted">${A('Above a limit the rules answer; nothing else stops.', 'فوق الحد تجيب القواعد؛ لا يتوقف شيء آخر.')}</p>` : ''}</div>` : ''}
  ${ob ? `<div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2>${A('Onboarding', 'التجهيز')}</h2>${pill(`${ob.done}/${ob.total}`, ob.done === ob.total ? 'good' : 'warn')}</div>
    <ol class="list">${ob.steps.map((/** @type {any} */ s) => `<li>${s.done ? icon('check') : icon('clock')} ${esc(A(s.en, s.ar))} ${s.done ? '' : `<a href="#${s.view}">${A('Go →', 'انتقل ←')}</a>`}</li>`).join('')}</ol>
    <h3 style="margin-top:12px">${A('Business type', 'نوع النشاط')}</h3><p class="small muted">${A('A template sets starting targets, rules and modules. Every value can be changed in Settings; confirm the targets with the client.', 'يضبط القالب الأهداف والقواعد والوحدات الأولية. يمكن تغيير كل قيمة في الإعدادات؛ أكّد الأهداف مع العميل.')}</p>
    <div class="grid g3">${ob.business_types.map((/** @type {any} */ b) => `<div class="card ${ob.current === b.id ? 'on' : ''}"><div class="row" style="justify-content:space-between"><b>${esc(A(b.en, b.ar))}</b>${ob.current === b.id ? pill(A('current', 'الحالي'), 'good') : ''}</div>
      <p class="small">${A('Target', 'المستهدف')} ${num(b.food_cost_target, 0)}% · ${b.modules.length} ${A('modules', 'وحدات')}</p><p class="small muted">${esc(b.note)}</p>
      ${ob.can_edit && ob.current !== b.id ? `<button class="small ghost" data-bt="${b.id}" type="button">${A('Apply', 'تطبيق')}</button>` : ''}</div>`).join('')}</div></div>` : ''}`;
  main.querySelector('#ai-save')?.addEventListener('click', async () => {
    try { await api('/api/platform/ai-limits', { body: { daily_calls: Number(/** @type {HTMLInputElement} */ (main.querySelector('#ai-day')).value), monthly_usd: /** @type {HTMLInputElement} */ (main.querySelector('#ai-month')).value === '' ? null : Number(/** @type {HTMLInputElement} */ (main.querySelector('#ai-month')).value) } }); toast(A('Limits saved.', 'حُفظت الحدود.')); serviceView(main); }
    catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
  });
  main.querySelectorAll('[data-bt]').forEach((/** @type {any} */ b) => b.addEventListener('click', async () => {
    if (!confirm(A('Apply this template? It changes the starting targets, rules and modules (you can change each in Settings).', 'تطبيق هذا القالب؟ سيغيّر الأهداف والقواعد والوحدات الأولية.'))) return;
    try { await api('/api/onboarding/business-type', { body: { id: b.dataset.bt } }); toast(A('Template applied.', 'طُبّق القالب.')); serviceView(main); } catch (e) { toast(/** @type {Error} */ (e).message, 'error'); }
  }));
  void money;
}
