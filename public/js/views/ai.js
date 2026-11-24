// @ts-check
// The assistant, the AI tools screen and the profit studio.
import { lang, money, nm, num, pct, t } from '../i18n.js';
import { icon } from '../icons.js';
import { $, A, api, barsCard, can, ctx, date, empty, esc, head, locName, locSelect, pill, table, toast } from '../core.js';
import { fileB64, gapPill, myBranch } from './parts.js';
import { backtestPanel, whatIfPanel } from './insights.js';

export async function assistant(main) {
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
}

/** @type {[string, string, string, () => boolean][]} */
export const AI_IDEAS = [
  ['recipe', 'Recipe card → draft recipe', 'بطاقة وصفة ← مسودة وصفة', () => can('policy_edit') || can('production_record')],
  ['voice', 'Voice logging (Arabic or English)', 'التسجيل الصوتي (عربي أو إنجليزي)', () => can('waste_log') || can('transfer_receive')],
  ['count', 'What to count today', 'ماذا نجرد اليوم', () => true],
  ['message', 'Morning message', 'رسالة الصباح', () => ctx.S.locations.some((l) => l.kind === 'branch')],
  ['match', 'Smarter item matching', 'مطابقة أذكى للأصناف', () => can('invoice_review')],
  ['investigate', 'Variance investigator', 'محقق الفروقات', () => (can('assistant') || can('view_group')) && ctx.S.locations.some((l) => l.kind === 'branch')],
  ['portion', 'Portion checks', 'فحص الحصص', () => can('waste_log') || can('view_group')],
  ['menu', 'Menu engineering', 'هندسة القائمة', () => can('view_group') || ctx.S.user.role === 'branch_manager'],
  ['events', 'Event and party costing', 'تسعير المناسبات والحفلات', () => can('policy_edit') || ctx.S.user.role === 'branch_manager'],
  ['forecast', 'Forecast with the Saudi calendar', 'التنبؤ بالتقويم السعودي', () => can('recommend_view')],
  ['suppliers', 'Supplier benchmark and negotiation', 'مقارنة الموردين والتفاوض', () => can('recommend_view')],
  ['expiry', 'Use before expiry', 'الاستخدام قبل انتهاء الصلاحية', () => true],
  ['pos', 'POS pattern alerts', 'تنبيهات أنماط نقاط البيع', () => ['ceo', 'cost_controller', 'branch_manager', 'admin'].includes(ctx.S.user.role)],
  ['whatif', 'Price what-if', 'ماذا لو تغيّر السعر', () => can('view_group') || ctx.S.user.role === 'branch_manager'],
  ['backtest', 'Forecast quality (backtest)', 'جودة التنبؤ (اختبار رجعي)', () => can('recommend_view') || can('view_group') || can('waste_log')],
];

