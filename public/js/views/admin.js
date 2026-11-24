// @ts-check
// Audit trail, settings, and Platform & integrations (readiness, AI providers, hooks, import, cost calculator).
import { money, nm, num, t } from '../i18n.js';
import { icon } from '../icons.js';
import { $, A, api, can, ctx, date, empty, esc, head, pill, table, toast } from '../core.js';
import { autopilot } from './inbox.js';

export async function audit(main) {
  const j = await api('/api/audit');
  main.innerHTML = head(t('nav_audit'), A('Every change in this copy: who, what and when. Append-only.', 'كل تغيير في هذه النسخة: من وماذا ومتى. للإضافة فقط.')) + `
  <div class="card"><div class="scroll"><table><thead><tr><th>${t('date')}</th><th>${A('Who', 'من')}</th><th>${A('Action', 'الإجراء')}</th><th>${A('Subject', 'الموضوع')}</th><th>${A('Detail', 'التفاصيل')}</th></tr></thead><tbody>${j.events.map((e) => `<tr><td class="small">${esc(e.at.replace('T', ' '))}</td><td>${esc(e.actor)} <span class="small muted">${esc(e.role)}</span></td><td>${esc(e.action.replace(/_/g, ' '))}</td><td><span class="ref">${esc(e.subject_id || '')}</span></td><td class="small"><code>${esc(JSON.stringify(e.detail || '').slice(0, 160))}</code></td></tr>`).join('') || `<tr><td colspan="5">${empty()}</td></tr>`}</tbody></table></div></div>
  <div class="card" style="margin-top:14px"><h2>${A('Assistant runs', 'تشغيلات المساعد')}</h2><div class="scroll"><table><thead><tr><th>${t('date')}</th><th>${A('Who', 'من')}</th><th>${A('Question', 'السؤال')}</th><th>${A('Tools', 'الأدوات')}</th><th>${A('Model', 'النموذج')}</th><th class="n">ms</th></tr></thead><tbody>${j.agent_runs.map((r) => `<tr><td class="small">${esc(r.at.replace('T', ' '))}</td><td>${esc(r.actor)}</td><td class="small">${esc(r.question)}</td><td class="small">${esc(r.tools.map((x) => x.name).join(', '))}</td><td class="small">${esc(r.model)}</td><td class="n">${r.ms}</td></tr>`).join('')}</tbody></table></div></div>`;
}

export async function settings(main) {
  const j = await api('/api/settings'), P = j.policy, ed = j.can_edit ? '' : 'disabled';
  const branches = ctx.S.all_locations.filter((l) => l.kind === 'branch');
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
  <div class="card" style="margin-top:14px"><h2>${A('About this demo', 'عن هذا العرض')}</h2><p class="small">${A('Free-tier stack: Cloudflare Workers, D1 and static assets; Groq and Workers AI free tiers for reading photos and wording answers, with a daily cap after which everything runs on rules. Each visitor gets a private copy of the fictional data for 48 hours. Production would use the client’s identity provider, a document-AI service and a managed database in-region.', 'بنية مجانية: Cloudflare Workers وD1؛ وطبقات Groq وWorkers AI المجانية لقراءة الصور وصياغة الإجابات مع حد يومي تعمل بعده القواعد وحدها. لكل زائر نسخة خاصة من البيانات الوهمية لمدة 48 ساعة.')}</p><p class="small muted">v${esc(ctx.S.version)} · ${A('sandbox', 'النسخة')} ${esc(ctx.S.sandbox)}</p></div>`;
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
}

export const ST = { done: ['good', A('Done', 'مكتمل')], partial: ['warn', A('Partly', 'جزئي')], todo: ['bad', A('To do', 'مطلوب')], manual: ['blue', A('Off-system', 'خارج النظام')] };

export const CAPS = { llm: [A('Text and reasoning', 'النصوص والتحليل'), 'sparkles', A('Assistant answers, messages, investigator, recipe drafts', 'إجابات المساعد والرسائل والمحقق ومسودات الوصفات')], vision: [A('Reading photos and documents', 'قراءة الصور والمستندات'), 'invoices', A('Invoice photos, recipe cards, plate photos', 'صور الفواتير وبطاقات الوصفات وصور الأطباق')], speech: [A('Speech to text', 'تحويل الكلام إلى نص'), 'chat', A('Arabic voice logging of waste and receipts', 'تسجيل الهدر والاستلام بالصوت بالعربية')], embed: [A('Meaning search (embeddings)', 'البحث بالمعنى'), 'cpu', A('Matching supplier wording to items in Arabic and English', 'مطابقة أوصاف الموردين بالأصناف بالعربية والإنجليزية')] };

export const platform = async (main) => {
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
    const save = async (chain) => { try { await api('/api/platform/providers', { body: { capability: cap, chain } }); toast(t('done')); ctx.route(); } catch (e) { toast(e.message); } };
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
      if (r.committed) ctx.route();
    } catch (e) { toast(e.message); }
  };
  if ($('#im-check')) $('#im-check').onclick = () => runImport(false);
  if ($('#im-commit')) $('#im-commit').onclick = () => runImport(true);
};

export function capCard(c, override, admin) {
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

export const BASIS = { official: ['good', 'vendor price', 'سعر المورد'], 'third-party': ['warn', 'verify', 'يُتحقق منه'], estimate: ['blue', 'estimate', 'تقدير'], quote: ['', 'quote needed', 'يحتاج عرض سعر'] };

export const usd = (c) => (c == null ? '—' : Array.isArray(c) ? (c[0] === c[1] ? `$${num(c[0], 0)}` : `$${num(c[0], 0)}–${num(c[1], 0)}`) : `$${num(c, c < 10 && c % 1 ? 2 : 0)}`);
/** @param {HTMLElement} box @param {any} PR */

export function infraCard(box, PR) {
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
