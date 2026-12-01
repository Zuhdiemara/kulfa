// @ts-check
// The Kulfa agent: one goal → it investigates every branch step by step (each step is a real request, shown as it runs)
// → the money it found, ranked, with evidence → the owner approves an action and it lands in that person's inbox.
import { lang } from '../i18n.js';
import { icon } from '../icons.js';
import { $, A, api, esc, head, locName, pill, toast } from '../core.js';

const fmt = (n) => Math.round(n || 0).toLocaleString('en');
const sarTxt = (n) => (lang === 'ar' ? `${fmt(n)} ريال` : `SAR ${fmt(n)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Counts a number up, so the money found lands with weight (skipped for reduced motion). */
function countUp(el, to) {
  if (calm()) { el.textContent = sarTxt(to); return; }
  const t0 = performance.now(), d = 1100;
  const tick = (t) => { const k = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - k, 3); el.textContent = sarTxt(to * e); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

export async function agent(main) {
  const { goals } = await api('/api/ai/agent/goals');
  main.innerHTML = head(A('Kulfa agent', 'وكيل كلفة'), A('Give it a goal. It investigates every branch on its own, sizes every fix in SAR, and prepares the actions. Nothing changes until you approve.', 'أعطه هدفًا. يحقق في كل فرع بنفسه، ويقدّر كل إصلاح بالريال، ويجهّز الإجراءات. لا يتغير شيء حتى توافق.')) + `
  <div class="card agent-goal">
    <div class="agent-goal-row">${goals.map((g, i) => `<button type="button" class="goal ${i === 0 ? 'on' : ''}" data-goal="${esc(g.id)}" aria-pressed="${i === 0}">${esc(lang === 'ar' ? g.ar : g.en)}</button>`).join('')}</div>
    <div class="row" style="margin-top:12px;justify-content:space-between"><span class="small muted" id="ag-ai"></span><button id="ag-run" type="button">${icon('agent')}<span>${A('Run the agent', 'شغّل الوكيل')}</span></button></div>
  </div>
  <div class="agent-grid">
    <section class="card agent-trace" aria-live="polite"><h2>${A('What it is doing', 'ماذا يفعل')}</h2><ol id="ag-steps" class="ag-steps"><li class="muted small">${A('Choose a goal and run the agent.', 'اختر هدفًا وشغّل الوكيل.')}</li></ol></section>
    <section class="agent-result" id="ag-result"></section>
  </div>`;
  let goal = goals[0].id, running = false;
  main.querySelectorAll('[data-goal]').forEach((b) => b.onclick = () => { if (running) return; goal = b.dataset.goal; main.querySelectorAll('[data-goal]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); });
  $('#ag-run').onclick = () => run();

  async function run() {
    if (running) return; running = true; $('#ag-run').disabled = true;
    const list = $('#ag-steps'), result = $('#ag-result'); result.innerHTML = '';
    try {
      const plan = await api('/api/ai/agent/plan', { body: { goal } });
      $('#ag-ai').innerHTML = plan.ai ? `${icon('agent')} ${A('AI on: diagnosis and brief by AI, numbers by the cost engine', 'الذكاء الاصطناعي مفعّل: التشخيص والملخص بالذكاء الاصطناعي، والأرقام من محرك التكلفة')}` : A('AI is off or over its limit: the rules investigator stands in', 'الذكاء الاصطناعي متوقف أو تجاوز حده: يحل محله محقق القواعد');
      list.innerHTML = plan.steps.filter((s) => s.id !== 'plan').map((s, i) => `<li class="ag-step" data-step="${esc(s.id)}"><div class="ag-head"><span class="ag-dot">${i + 1}</span><b>${esc(lang === 'ar' ? s.title_ar : s.title_en)}</b><code class="small muted">${esc(s.tool)}</code><span class="ag-state small muted">${A('waiting', 'بانتظار')}</span></div><div class="ag-body"></div></li>`).join('')
        + `<li class="ag-step" data-step="plan"><div class="ag-head"><span class="ag-dot">${plan.steps.length}</span><b>${esc(A('Rank the actions and write the brief', 'ترتيب الإجراءات وكتابة الملخص'))}</b><code class="small muted">action_plan</code><span class="ag-state small muted">${A('waiting', 'بانتظار')}</span></div><div class="ag-body"></div></li>`;
      const findings = [];
      for (const s of plan.steps.filter((x) => x.id !== 'plan')) {
        const li = list.querySelector(`[data-step="${CSS.escape(s.id)}"]`); li.classList.add('run'); $('.ag-state', li).textContent = A('working…', 'يعمل…');
        const r = await api('/api/ai/agent/step', { body: { step: s.id } });
        li.classList.remove('run'); li.classList.add('done');
        $('.ag-state', li).innerHTML = `${r.engine === 'ai' ? pill(`AI · ${r.model || ''}`, 'blue') : pill(A('engine', 'المحرك'))} ${(r.ms / 1000).toFixed(1)}s`;
        const body = $('.ag-body', li);
        body.innerHTML = `<ul class="ag-obs">${r.observations.map((o) => `<li class="tone-${o.tone || 'info'}" dir="auto">${esc(lang === 'ar' ? o.ar : o.en)}</li>`).join('')}</ul><p class="ag-concl" dir="auto">${icon('arrow')} ${esc(lang === 'ar' ? r.conclusion_ar : r.conclusion_en)}</p>`;
        if (!calm()) { [...body.querySelectorAll('.ag-obs li')].forEach((x, i) => { x.style.animationDelay = `${i * 90}ms`; }); await sleep(250 + r.observations.length * 90); }
        if (s.id.startsWith('diagnose:') && r.data?.findings) for (const f of r.data.findings) findings.push({ ...f, location: s.location });
      }
      const li = list.querySelector('[data-step="plan"]'); li.classList.add('run'); $('.ag-state', li).textContent = A('working…', 'يعمل…');
      const t0 = performance.now(), p = await api(`/api/ai/agent/actions?lang=${lang}`, { body: { findings, goal } });
      li.classList.remove('run'); li.classList.add('done'); $('.ag-state', li).innerHTML = `${p.brief.by !== 'rules' ? pill(`AI · ${p.brief.by}`, 'blue') : pill(A('engine', 'المحرك'))} ${((performance.now() - t0) / 1000).toFixed(1)}s`;
      $('.ag-body', li).innerHTML = `<p class="ag-concl">${icon('arrow')} ${esc(A(`${p.actions.length} actions ranked by money a month.`, `${p.actions.length} إجراءً مرتبة حسب المال شهريًا.`))}</p>`;
      renderResult(result, p, findings, goal);
    } catch (e) { toast(e.message); } finally { running = false; $('#ag-run').disabled = false; }
  }
}

function renderResult(box, p, findings, goal) {
  const sumOf = (g) => p.actions.filter((a) => a.group === g && !a.one_off).reduce((s, a) => s + a.sar_month, 0);
  const monthly = sumOf('leak'), growth = sumOf('growth'), oneOff = p.actions.filter((a) => a.one_off).reduce((s, a) => s + a.sar_month, 0);
  const GROUPS = [['leak', A('Stop the leaks', 'أوقف الهدر'), A('Food cost and waste: money leaving the business every month.', 'تكلفة الطعام والهدر: مال يخرج من العمل كل شهر.')],
    ['control', A('Fix the controls', 'أصلح الضوابط'), A('Problems the AI diagnosed in the data and the process. Not sized yet: confirm them first.', 'مشكلات شخّصها الذكاء الاصطناعي في البيانات والإجراءات. غير مقدّرة بعد: تحقق منها أولًا.')],
    ['growth', A('Grow the margin', 'نمِّ الهامش'), A('Sales levers: same kitchen, more gross profit.', 'روافع المبيعات: نفس المطبخ، ربح إجمالي أكبر.')]];
  const conf = { high: A('high', 'عالية'), medium: A('medium', 'متوسطة'), low: A('low', 'منخفضة') };
  box.innerHTML = `<div class="card ag-money">
      <div class="small muted">${A('Leaking from food cost', 'الهدر في تكلفة الطعام')}</div>
      <div class="ag-big" id="ag-big">${sarTxt(0)}</div><div class="small muted">${A('a month, recoverable', 'شهريًا، قابلة للاسترداد')}${growth ? ` · ${A('plus', 'و')} ${sarTxt(growth)} ${A('a month in growth', 'شهريًا من النمو')}` : ''}${oneOff ? ` · ${sarTxt(oneOff)} ${A('one-off', 'لمرة واحدة')}` : ''}</div>
      <p class="ag-brief" dir="auto">${esc(p.brief.text)}</p>
      <div class="row small muted" style="justify-content:space-between"><span>${p.brief.by !== 'rules' ? `${A('Brief by AI', 'الملخص بالذكاء الاصطناعي')} (${esc(p.brief.by)}) · ${A('every number checked against the plan', 'كل رقم مطابق للخطة')}` : A('Brief by the rules (AI unavailable or its numbers did not match)', 'الملخص بالقواعد')}</span><button class="small" id="ag-top3" type="button">${A('Approve the top 3', 'اعتمد أهم 3')}</button></div>
    </div>
    ${GROUPS.map(([g, title, sub]) => { const xs = p.actions.filter((a) => a.group === g); if (!xs.length) return ''; const tot = xs.filter((a) => !a.one_off).reduce((s, a) => s + a.sar_month, 0);
      return `<div class="ag-group"><div class="ag-group-head"><h2>${title} <span class="small muted">(${xs.length})</span></h2>${tot ? `<b class="small">${sarTxt(tot)} ${A('a month', 'شهريًا')}</b>` : ''}</div><p class="small muted">${sub}</p>
    <ol class="ag-actions">${xs.map((a) => `<li class="card ag-act" data-id="${esc(a.id)}">
      <div class="ag-act-head"><span class="ag-rank">${a.rank}</span><div class="ag-act-title"><b dir="auto">${esc(a.title)}</b><div class="row small">${a.location ? pill(locName(a.location), 'blue') : ''}${pill(`${A('owner', 'المسؤول')}: ${a.owner}`)}${pill(`${A('confidence', 'الثقة')}: ${conf[a.confidence]}`, a.confidence === 'high' ? 'good' : 'warn')}${a.ai_cause ? pill(A('AI-diagnosed', 'شخّصه الذكاء الاصطناعي'), 'blue') : ''}</div></div>
        <div class="ag-sar">${a.sar_month ? `<b>${sarTxt(a.sar_month)}</b><span class="small muted">${a.one_off ? A('one-off', 'لمرة واحدة') : A('a month', 'شهريًا')}</span>` : `<span class="small muted">${A('not sized yet', 'غير مقدّر بعد')}</span>`}</div></div>
      <details><summary>${A('Why it believes this', 'لماذا يعتقد ذلك')}</summary><ul class="small">${a.why.map((w) => `<li dir="auto">${esc(w)}</li>`).join('')}</ul></details>
      <div class="small"><b>${A('First step', 'الخطوة الأولى')}:</b> <span dir="auto">${esc(a.first_step)}</span></div>
      <div class="small muted"><b>${A('Measure', 'القياس')}:</b> ${esc(a.kpi)} · <b>${A('Guardrail', 'الضابط')}:</b> ${esc(a.guardrail)}</div>
      <div class="row" style="margin-top:8px">${a.approved ? pill(A(`Approved · in ${a.owner}'s inbox`, `معتمد · في صندوق ${a.owner}`), 'good') : `<button class="small" data-approve="${esc(a.id)}" type="button">${icon('check')}<span>${A('Approve', 'اعتمد')}</span></button>`}</div>
    </li>`).join('')}</ol></div>`; }).join('')}
    <p class="small muted">${esc(p.note)} ${A('Period', 'الفترة')}: ${esc(p.period.join(' → '))}.</p>`;
  countUp($('#ag-big'), monthly);
  const approve = async (id) => {
    const btn = box.querySelector(`[data-approve="${CSS.escape(id)}"]`); if (!btn) return;
    btn.disabled = true;
    try { await api('/api/ai/agent/approve', { body: { id, findings, goal } }); const a = p.actions.find((x) => x.id === id); a.approved = true; btn.outerHTML = pill(A(`Approved · in ${a.owner}'s inbox`, `معتمد · في صندوق ${a.owner}`), 'good'); }
    catch (e) { btn.disabled = false; toast(e.message); }
  };
  box.querySelectorAll('[data-approve]').forEach((b) => b.onclick = () => approve(b.dataset.approve));
  $('#ag-top3').onclick = async () => { for (const a of p.actions.filter((x) => x.group === 'leak').slice(0, 3)) if (!a.approved) await approve(a.id); toast(A('Top 3 approved: each is in its owner\'s inbox', 'اعتُمدت أهم 3: كل منها في صندوق مسؤوله')); };
}