export const AI = {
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
          ${r.menu_item_id && can('policy_edit') && r.lines.every((l) => l.item_id && l.qty_base != null) ? `<div class="row"><label>${A('Effective from', 'يسري من')} <input type="date" id="rc-from" value="${ctx.S.period[0]}"></label><button id="rc-save">${A('Save as recipe version', 'احفظ كإصدار وصفة')}</button></div>` : ''}`;
        if ($('#rc-save')) $('#rc-save').onclick = async () => { try { const s2 = await api('/api/recipes', { body: { menu_item_id: r.menu_item_id, effective_from: $('#rc-from').value, note: `Drafted from a recipe card (${r.by}), reviewed by ${ctx.S.user.id}`, lines: r.lines.map((l) => ({ item_id: l.item_id, qty: l.qty_base })) } }); toast(`v${s2.version} ${A('saved', 'حُفظ')}`); } catch (e) { toast(e.message); } };
      } catch (e) { toast(e.message); }
    };
  },
  async voice(el) {
    const l0 = ctx.S.user.locations.find((x) => x !== '*') || myBranch();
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
    const l = ctx.S.locations.find((x) => x.kind === 'branch')?.id || ctx.S.locations[0].id;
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
      $('#mt-out').innerHTML = `<p><b>${A('Words and vocabulary', 'الكلمات والمفردات')}</b>: ${r.lexical.via === 'supplier_map' ? A('known supplier description', 'وصف مورد معروف') : list(r.lexical.candidates) || '—'}</p><p><b>${A('Embeddings', 'التضمينات')}</b>: ${r.semantic ? list(r.semantic.candidates) : esc(r.note)}</p>${r.ai ? `<p><b>${A('AI pick', 'اختيار الذكاء الاصطناعي')}</b>: ${r.ai.item_id ? esc((r.ai.candidates.find((c) => c.item_id === r.ai.item_id) || {}).name_en || r.ai.item_id) : A('Not in the catalogue', 'غير موجود في القائمة')} <span class="small muted">${Math.round(r.ai.confidence * 100)}% · ${esc(r.ai.via)}</span></p>` : ''}`; } catch (e) { toast(e.message); } };
    $('#mt-go').click();
  },
  async investigate(el) {
    el.innerHTML = `<div class="row">${locSelect('iv-loc', myBranch(), ['branch'])}<button id="iv-go">${A('Investigate', 'حقّق')}</button></div><div id="iv-out"></div>`;
    $('#iv-go').onclick = async () => { const r = await api(`/api/ai/investigate?loc=${$('#iv-loc').value}`);
      const by = r.engine === 'ai' ? `${pill(A('AI diagnosis', 'تشخيص بالذكاء الاصطناعي'), 'ok')} <span class="small muted">${esc(r.model || '')}</span>` : `${pill(A('Rules', 'القواعد'), '')} <span class="small muted">${esc(r.ai_note || '')}</span>`;
      $('#iv-out').innerHTML = `<p>${by}</p><p class="small muted">${esc(r.note)} ${t('gap_to_target')}: ${gapPill(r.gap_to_target_pts)}</p><ol>${r.hypotheses.map((h) => `<li style="margin-bottom:10px"><b>${esc(h.title)}</b> ${pill(h.strength, h.strength === 'strong' ? 'bad' : h.strength === 'moderate' ? 'warn' : '')}<ul class="small">${h.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul><div class="small"><b>${A('Check', 'التحقق')}:</b> ${esc(h.check)}</div></li>`).join('')}</ol>`; };
    $('#iv-go').click();
  },
  async portion(el) {
    const r = await api('/api/ai/portions'), l0 = ctx.S.user.locations.find((x) => x !== '*') || myBranch();
    const opts = r.menu.flatMap((m) => m.items.map((i) => `<option value="${m.id}|${i.item_id}">${esc(nm(m))} · ${esc(i.name_en)} (${num(i.standard_g, 0)} g)</option>`)).join('');
    el.innerHTML = `<table><thead><tr><th>${t('location')}</th><th>${A('Dish · ingredient', 'الصنف · المكوّن')}</th><th class="n">${A('Checks', 'الفحوص')}</th><th class="n">${A('Standard', 'المعيار')}</th><th class="n">${A('Average', 'المتوسط')}</th><th></th></tr></thead><tbody>${r.summary.map((x) => `<tr><td>${esc(locName(x.location_id))}</td><td>${esc(x.name)} · ${esc(x.item)}</td><td class="n">${x.n}</td><td class="n">${num(x.standard_g, 0)} g</td><td class="n">${num(x.avg_g, 0)} g (${num(x.avg_pct, 0)}%)</td><td>${x.flag ? pill(x.flag === 'over' ? A('over-portioned', 'حصة زائدة') : A('under', 'حصة ناقصة'), 'bad') : ''}</td></tr>`).join('')}</tbody></table>
      <h3 style="margin-top:10px">${A('Weigh a portion', 'زن حصة')}</h3><div class="row"><label>${t('location')} ${locSelect('pc-loc', l0, ['branch'])}</label><select id="pc-di">${opts}</select><input type="number" id="pc-g" placeholder="g" min="1"><button id="pc-save">${t('save')}</button></div>
      <h3 style="margin-top:10px">${A('Or estimate from a photo of the plate', 'أو قدّر من صورة الطبق')}</h3><div class="row">${Object.entries(r.samples).map(([k, v]) => `<button class="ghost small" data-ps="${k}">${esc(v.title)}</button>`).join('')}<input type="file" id="pc-file" accept="image/png,image/jpeg,image/webp" capture="environment"><button class="ghost" id="pc-photo">${A('Estimate', 'قدّر')}</button></div><div id="pc-out"></div>
      <p class="small muted">${A('Photos are of food only, never of people. A photo estimate below 60% confidence is “inconclusive” and is not recorded unless a person confirms it.', 'الصور للطعام فقط وليست للأشخاص. التقدير بثقة أقل من 60٪ «غير حاسم» ولا يُسجّل إلا إذا أكده شخص.')}</p>`;
    $('#pc-save').onclick = async () => { const [m, i] = $('#pc-di').value.split('|'); try { const x = await api('/api/ai/portions', { body: { location: $('#pc-loc').value, menu_item_id: m, item_id: i, measured_g: Number($('#pc-g').value), method: 'scale' } }); toast(`${num(x.pct, 0)}% ${A('of standard', 'من المعيار')}`); ctx.route(); } catch (e) { toast(e.message); } };
    const estimate = async (body) => { try { const x = await api('/api/ai/portions/estimate', { body }); if (!x.ok) return toast(x.error);
      $('#pc-out').innerHTML = `<p>${A('Estimate', 'التقدير')}: <b>${num(x.estimate_g, 0)} g</b> vs ${num(x.standard_g, 0)} g (${num(x.pct, 0)}%) · ${t('confidence')} ${Math.round(x.confidence * 100)}% · <code>${esc(x.by)}</code> ${x.conclusive ? '' : pill(A('inconclusive', 'غير حاسم'), 'warn')}</p><button class="ghost small" id="pc-rec">${A('Record this estimate', 'سجّل هذا التقدير')}</button>`;
      $('#pc-rec').onclick = async () => { try { await api('/api/ai/portions', { body: { location: $('#pc-loc').value, menu_item_id: body.menu_item_id, item_id: body.item_id, measured_g: x.estimate_g, method: 'photo', confidence: x.confidence, confirmed: !x.conclusive && confirm(A('The estimate is inconclusive. Record it anyway as confirmed by you?', 'التقدير غير حاسم. هل تسجله بتأكيدك؟')) } }); toast(t('done')); ctx.route(); } catch (e) { toast(e.message); } }; } catch (e) { toast(e.message); } };
    el.querySelectorAll('[data-ps]').forEach((b) => b.onclick = () => { const s2 = r.samples[b.dataset.ps]; estimate({ sample: b.dataset.ps, menu_item_id: s2.menu_item_id, item_id: s2.item_id }); });
    $('#pc-photo').onclick = async () => { const f = $('#pc-file').files[0]; if (!f) return toast(A('Choose a photo', 'اختر صورة')); const [m, i] = $('#pc-di').value.split('|'); estimate({ data: await fileB64(f), mime: f.type, menu_item_id: m, item_id: i }); };
  },
  async menu(el) {
    el.innerHTML = `<div class="row">${can('view_group') ? `<select id="me-loc"><option value="">${t('group')}</option>${ctx.S.locations.filter((l) => l.kind === 'branch').map((l) => `<option value="${l.id}">${esc(nm(l))}</option>`).join('')}</select>` : locSelect('me-loc', myBranch(), ['branch'])}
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
    if (!r.enabled) { el.innerHTML = `<div class="check info">${esc(r.reason)}</div>${can('policy_edit') ? `<button class="ghost" id="pos-on">${A('Enable (I confirm an HR policy is in place)', 'تفعيل (أؤكد وجود سياسة موارد بشرية)')}</button>` : ''}`; if ($('#pos-on')) $('#pos-on').onclick = async () => { if (!confirm(A('Enable POS pattern alerts? Confirm the client has an agreed HR policy for reviewing them.', 'تفعيل تنبيهات أنماط نقاط البيع؟ أكد وجود سياسة موارد بشرية متفق عليها.'))) return; await api('/api/settings', { body: { pos_patterns_enabled: true } }); toast(t('done')); ctx.route(); }; return; }
    el.innerHTML = r.patterns.length ? `<ul class="list">${r.patterns.map((x) => `<li><b>${esc(x.code)}</b> · ${esc(locName(x.location_id))} · ${esc(x.shift)} · ${esc(x.wording)} <span class="small muted">p=${x.p_value}</span></li>`).join('')}</ul>` : `<p class="muted">${esc(r.reason || A('No pattern above the rule.', 'لا نمط يتجاوز القاعدة.'))}</p>`;
    el.innerHTML += `<p class="small muted">${esc(r.rule || '')} ${A('Pseudonymous codes only; review with the void reasons and the HR policy.', 'رموز مستعارة فقط؛ تُراجع مع أسباب الإلغاء وسياسة الموارد البشرية.')}</p>`;
  },
};

