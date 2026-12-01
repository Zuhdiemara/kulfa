// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { aiAllowed } from '../aiusage.ts';
import { briefMessage } from '../ai/message.ts';
import { countPlan } from '../ai/countplan.ts';
import { parseBooking } from '../ai/events.ts';
import { nearExpiry } from '../ai/expiry.ts';
import { investigate } from '../ai/investigate.ts';
import { diagnose } from '../ai/diagnose.ts';
import { benchCase, benchData, rulesFindings, scoreCase } from '../bench.ts';
import { buildInvoice, readInvoice, validate } from '../invoice.ts';
import { menuEngineering } from '../ai/menu.ts';
import { estimateFromPhoto, PLATE_SAMPLES, portionSummary, standardGrams } from '../ai/portion.ts';
import { posPatterns } from '../ai/pos.ts';
import { advisor, attachGaps, branchPnl, mixShift, opportunities, priceTests, productionPlan, quality, simulate, wasteAnalytics } from '../ai/profit.ts';
import { readCard, RECIPE_SAMPLES } from '../ai/recipecard.ts';
import { calendar, seasonalForecast } from '../ai/seasonal.ts';
import { benchmark, negotiationDraft } from '../ai/suppliers.ts';
import { parseVoice } from '../ai/voice.ts';
import { dailyUsage } from '../forecast.ts';
import { aiMatch, matchLine, semanticMatch } from '../matching.ts';
import { envWith, transcribe } from '../llm.ts';
import { can, Denied, require, sees, visibleLocations } from '../auth.ts';
import { addDays } from '../dates.ts';
import { audit, now, uid } from '../store.ts';
import { body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function aiRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- AI features (each has a rules-only path; models only draft, and their output is validated) ------------------------
  if (p.startsWith('/api/ai/')) {
    const aiOn = async () => !url.searchParams.get('rules_only') && (await aiAllowed(db, env, S, d.policy));
    const aiEnv = async () => envWith(env, { AI_OFF: !(await aiOn()) });
    const lang = url.searchParams.get('lang') === 'ar' ? 'ar' : 'en';
    const locParam = (fallbackKinds = ['branch']) => { const l = url.searchParams.get('loc') || visibleLocations(user, d.locations.filter((x) => fallbackKinds.includes(x.kind)).map((x) => x.id))[0]; if (!l || !loc(l)) throw new Denied('Choose a location'); if (!sees(user, l)) throw new Denied('This location is outside your access.'); return l; };
    // 1. Recipe card → draft recipe
    if (p === '/api/ai/recipe-samples') return ok({ samples: RECIPE_SAMPLES });
    if (p === '/api/ai/recipe-draft' && M === 'POST') {
      if (!can(user, 'policy_edit') && !can(user, 'production_record')) return bad('Your role cannot draft recipes.', 403);
      const b = await body(req);
      const text = b.sample ? RECIPE_SAMPLES[b.sample]?.text : typeof b.text === 'string' ? b.text.slice(0, 3000) : undefined;
      const image = typeof b.data === 'string' && ['image/png', 'image/jpeg', 'image/webp'].includes(b.mime) && b.data.length < 5_600_000 ? { mime: b.mime, b64: b.data } : undefined;
      if (!text && !image) return bad('Paste the recipe card text, choose a sample, or upload a photo.');
      const draft = await readCard(await aiEnv(), d, { text, image });
      await db.batch([audit(db, S, user, 'ai_recipe_drafted', 'recipe', draft.menu_item_id, { by: draft.by, lines: draft.lines.length })]);
      return ok(draft);
    }
    // 2. Voice or typed sentence → draft waste entry or receipt line
    if (p === '/api/ai/voice' && M === 'POST') {
      const b = await body(req), l = b.location || user.locations.find((x) => x !== '*') || 'B1';
      if (!loc(l) || !sees(user, l) || !(can(user, 'waste_log') || can(user, 'transfer_receive'))) return bad('You can log only at your own locations.', 403);
      let text = typeof b.text === 'string' ? b.text.slice(0, 300) : '', heard: string | null = null;
      if (!text && typeof b.audio === 'string' && b.audio.length < 3_000_000) {
        if (!(await aiOn())) return bad('Speech-to-text is not available right now: type the sentence instead.', 503);
        const bytes = Uint8Array.from(atob(b.audio), (c) => c.charCodeAt(0));
        const tr = await transcribe(env, new Blob([bytes], { type: String(b.mime || 'audio/webm') })).catch(() => null);
        if (!tr) return bad('Speech-to-text is not available right now: type the sentence instead.', 503);
        text = tr.text.slice(0, 300); heard = tr.model;
      }
      if (!text.trim()) return bad('Say or type what happened.');
      const draft = await parseVoice(await aiEnv(), d, user, l, text);
      return ok({ ...draft, heard_by: heard, note: 'Draft only: confirm to post it through the normal checked route.' });
    }
    // 3. Count plan
    if (p === '/api/ai/count-plan') { const l = locParam(['branch', 'kitchen', 'warehouse']); return ok({ location: l, items: countPlan(d, l, Number(url.searchParams.get('n')) || 8) }); }
    // 4. Morning message
    if (p === '/api/ai/brief-message') { const l = locParam(); return ok(await briefMessage(await aiEnv(), d, l, lang)); }
    // 5. Semantic match (used by the invoice reviewer for a hard line)
    if (p === '/api/ai/match' && M === 'POST') {
      require(user, 'invoice_review');
      const b = await body(req), desc = String(b.desc || '').slice(0, 200);
      if (!desc) return bad('Give a description');
      const lexical = (await import('../matching.ts')).matchLine(d, b.supplier_id || null, desc, b.unit || null);
      const on = await aiOn();
      const sem = on ? await semanticMatch(env, d, desc).catch(() => null) : null;
      const ai = on ? (await aiMatch(env, d, [desc]).catch(() => null)) : null;
      return ok({ ai: ai?.results[0] ?? null, ai_model: ai?.model ?? null, lexical, semantic: sem, note: ai?.results[0]?.via === 'ai' ? 'AI pick from the shortlist: a suggestion for the reviewer, not a mapping.' : sem ? 'Embeddings: a suggestion for the reviewer, not a mapping.' : 'AI unavailable: word and vocabulary matching only.' });
    }
    // The Kulfa agent: a goal → a plan of steps → each step run as its own request → ranked actions → one-tap approval.
    if (p.startsWith('/api/ai/agent/')) {
      if (!can(user, 'view_group') && !can(user, 'policy_edit')) return bad('The agent works for the owner and the cost controller.', 403);
      const A = await import('../ai/agent.ts');
      const goalOf = (g: unknown) => (A.GOALS.some((x) => x.id === g) ? g : 'money') as any;
      if (p === '/api/ai/agent/goals') return ok({ goals: A.GOALS });
      if (p === '/api/ai/agent/plan' && M === 'POST') { const b = await body(req); return ok({ goal: goalOf(b.goal), steps: A.planFor(d, goalOf(b.goal)), ai: await aiOn() }); }
      if (p === '/api/ai/agent/step' && M === 'POST') {
        const b = await body(req), step = String(b.step || ''), t0 = Date.now();
        let r;
        if (step === 'scan') r = A.scan(d);
        else if (step === 'suppliers') r = A.suppliersStep(d);
        else if (step === 'profit') r = A.profitStep(d);
        else if (step.startsWith('diagnose:')) { const l = step.slice(9); if (!loc(l) || !sees(user, l)) return bad('Unknown or hidden location', 403); r = await A.diagnoseStep(await aiEnv(), d, l); }
        else return bad('Unknown step');
        const res = ok({ ...r, ms: r.ms ?? Date.now() - t0 }); res.headers.set('x-kulfa-no-store', '1'); return res;
      }
      // The diagnosis findings come back from the browser: only their shape is trusted (known cause, location and item);
      // they add explanation, never money. Every SAR figure is recomputed here by the engine.
      const cleanFindings = (xs: unknown) => (Array.isArray(xs) ? xs : []).slice(0, 30).map((f: any) => ({ location: String(f?.location || ''), cause: String(f?.cause || '') as any, item_id: f?.item_id ? String(f.item_id) : null,
        evidence: String(f?.evidence || '').slice(0, 300), check: String(f?.check || '').slice(0, 300) })).filter((f) => loc(f.location) && f.cause in (A as any).CAUSE_KEYS && (!f.item_id || d.items.some((i) => i.id === f.item_id)));
      if (p === '/api/ai/agent/actions' && M === 'POST') {
        const b = await body(req), acts = A.actions(d, cleanFindings(b.findings), goalOf(b.goal));
        const br = await A.brief(await aiEnv(), d, acts, lang);
        const open = new Set((await db.prepare("SELECT id FROM tasks WHERE sb = ? AND day = ? AND kind = 'agent_action'").bind(S, d.today).all<any>()).results.map((r) => r.id));
        const res = ok({ actions: acts.map((a) => ({ ...a, approved: open.has(`${d.today}:agent:${a.id}`) })), brief: br, period: [d.period_from, d.period_to], note: 'Every SAR figure is computed by the cost engine from fictional demo data; the diagnosis and the brief are written by AI and checked against that evidence.' });
        res.headers.set('x-kulfa-no-store', '1'); return res;
      }
      if (p === '/api/ai/agent/approve' && M === 'POST') {
        const b = await body(req), acts = A.actions(d, cleanFindings(b.findings), goalOf(b.goal)), a = acts.find((x) => x.id === String(b.id || ''));
        if (!a) return bad('That action is no longer in the plan.', 404);
        const t = A.toTask(d, a, user.name || user.id);
        await db.batch([db.prepare('INSERT INTO tasks (sb, id, day, kind, payload, status, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (sb, id) DO NOTHING').bind(S, t.id, d.today, t.kind, JSON.stringify(t), 'open', at),
          audit(db, S, user, 'agent_approve', 'task', t.id, { action: a.id, sar_month: a.sar_month })]);
        return ok({ task: t });
      }
      return bad('Not found', 404);
    }
    // 6. Variance investigator
    if (p === '/api/ai/investigate') {
      if (!can(user, 'assistant') && !can(user, 'view_group')) return bad('Your role cannot investigate variances.', 403);
      const r = await diagnose(await aiEnv(), d, locParam()), res = ok(r);
      // A rules fallback (AI off or over its limit) is not cached, so the AI answer returns as soon as the AI does.
      if (r.engine === 'rules') res.headers.set('x-kulfa-no-store', '1');
      return res;
    }
    // Benchmark endpoints (eval/ai-bench): only when the deployment sets BENCH=1, which the live demo never does.
    if (p.startsWith('/api/ai/bench/')) {
      if ((env as any).BENCH !== '1') return bad('Not found', 404);
      const b = M === 'POST' ? await body(req) : {};
      if (p === '/api/ai/bench/diagnose') {
        const c = benchCase(Number(b.n) || 0), data = benchData(c, at.slice(0, 10));
        const rules = investigate(data, c.loc), ai = b.rules_only ? null : await diagnose(env, data, c.loc);
        const rf = rulesFindings(rules.hypotheses), rfStrong = rulesFindings(rules.hypotheses.filter((h) => h.strength !== 'weak'));
        return ok({ n: c.n, loc: c.loc, truth: c.truth, engine: ai?.engine ?? null, model: ai?.model ?? null, ai: ai?.findings ?? null,
          ai_score: ai?.findings ? scoreCase(c.truth, ai.findings) : null, ai_unguarded_score: ai && 'unguarded' in ai && ai.unguarded ? scoreCase(c.truth, ai.unguarded) : null, rules: rf, rules_score: scoreCase(c.truth, rf), rules_strong_score: scoreCase(c.truth, rfStrong) });
      }
      if (p === '/api/ai/bench/match') {
        const descs = (Array.isArray(b.descs) ? b.descs : []).map((x: unknown) => String(x).slice(0, 200)).slice(0, 12);
        const ai = await aiMatch(env, d, descs);
        return ok({ model: ai.model, results: descs.map((x: string, k: number) => ({ desc: x, ai: ai.results[k], embedding: ai.results[k].embedding, embedding_margin: ai.results[k].embedding?.margin ?? null, rules: matchLine(d, null, x) })) });
      }
      if (p === '/api/ai/bench/read' && M === 'POST') {
        const b64 = String(b.b64 || ''), mime = String(b.mime || 'image/png');
        if (!b64 || b64.length > 6_000_000) return bad('Give a base64 image under about 4 MB');
        const t0 = Date.now(), r = await readInvoice(env as any, mime, b64);
        // The app's own checks on the reading (price history, arithmetic, VAT, dates, supplier), as a reviewer would see them.
        const checks = r.ex ? validate(d, buildInvoice(d, r.ex, { id: 'BENCH', location: 'WH', by: user.id, at })).map((x) => ({ code: x.code, severity: x.severity })) : [];
        return ok({ ex: r.ex, attempts: r.attempts, checks, ms: Date.now() - t0 });
      }
      return bad('Not found', 404);
    }
    // 7. Portion checks
    if (p === '/api/ai/portions' && M === 'GET') {
      const scope = can(user, 'view_group') ? undefined : user.locations.find((x) => x !== '*');
      const menu = d.menu.filter((m) => d.recipes.some((r) => r.menu_item_id === m.id)).map((m) => ({ id: m.id, name_en: m.name_en, name_ar: m.name_ar, items: (d.recipes.find((r) => r.menu_item_id === m.id)?.versions.at(-1)?.lines || []).map((l) => ({ item_id: l.item_id, name_en: d.items.find((i) => i.id === l.item_id)?.name_en, standard_g: standardGrams(d, m.id, l.item_id) })).filter((x) => x.standard_g) }));
      return ok({ summary: portionSummary(d, scope), recent: d.portionChecks.filter((c) => sees(user, c.location_id)).slice(-20).reverse(), samples: PLATE_SAMPLES, menu });
    }
    if (p === '/api/ai/portions/estimate' && M === 'POST') {
      const b = await body(req);
      const image = typeof b.data === 'string' && ['image/png', 'image/jpeg', 'image/webp'].includes(b.mime) && b.data.length < 5_600_000 ? { mime: b.mime, b64: b.data } : undefined;
      return ok(await estimateFromPhoto(await aiEnv(), d, { sample: b.sample, image, menu_item_id: String(b.menu_item_id || ''), item_id: String(b.item_id || '') }));
    }
    if (p === '/api/ai/portions' && M === 'POST') {
      const b = await body(req), l = String(b.location || '');
      if (!loc(l) || !sees(user, l) || !(can(user, 'waste_log') || can(user, 'view_group'))) return bad('You can check portions only at your own locations.', 403);
      const std = standardGrams(d, String(b.menu_item_id), String(b.item_id)), g = Number(b.measured_g);
      if (std == null) return bad('That ingredient is not in this dish’s recipe (or is counted in pieces).');
      if (!(g > 0 && g < std * 10)) return bad('Enter the weight in grams');
      const method = b.method === 'photo' ? 'photo' : 'scale', conf = method === 'photo' ? Math.max(0, Math.min(1, Number(b.confidence) || 0)) : 1;
      if (method === 'photo' && conf < 0.6 && !b.confirmed) return bad('The photo estimate is inconclusive (confidence below 0.6). Weigh the portion, or confirm the estimate yourself.', 409);
      const id = uid('PC');
      await db.batch([db.prepare('INSERT INTO portion_checks (sb, id, location_id, menu_item_id, item_id, standard_g, measured_g, method, confidence, at, by, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(S, id, l, b.menu_item_id, b.item_id, std, g, method, b.confirmed ? 1 : conf, at, user.id, String(b.note || '').slice(0, 200) || null),
        audit(db, S, user, 'portion_checked', 'portion', id, { dish: b.menu_item_id, item: b.item_id, standard_g: std, measured_g: g, method })]);
      return ok({ id, standard_g: std, measured_g: g, pct: Math.round((g / std) * 1000) / 10 });
    }
    // 8. Menu engineering
    if (p === '/api/ai/menu') {
      const l = url.searchParams.get('loc'); if (l && !sees(user, l)) return bad('This location is outside your access.', 403);
      if (!l && !can(user, 'view_group')) return bad('Choose one of your locations', 403);
      const item = url.searchParams.get('item'), pct = Number(url.searchParams.get('pct'));
      return ok(menuEngineering(d, l, item && isFinite(pct) && Math.abs(pct) <= 100 ? { item_id: item, pct } : undefined));
    }
    // 9. Events
    if (p === '/api/ai/events' && M === 'GET') return ok({ events: d.plannedEvents.filter((e) => sees(user, e.location_id)), target_pct: d.policy.event_food_cost_pct });
    if (p === '/api/ai/event-draft' && M === 'POST') {
      const b = await body(req), l = String(b.location || 'B1');
      if (!loc(l) || !sees(user, l) || !(can(user, 'policy_edit') || user.role === 'branch_manager')) return bad('Only a branch manager or the cost controller can cost events.', 403);
      const text = String(b.text || '').trim(); if (!text) return bad('Describe the booking');
      return ok(await parseBooking(await aiEnv(), d, text, l));
    }
    if (p === '/api/ai/events' && M === 'POST') {
      const b = await body(req), e = b.draft, l = String(e?.location || '');
      if (!loc(l) || !sees(user, l) || !(can(user, 'policy_edit') || user.role === 'branch_manager')) return bad('Only a branch manager or the cost controller can plan events.', 403);
      if (!(e.guests > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || '') || e.date <= d.today || !Array.isArray(e.dishes) || !e.dishes.length) return bad('A planned event needs guests, a future date and at least one menu dish.');
      // Recompute from the dishes and portions (never trust a cost sent by the browser).
      const dr = await parseBooking(envWith(env, { AI_OFF: true }), d, `${e.guests} guests ${e.date} ${e.dishes.map((x: any) => d.menu.find((m) => m.id === x.menu_item_id)?.name_en).filter(Boolean).join(', ')}`, l);
      const id = uid('EV');
      await db.batch([db.prepare('INSERT INTO planned_events (sb, id, location_id, date, guests, title, lines, menu, cost, quote, status, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(S, id, l, e.date, e.guests, String(e.title || 'Event').slice(0, 80), JSON.stringify(dr.lines.map((x) => ({ item_id: x.item_id, qty_base: x.qty_base }))), JSON.stringify(dr.dishes.map((x) => ({ menu_item_id: x.menu_item_id, portions: x.portions }))), dr.cost, dr.quote_net, 'planned', user.id, at),
        audit(db, S, user, 'event_planned', 'event', id, { guests: e.guests, date: e.date, cost: dr.cost, quote: dr.quote_net })]);
      return ok({ id, cost: dr.cost, quote_net: dr.quote_net, note: 'Added to expected demand: purchase drafts now include its ingredients.' });
    }
    // 10. Forecast with the Saudi calendar
    if (p === '/api/ai/forecast') {
      if (!can(user, 'recommend_view')) return bad('Your role cannot see forecasts.', 403);
      const l = locParam(['branch', 'kitchen']), item = url.searchParams.get('item') || 'I-BEEF';
      const series = dailyUsage(d, l)[item]; if (!series) return bad('No usage for that item here');
      return ok({ location: l, item, history: series.map((q, i) => ({ date: addDays(d.period_from, i), qty: Math.round(q * 100) / 100 })), forecast: seasonalForecast(series, d.period_from, 14), today: calendar(d.today) });
    }
    // 11. Supplier benchmark and negotiation draft
    if (p === '/api/ai/suppliers') { require(user, 'recommend_view'); return ok({ ...benchmark(d), suppliers: d.suppliers }); }
    if (p === '/api/ai/negotiation' && M === 'POST') {
      require(user, 'recommend_view');
      const b = await body(req), r = await negotiationDraft(await aiEnv(), d, String(b.item_id || ''), b.lang === 'ar' ? 'ar' : 'en');
      if (!r) return bad('No price signal for that item');
      await db.batch([audit(db, S, user, 'ai_negotiation_drafted', 'item', b.item_id, { supplier: r.supplier_id, by: r.by })]);
      return ok(r);
    }
    // 12. Use before expiry
    if (p === '/api/ai/expiry') { const l = url.searchParams.get('loc'); if (l && !sees(user, l)) return bad('This location is outside your access.', 403); return ok({ flags: nearExpiry(d, l || undefined).filter((f) => sees(user, f.location_id)) }); }
    // 13. POS patterns (off until an HR policy is confirmed)
    if (p === '/api/ai/pos-patterns') return ok(posPatterns(d, user));
    // Profit studio: sales, cost, waste and quality analytics with a ranked plan and a what-if.
    if (p.startsWith('/api/ai/profit')) {
      if (!can(user, 'view_group') && user.role !== 'branch_manager') return bad('The profit studio needs a group or branch manager role.', 403);
      const mine = (l: string | null) => !l || sees(user, l);
      if (p === '/api/ai/profit') {
        const bs = d.locations.filter((l) => l.kind === 'branch' && sees(user, l.id)).map((l) => l.id);
        return ok({ branches: bs.map((b) => ({ ...branchPnl(d, b), quality: quality(d, b), price_tests: priceTests(d, b).slice(0, 3), mix: mixShift(d, b).slice(0, 3) })),
          attach: attachGaps(d).filter((a) => mine(a.location)), waste: wasteAnalytics(d), production: can(user, 'production_record') || can(user, 'view_group') ? productionPlan(d) : [],
          opportunities: opportunities(d).filter((o) => mine(o.location)), note: 'Estimates from the records with stated methods; on this demo, the data is fictional.' });
      }
      if (p === '/api/ai/profit/simulate' && M === 'POST') { const b = await body(req); const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 60); const allowed = new Set(opportunities(d).filter((o) => mine(o.location)).map((o) => o.id)); return ok(simulate(d, ids.filter((x: string) => allowed.has(x)))); }
      if (p === '/api/ai/profit/advisor') return ok(await advisor(await aiEnv(), d, lang, (o) => mine(o.location)));
    }
    return bad('Not found', 404);
  }

  return null;
}