export const ai = async (main, args) => {
  const list = AI_IDEAS.filter(([, , , ok]) => ok());
  main.innerHTML = head(A('AI tools', 'أدوات الذكاء الاصطناعي'), A('Thirteen AI features. Each one drafts or ranks; rules compute the numbers; a person confirms anything that changes stock, money or records. Every one also works with no model.', 'ثلاث عشرة ميزة: كل منها يصوغ أو يرتب، والقواعد تحسب الأرقام، والشخص يؤكد أي تغيير على المخزون أو المال أو السجلات. وكلها تعمل حتى دون نموذج.')) +
    `<div class="row" style="margin-bottom:12px">${list.map(([k, en, ar], i) => `<a class="pill blue" href="#ai/${k}">${i + 1}. ${esc(A(en, ar))}</a>`).join(' ')}</div>` +
    list.map(([k, en, ar]) => `<div class="card" id="ai-${k}" style="margin-bottom:14px"><h2>${esc(A(en, ar))}</h2><div data-ai="${k}"><p class="muted">${t('loading')}</p></div></div>`).join('');
  for (const [k] of list) { const el = main.querySelector(`[data-ai="${k}"]`); try { await AI[k](el); } catch (e) { el.innerHTML = `<p class="muted">${esc(e.message)}</p>`; } }
  if (args[0]) document.getElementById(`ai-${args[0]}`)?.scrollIntoView({ block: 'start' });
};

export const profit = async (main) => {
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
