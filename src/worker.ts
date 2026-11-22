// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { briefMessage } from './ai/message.ts';
import { countPlan } from './ai/countplan.ts';
import { parseBooking } from './ai/events.ts';
import { nearExpiry } from './ai/expiry.ts';
import { investigate } from './ai/investigate.ts';
import { menuEngineering } from './ai/menu.ts';
import { estimateFromPhoto, PLATE_SAMPLES, portionSummary, standardGrams } from './ai/portion.ts';
import { posPatterns } from './ai/pos.ts';
import { KINDS, runStage, STAGES, visibleTo, type Stage } from './ai/autopilot.ts';
import { advisor, attachGaps, branchPnl, mixShift, opportunities, priceTests, productionPlan, quality, simulate, wasteAnalytics } from './ai/profit.ts';
import { readCard, RECIPE_SAMPLES } from './ai/recipecard.ts';
import { calendar, seasonalForecast } from './ai/seasonal.ts';
import { benchmark, negotiationDraft } from './ai/suppliers.ts';
import { parseVoice } from './ai/voice.ts';
import { dailyUsage } from './forecast.ts';
import { semanticMatch } from './matching.ts';
import { transcribe } from './llm.ts';
import { anomalies } from './anomalies.ts';
import { answer } from './assistant.ts';
import { can, Denied, permissions, require, sees, separate, visibleLocations } from './auth.ts';
import { breakEven, canonical, costRun, drivers, ENGINE_VERSION, groupRun, unitCosts, versionOn } from './cost.ts';
import { addDays } from './dates.ts';
import { recommendations } from './forecast.ts';
import { blocking, buildInvoice, manualExtraction, normaliseExtraction, postingFor, sampleExtraction, SAMPLES, validate, VISION_PROMPT } from './invoice.ts';
import { positions, reversible } from './ledger.ts';
import { firstJson, groqKeys, vision, type VisionEnv } from './llm.ts';
import { duplicateProposals } from './matching.ts';
import { sampleSvg } from './samples.ts';
import { DEFAULT_POLICY, USERS } from './seed.ts';
import { aiBudget, audit, load, newSandbox, now, purge, putAlert, putInvoice, putItem, putMerge, putMovement, putOutbox, putPrice, putSupplierItem, putTransfer, sandbox, uid } from './store.ts';
import { act, confirmationStats, overdue, type TransferAction } from './transfers.ts';
import type { Data, Invoice, Movement, Policy, Transfer, User } from './types.ts';
import { drainOutbox, reportError } from './integrations.ts';
import { appEnv, authRoutes, dataSource, hookRoutes, platformRoutes, tenantId, withOverrides, type PlatformEnv } from './platform.ts';
import { accessClaims, authMode, authProblems, sessionUser, userFromClaims } from './sso.ts';
import { readMaster, tenantSandbox } from './store.ts';
import { tenantBase } from './tenant.ts';
import { halalas, micros } from './money.ts';

interface Env extends VisionEnv, PlatformEnv { DB: D1Database; ASSETS: Fetcher; AI_DAILY_CAP?: string; DEMO_RETENTION_HOURS?: string; TODAY?: string }
const VERSION = '1.0';
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const cookie = (req: Request, k: string) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${k}=`))?.slice(k.length + 1) || null;
const setCookie = (k: string, v: string) => `${k}=${v}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=172800`;
// Security headers on every response. The page loads fonts from Google Fonts only; no inline scripts.
function secure(r: Response) {
  const h = new Headers(r.headers);
  h.set('x-content-type-options', 'nosniff'); h.set('referrer-policy', 'strict-origin-when-cross-origin'); h.set('x-frame-options', 'DENY');
  // Voice logging and mobile document capture are first-party features; embedded/cross-origin content gets neither.
  h.set('permissions-policy', 'camera=(self), microphone=(self), geolocation=()');
  if (!h.has('content-security-policy')) h.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
const withCookies = (r: Response, cookies: string[]) => { for (const c of cookies) r.headers.append('set-cookie', c); return r; };
const r2 = (n: number) => Math.round(n * 100) / 100;
const todayKsa = (env: Env) => env.TODAY || new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
async function sha256(b: ArrayBuffer) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join(''); }
export function uploadMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => bytes[i] === x)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  if (bytes.length >= 5 && new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-') return 'application/pdf';
  return null;
}
async function scanUpload(env: Env, bytes: ArrayBuffer, hash: string) {
  if (!env.MALWARE_SCAN_URL) return appEnv(env) === 'demo' ? null : 'Document scanning is not configured; uploads are disabled outside the demo.';
  const res = await (env.FETCH || fetch)(env.MALWARE_SCAN_URL, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-content-sha256': hash, ...(env.MALWARE_SCAN_SECRET ? { authorization: `Bearer ${env.MALWARE_SCAN_SECRET}` } : {}) }, body: bytes }).catch(() => null);
  if (!res?.ok) return 'The document scanner is unavailable. Nothing was stored.';
  const verdict: any = await res.json().catch(() => null);
  return verdict?.clean === true ? null : 'The document failed the security scan and was not stored.';
}
const d0 = (who: unknown) => (typeof who === 'string' && /^U-[A-Z0-9]+$/.test(who) ? who : 'U-CC');
async function body(req: Request) { try { return (await req.json()) as any; } catch { return {}; } }

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(req.url), rid = req.headers.get('cf-ray') || crypto.randomUUID();
    const waitUntil = (p: Promise<unknown>) => (ctx ? ctx.waitUntil(p.catch(() => null)) : void p.catch(() => null));
    if (!url.pathname.startsWith('/api/')) return secure(await env.ASSETS.fetch(req));
    const length = Number(req.headers.get('content-length') || 0);
    if (length > 6_500_000) return secure(json({ error: 'Request body is too large.' }, 413));
    try { const r = secure(await api(req, env, url, waitUntil)); r.headers.set('x-request-id', rid); return r; }
    catch (e: any) {
      if (e instanceof Denied) return json({ error: e.message }, 403);
      // Structured log line (no request body, no user data) and, when configured, an error report.
      console.error(JSON.stringify({ at: 'error', request_id: rid, route: `${req.method} ${url.pathname}`, error: String(e?.message || e).slice(0, 300) }));
      waitUntil(reportError(env, e, { route: `${req.method} ${url.pathname}`, request_id: rid }));
      return json({ error: 'Something went wrong. Nothing was changed.', request_id: rid }, 500);
    }
  },
  async scheduled(event: ScheduledController, env: Env) {
    if (event.cron === '17 3 * * *') await purge(env.DB, Number(env.DEMO_RETENTION_HOURS || 48), [tenantId(env)]);
    await drainOutbox(env.DB, env);
    await env.DB.prepare('DELETE FROM request_buckets WHERE bucket < ?').bind(new Date(Date.now() - 3_600_000).toISOString().slice(0, 16)).run();
  },
};

async function api(req: Request, env: Env, url: URL, waitUntil: (p: Promise<unknown>) => void = () => {}): Promise<Response> {
  const p = url.pathname, M = req.method;
  const origin = req.headers.get('origin');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(M) && origin && origin !== url.origin) return json({ error: 'Cross-origin state changes are not allowed.' }, 403);
  if (p === '/api/health') return json({ ok: true, version: VERSION, engine: ENGINE_VERSION, env: appEnv(env), release: env.RELEASE || null });
  if (p === '/api/ready') {
    // Readiness for load balancers and uptime checks: the database answers and the configuration is coherent. No details leak.
    const db = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>().catch(() => null);
    const schema = db ? await env.DB.prepare('SELECT total_halalas FROM invoices LIMIT 0').run().then(() => true).catch(() => false) : false;
    const problems = [...authProblems(env), ...(appEnv(env) !== 'demo' && authMode(env) === 'demo' ? ['demo sign-in outside demo mode'] : [])];
    return json({ ok: !!db && schema && !problems.length, db: !!db, schema, config: problems.length ? 'incomplete' : 'ok' }, db && schema && !problems.length ? 200 : 503);
  }
  const authR = await authRoutes(req, env, url); if (authR) return authR;
  const hookR = await hookRoutes(req, env, url, (sb, from) => load(env.DB, sb, from)); if (hookR) return hookR;
  // Outside the demo, demo sign-in is refused: a pilot must use the client's identity provider.
  if (appEnv(env) !== 'demo' && authMode(env) === 'demo') return json({ error: 'Sign-in is not configured for this environment (AUTH_MODE).' }, 503);
  const tenant = dataSource(env) === 'tenant';
  if (p === '/api/sandbox/new' && M === 'POST' && (tenant || authMode(env) !== 'demo')) return json({ error: 'There are no demo copies in this environment.' }, 403);
  if (p === '/api/sandbox/new' && M === 'POST') {
    // Free-tier protection: at most 60 new sandboxes a minute across all visitors.
    const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM sandboxes WHERE created_utc > ?').bind(new Date(Date.now() - 60_000).toISOString()).first<{ n: number }>();
    if ((recent?.n ?? 0) > 60) return json({ error: 'Too many new demo copies right now. Try again in a minute.' }, 429);
    const sb = await newSandbox(env.DB, todayKsa(env));
    const who = (await body(req)).user || 'U-CC';
    return withCookies(json({ ok: true, sandbox: sb.id }), [setCookie('kulfa_sb', sb.id), setCookie('kulfa_user', d0(who))]);
  }
  const headers: Record<string, string> = {};
  let sb: { id: string; today: string } | null, from: Data | undefined;
  if (tenant) { sb = await tenantSandbox(env.DB, tenantId(env), todayKsa(env)); from = tenantBase(await readMaster(env.DB, sb.id), sb.today); }
  else { sb = await sandbox(env.DB, cookie(req, 'kulfa_sb')); if (!sb) { sb = await newSandbox(env.DB, todayKsa(env)); headers['set-cookie'] = setCookie('kulfa_sb', sb.id); } }
  const d = await load(env.DB, sb, from);
  // Company data has no personas. With demo sign-in (local setup only; refused outside APP_ENV=demo) the group-wide
  // roles are available so an administrator can import the master data; with company sign-in, people come from the IdP.
  if (tenant && authMode(env) === 'demo' && !d.users.length) d.users.push(...USERS.filter((u) => u.locations.includes('*')));
  let user: User;
  if (authMode(env) === 'demo') user = d.users.find((u) => u.id === cookie(req, 'kulfa_user')) || d.users.find((u) => u.id === 'U-CC')!;
  else {
    const u = authMode(env) === 'oidc' ? await sessionUser(env, cookie(req, 'kulfa_session')) : await accessClaims(env, req).then((c) => (c ? userFromClaims(env, c) : null));
    if (!u) return json({ error: 'Sign in to continue.', login: authMode(env) === 'oidc' ? `/api/auth/login?return=${encodeURIComponent('/')}` : null }, 401);
    if (!d.users.some((x) => x.id === u.id)) d.users.push(u);
    user = u;
  }
  // Provider order chosen on the Platform screen applies to every AI call in this request.
  env = withOverrides(env, d.policy.providers);
  const db = env.DB, S = sb.id, at = now();
  const ok = (b: unknown) => json(b, 200, headers);
  const bad = (msg: string, status = 400) => json({ error: msg }, status, headers);
  const loc = (id: string | null) => d.locations.find((l) => l.id === id);
  const name = (id: string) => loc(id)?.name_en || id;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(M) && !p.startsWith('/api/auth/') && !p.startsWith('/api/hooks/')) {
    const minute = new Date().toISOString().slice(0, 16), bump = async (scope: string) => (await db.prepare('INSERT INTO request_buckets (scope, bucket, calls) VALUES (?,?,1) ON CONFLICT(scope,bucket) DO UPDATE SET calls = calls + 1 RETURNING calls').bind(scope, minute).first<{ calls: number }>())?.calls ?? 1;
    const [userCalls, tenantCalls] = await Promise.all([bump(`${S}:user:${user.id}`), bump(`${S}:tenant`)]);
    if (userCalls > Number(env.RATE_LIMIT_USER_PER_MIN || 120) || tenantCalls > Number(env.RATE_LIMIT_TENANT_PER_MIN || 1000)) return json({ error: 'Too many changes right now. Try again in a minute.' }, 429, { 'retry-after': '60', ...headers });
  }

  // --- Session (demo sign-in: choose a persona) --------------------------------------------------------------------------
  if (p === '/api/session' && M === 'POST' && authMode(env) !== 'demo') return bad('Roles come from your company sign-in here.', 403);
  if (p === '/api/session' && M === 'POST') {
    const want = (await body(req)).user, u = d.users.find((x) => x.id === want);
    if (!u) return bad('Unknown user');
    await db.batch([audit(db, S, u, 'sign_in', 'user', u.id)]);
    return withCookies(json({ ok: true }), [...(headers['set-cookie'] ? [headers['set-cookie']] : []), setCookie('kulfa_user', u.id)]);
  }
  if (p === '/api/session') {
    const all = d.locations.map((l) => l.id);
    return ok({ version: VERSION, sandbox: S, today: d.today, period: [d.period_from, d.period_to], user, permissions: permissions(user.role), users: authMode(env) === 'demo' ? d.users : [user],
      locations: d.locations.filter((l) => visibleLocations(user, all).includes(l.id)), all_locations: d.locations, ai: groqKeys(env).length > 0 || !!env.AI,
      platform: { app_env: appEnv(env), auth_mode: authMode(env), data_source: dataSource(env), logout: authMode(env) === 'oidc' ? '/api/auth/logout' : null } });
  }

  // --- Dashboards -----------------------------------------------------------------------------------------------------
  if (p === '/api/overview') {
    require(user, 'view_group');
    const g = groupRun(d);
    const branches = g.runs.filter((r) => r.kind === 'branch').map((r) => ({ location: r.location_id, name: name(r.location_id), net_sales: r.net_sales, ...r.totals, confidence: r.confidence, gaps: r.gaps.length, top: drivers(d, r, 3) }));
    const ck = g.runs.find((r) => r.kind === 'kitchen') || null;
    const coverage = recipeCoverage(d);
    return ok({ period: [d.period_from, d.period_to], valuation: (ck || g.runs[0])?.method.label ?? '', group: { net_sales: g.net_sales, actual_pct: g.actual_pct, theo_pct: g.theo_pct, variance_value: g.variance_value, note: g.note }, branches,
      kitchen: ck ? { location: ck.location_id, variance_value: ck.totals.variance_value, top: drivers(d, ck, 3) } : null,
      kpis: { confirmation: confirmationStats(d, d.period_from, d.period_to), overdue_transfers: overdue(d, `${d.today}T12:00:00`, d.policy.transfer_sla_hours).length,
        invoices_in_review: d.invoices.filter((i) => i.status === 'review').length, active_items: d.items.filter((i) => i.status === 'active' && i.kind === 'raw').length,
        duplicate_proposals: duplicateProposals(d).length, recipe_coverage_pct: coverage.pct, open_alerts: d.alerts.filter((a) => a.status === 'open').length },
      alerts: d.alerts.slice(0, 8) });
  }
  if (p === '/api/brief') {
    const l = url.searchParams.get('loc') || visibleLocations(user, d.locations.filter((x) => x.kind === 'branch').map((x) => x.id))[0];
    if (!l || !sees(user, l)) return bad('Choose one of your locations', 403);
    const r = costRun(d, l), y = d.period_to;
    const uc = unitCosts(d, d.period_from, d.period_to, d.policy.valuation);
    const ySales = d.sales.filter((s) => s.location_id === l && s.sale_date === y);
    let yTheo = 0;
    for (const s of ySales) { const rc = d.recipes.find((x) => x.menu_item_id === s.menu_item_id && x.kind !== 'prep'), v = rc ? versionOn(rc, y) : null; if (v) for (const ln of v.lines) { const it = d.items.find((i) => i.id === canonical(d, ln.item_id)); if (it?.food !== false) yTheo += ln.qty_base * s.qty * (uc[canonical(d, ln.item_id)] || 0); } }
    const yNet = ySales.filter((s) => s.flag === 'normal' || s.flag === 'refund').reduce((a, s) => a + s.net, 0);
    const toReceive = d.transfers.filter((t) => t.to_loc === l && ['dispatched', 'partially_received'].includes(t.status));
    const actions: { en: string; ar: string; view: string }[] = [];
    if (toReceive.length && can(user, 'transfer_receive')) actions.push({ en: `Confirm receipt of ${toReceive.map((t) => t.code).join(', ')}`, ar: `أكّد استلام ${toReceive.map((t) => t.code).join('، ')}`, view: 'transfers' });
    const inv = d.invoices.filter((i) => i.status === 'review' && (i.location_id === l));
    if (inv.length) actions.push({ en: `${inv.length} invoice(s) for this site waiting for review`, ar: `${inv.length} فاتورة لهذا الموقع بانتظار المراجعة`, view: 'invoices' });
    return ok({ location: l, name: name(l), yesterday: { date: y, net_sales: r2(yNet), theo_cost: r2(yTheo), theo_pct: yNet ? r2(yTheo / yNet * 100) : null, covers: ySales.filter((s) => s.flag === 'normal').reduce((a, s) => a + s.qty, 0) },
      period: { from: r.period_from, to: r.period_to, ...r.totals, net_sales: r.net_sales, confidence: r.confidence, complete: r.complete }, drivers: drivers(d, r, 3), gaps: r.gaps,
      to_receive: toReceive.map((t) => ({ id: t.id, code: t.code, from: t.from_loc, status: t.status, lines: t.lines.length })), actions,
      alerts: d.alerts.filter((a) => a.kind === 'price_change').slice(0, 3), note: 'Actual food cost needs a count: it is shown for the period between the last two approved counts. Yesterday shows expected (theoretical) cost from sales.', note_ar: 'تكلفة الطعام الفعلية تحتاج جردًا: تُعرض للفترة بين آخر جردين معتمدين. ويعرض «أمس» التكلفة المتوقعة (النظرية) من المبيعات.' });
  }
  if (p === '/api/cost') {
    const l = url.searchParams.get('loc') || 'B1';
    if (!loc(l)) return bad('Unknown location');
    if (!sees(user, l)) return bad('This location is outside your access.', 403);
    const r = costRun(d, l);
    return ok({ run: r, drivers: drivers(d, r, 8), break_even: r.kind === 'branch' ? breakEven(d, r) : null, name: name(l) });
  }
  if (p === '/api/cost/lineage') {
    const l = url.searchParams.get('loc')!, item = url.searchParams.get('item')!;
    if (!sees(user, l)) return bad('This location is outside your access.', 403);
    const r = costRun(d, l), line = r.lines.find((x) => x.item_id === item);
    if (!line) return bad('No such line');
    const mv = d.movements.filter((m) => canonical(d, m.item_id) === item && (m.to_loc === l || m.from_loc === l) && m.event_at >= `${r.period_from}T00:00:00` && m.event_at <= `${r.period_to}T23:59:59` && m.type !== 'count_adjustment');
    const recipes = d.recipes.filter((rc) => rc.versions.some((v) => v.lines.some((x) => canonical(d, x.item_id) === item))).map((rc) => ({ id: rc.id, name: rc.name_en, qty: versionOn(rc, r.period_to)?.lines.find((x) => canonical(d, x.item_id) === item)?.qty_base }));
    return ok({ line, counts: { opening: r.lineage.opening_count, closing: r.lineage.closing_count }, movements: mv.slice(0, 200), recipes, method: r.method });
  }
  if (p === '/api/anomalies') return ok({ anomalies: anomalies(d, user) });
  if (p === '/api/inventory') {
    const l = url.searchParams.get('loc') || visibleLocations(user, d.locations.map((x) => x.id))[0];
    if (!sees(user, l)) return bad('This location is outside your access.', 403);
    const uc = unitCosts(d, d.period_from, d.period_to, d.policy.valuation);
    const rows = positions(d).filter((x) => x.location === l && (x.on_hand || x.in_transit || x.reserved)).map((x) => { const it = d.items.find((i) => i.id === x.item_id); return { ...x, name_en: it?.name_en, name_ar: it?.name_ar, unit: it?.base_unit, status: it?.status, value: r2(x.on_hand * (uc[canonical(d, x.item_id)] || 0)) }; });
    return ok({ location: l, name: name(l), rows: rows.sort((a, b) => (a.name_en || '').localeCompare(b.name_en || '')), note: loc(l)?.kind === 'branch' ? 'Branch positions are as of the last approved count plus movements since; sales are not booked item by item, so between counts the on-hand figure overstates what is on the shelf.' : null });
  }

  // --- Invoices ---------------------------------------------------------------------------------------------------------
  if (p === '/api/invoices' && M === 'GET') {
    const list = d.invoices.filter((i) => sees(user, i.location_id) || can(user, 'invoice_approve')).filter((i) => i.adapter !== 'history' || url.searchParams.get('all'))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100);
    return ok({ invoices: list.map((i) => ({ ...i, checks: i.status === 'review' ? validate(d, i) : [] })), samples: SAMPLES, history: d.invoices.filter((i) => i.adapter === 'history').length });
  }
  if (p === '/api/invoices/upload' && M === 'POST') {
    const b = await body(req);
    const location = b.location || (b.sample && SAMPLES[b.sample]?.location) || user.locations[0];
    require(user, 'invoice_upload', location === '*' ? null : location);
    if (!loc(location)) return bad('Choose a location for this invoice');
    let ex: import('./invoice.ts').Extraction | null = null, hash: string | null = null, docId = uid('DOC'), stmts: D1PreparedStatement[] = [];
    if (b.sample) {
      if (!SAMPLES[b.sample]) return bad('Unknown sample');
      ex = sampleExtraction(d, b.sample); hash = `sample:${b.sample}`;
      stmts.push(db.prepare('INSERT INTO documents (sb, id, hash, name, mime, size, data, sample, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, docId, hash, `${b.sample}.png`, 'image/png', 0, null, b.sample, user.id, at));
    } else {
      const mime = String(b.mime || ''), data = String(b.data || '');
      if (!['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(mime)) return bad('Upload a photo (PNG, JPEG or WebP) or a PDF.');
      if (data.length > 5_600_000) return bad('The file is larger than 4 MB.');
      let bytes: Uint8Array; try { bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); } catch { return bad('The uploaded file is not valid base64.'); }
      if (!bytes.length || bytes.length > 4_194_304) return bad('The file is empty or larger than 4 MB.');
      const detected = uploadMime(bytes); if (!detected || detected !== mime) return bad('The file contents do not match its declared type.');
      const raw = Uint8Array.from(bytes).buffer;
      hash = await sha256(raw);
      const scanProblem = await scanUpload(env, raw, hash); if (scanProblem) return bad(scanProblem, scanProblem.includes('failed') ? 422 : 503);
      // Documents go to R2 when a bucket is bound (production), otherwise into D1 (demo / small pilot).
      if (env.DOCS) await env.DOCS.put(`${S}/${docId}`, bytes, { httpMetadata: { contentType: mime }, customMetadata: { sha256: hash!, by: user.id } });
      stmts.push(db.prepare('INSERT INTO documents (sb, id, hash, name, mime, size, data, sample, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, docId, hash, String(b.name || 'upload').slice(0, 100), mime, bytes.length, env.DOCS ? `r2:${S}/${docId}` : data, null, user.id, at));
      if (mime !== 'application/pdf' && (await aiBudget(db, Number(env.AI_DAILY_CAP || 150)))) {
        const out = await vision(env, VISION_PROMPT, mime, data).catch(() => null);
        const j = out ? firstJson(out.text) : null;
        if (j) ex = normaliseExtraction(j, out!.model);
      }
      ex ||= manualExtraction();
      if (mime === 'application/pdf') ex.note = 'PDF reading needs a document-AI service (paid tier). In the free demo, enter the fields by hand or upload a photo.';
    }
    const inv = buildInvoice(d, ex!, { id: uid('INV'), location, by: user.id, at, document_id: docId, doc_hash: hash });
    (inv as any).extraction = ex;
    // Idea 5: lines the word rules could not map confidently get an embedding suggestion (still to be confirmed).
    const weak = inv.lines.filter((l) => l.source_desc && (!l.item_id || (l.match_score ?? 1) < 0.6));
    if (weak.length && (await aiBudget(db, Number(env.AI_DAILY_CAP || 150)))) for (const l of weak.slice(0, 6)) {
      const sm = await semanticMatch(env, d, l.source_desc!).catch(() => null);
      if (sm && sm.best.score >= 0.75 && sm.margin >= 0.03 && sm.best.score > (l.match_score ?? 0)) { l.item_id = sm.best.item_id; l.match_score = sm.best.score; l.factor ||= null; l.flags = [...new Set([...l.flags, 'suggested_mapping', 'semantic'])]; }
    }
    d.invoices.push(inv);
    const checks = validate(d, inv);
    inv.flags = checks.map((c) => c.code);
    await db.batch([...stmts, ...putInvoice(db, S, inv), audit(db, S, user, 'invoice_uploaded', 'invoice', inv.id, { adapter: inv.adapter, confidence: inv.confidence, checks: inv.flags })]);
    return ok({ invoice: inv, checks, note: ex!.note || null });
  }
  const invM = p.match(/^\/api\/invoices\/(INV-[A-Z0-9]+)(?:\/(edit|approve|reject))?$/);
  if (invM) {
    const inv = d.invoices.find((i) => i.id === invM[1]);
    if (!inv) return bad('No such invoice', 404);
    if (!sees(user, inv.location_id) && !can(user, 'invoice_approve')) return bad('This invoice is outside your access.', 403);
    if (!invM[2]) {
      const doc = inv.document_id ? await db.prepare('SELECT id, name, mime, size, sample, uploaded_by, uploaded_at, hash FROM documents WHERE sb = ? AND id = ?').bind(S, inv.document_id).first() : null;
      const items = d.items.filter((i) => i.status === 'active' && i.kind === 'raw').map((i) => ({ id: i.id, name_en: i.name_en, name_ar: i.name_ar, unit: i.base_unit }));
      const actions = (await db.prepare('SELECT * FROM review_actions WHERE sb = ? AND invoice_id = ? ORDER BY at').bind(S, inv.id).all()).results;
      return ok({ invoice: inv, checks: inv.status === 'review' ? validate(d, inv) : [], document: doc, items, suppliers: d.suppliers, actions, extraction: (inv as any).extraction || null });
    }
    if (inv.status !== 'review') return bad(`This invoice is ${inv.status}; it can't be changed.`, 409);
    const b = await body(req);
    if (b.version != null && Number(b.version) !== Number(inv.version || 0)) return bad('This invoice changed in another session. Reload it before continuing.', 409);
    if (invM[2] === 'edit') {
      require(user, 'invoice_review');
      const before = structuredClone(inv), acts: D1PreparedStatement[] = [];
      const log = (field: string, a: unknown, z: unknown) => acts.push(db.prepare('INSERT INTO review_actions (sb, id, invoice_id, actor, action, field, before, after, at) VALUES (?,?,?,?,?,?,?,?,?)').bind(S, uid('RA'), inv.id, user.id, 'edit', field, JSON.stringify(a ?? null), JSON.stringify(z ?? null), at));
      if (b.field) {
        const allowed = ['supplier_id', 'invoice_no', 'invoice_date', 'subtotal', 'vat', 'total', 'location_id'];
        if (!allowed.includes(b.field)) return bad('That field cannot be edited');
        let v = b.value === '' ? null : b.value;
        if (['subtotal', 'vat', 'total'].includes(b.field) && v != null) { v = Number(v); if (!isFinite(v)) return bad('Enter a number'); }
        if (b.field === 'invoice_date' && v != null && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad('Use the format YYYY-MM-DD');
        if (b.field === 'supplier_id' && v != null && !d.suppliers.some((s) => s.id === v)) return bad('Unknown supplier');
        if (b.field === 'location_id' && (!loc(v) || !sees(user, v))) return bad('Choose one of your locations');
        log(b.field, (inv as any)[b.field], v); (inv as any)[b.field] = v;
      }
      if (b.line_no) {
        const l = inv.lines.find((x) => x.line_no === Number(b.line_no));
        if (!l) return bad('No such line');
        if (b.exclude !== undefined) { log(`line${l.line_no}.excluded`, l.flags.includes('excluded'), !!b.exclude); l.flags = b.exclude ? [...new Set([...l.flags, 'excluded'])] : l.flags.filter((f) => f !== 'excluded'); }
        if (b.set) for (const k of ['qty', 'unit_price', 'line_total', 'unit', 'source_desc'] as const) if (k in b.set) {
          let v = b.set[k] === '' ? null : b.set[k];
          if (['qty', 'unit_price', 'line_total'].includes(k) && v != null) { v = Number(v); if (!isFinite(v) || v < 0) return bad('Enter a positive number'); }
          log(`line${l.line_no}.${k}`, (l as any)[k], v); (l as any)[k] = v;
        }
        if (b.map) {
          const it = d.items.find((i) => i.id === b.map.item_id && i.status === 'active');
          const factor = Number(b.map.factor);
          if (!it) return bad('Choose an active item');
          if (!(factor > 0)) return bad('Enter how many base units are in one invoice unit');
          log(`line${l.line_no}.map`, { item: l.item_id, factor: l.factor }, { item: it.id, factor });
          l.item_id = it.id; l.factor = factor; l.flags = l.flags.filter((f) => f !== 'suggested_mapping'); l.match_score = 1;
          // Remember this supplier's description, so the next invoice maps itself (a reviewed, attributed mapping).
          if (b.map.remember && inv.supplier_id && l.source_desc && can(user, 'mapping_edit')) {
            const si = { id: uid('SI'), supplier_id: inv.supplier_id, item_id: it.id, source_desc: l.source_desc, unit: l.unit || it.base_unit, factor, mapped_by: user.id, mapped_at: at };
            acts.push(putSupplierItem(db, S, si), audit(db, S, user, 'supplier_mapping_added', 'supplier_item', si.id, si));
          }
        }
      }
      const checks = validate(d, inv); inv.flags = checks.map((c) => c.code);
      await db.batch([...putInvoice(db, S, inv), ...acts, audit(db, S, user, 'invoice_edited', 'invoice', inv.id, { before: { flags: before.flags }, after: { flags: inv.flags } })]);
      return ok({ invoice: inv, checks });
    }
    if (invM[2] === 'reject') {
      require(user, 'invoice_approve');
      inv.status = 'rejected'; inv.approved_by = user.id; inv.approved_at = at;
      await db.batch([...putInvoice(db, S, inv), audit(db, S, user, 'invoice_rejected', 'invoice', inv.id, { reason: String(b.reason || '').slice(0, 300) })]);
      return ok({ invoice: inv });
    }
    // approve
    require(user, 'invoice_approve');
    const sod = separate(user.id, inv.created_by); if (sod) return bad(sod, 403);
    const checks = validate(d, inv), block = blocking(checks);
    if (block.length) return json({ error: 'Resolve the blocking checks first.', checks }, 409, headers);
    const post = postingFor(d, inv, user.id, at);
    const known = new Set(d.movements.map((m) => m.idem_key));
    if (post.movements.some((m) => known.has(m.idem_key))) return bad('This invoice was already posted.', 409);
    inv.status = 'approved'; inv.approved_by = user.id; inv.approved_at = at;
    const approvedEvent = { invoice_id: inv.id, supplier_id: inv.supplier_id, location_id: inv.location_id, total: inv.total, approved_by: user.id, summary: `Invoice ${inv.invoice_no || inv.id} approved`, summary_ar: `اعتُمدت الفاتورة ${inv.invoice_no || inv.id}` };
    await db.batch([...putInvoice(db, S, inv), ...post.movements.map((m) => putMovement(db, S, m)), ...post.prices.map((x) => putPrice(db, S, x)),
      ...post.alerts.map((a) => putAlert(db, S, { kind: a.kind, item_id: a.item_id, location_id: inv.location_id, severity: a.severity, detail: a.detail })),
      putOutbox(db, S, 'invoice.approved', approvedEvent), ...post.alerts.map((a) => putOutbox(db, S, 'alert.created', { kind: a.kind, item_id: a.item_id, location_id: inv.location_id, severity: a.severity, detail: a.detail, summary: `Price alert: ${a.item_id}`, summary_ar: `تنبيه سعر: ${a.item_id}` })),
      audit(db, S, user, 'invoice_approved', 'invoice', inv.id, { movements: post.movements.map((m) => m.id), total: inv.total, alerts: post.alerts.length })]);
    waitUntil(drainOutbox(db, env));
    return ok({ invoice: inv, posted: post.movements.length, alerts: post.alerts });
  }
  const docM = p.match(/^\/api\/documents\/(DOC-[A-Z0-9]+)$/);
  if (docM) {
    const doc = await db.prepare('SELECT * FROM documents WHERE sb = ? AND id = ?').bind(S, docM[1]).first<any>();
    if (!doc) return bad('No such document', 404);
    const inv = d.invoices.find((i) => i.document_id === doc.id);
    if (inv && !sees(user, inv.location_id) && !can(user, 'invoice_approve')) return bad('This document is outside your access.', 403);
    if (doc.sample) { const svg = sampleSvg(d, doc.sample); return svg ? new Response(svg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'cache-control': 'no-store' } }) : bad('No such sample', 404); }
    if (String(doc.data || '').startsWith('r2:')) {
      const obj = env.DOCS ? await env.DOCS.get(doc.data.slice(3)) : null;
      if (!obj) return bad('The stored file is not available.', 404);
      return new Response(obj.body, { headers: { 'content-type': doc.mime, 'cache-control': 'private, max-age=3600', 'content-disposition': 'inline', 'x-content-type-options': 'nosniff' } });
    }
    // Structured documents (e-invoice XML, JSON) download as text; only images and PDFs display inline.
    if (!/^image\/(png|jpeg|webp)$|^application\/pdf$/.test(doc.mime)) return new Response(Uint8Array.from(atob(doc.data), (c) => c.charCodeAt(0)), { headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `attachment; filename="${String(doc.name).replace(/[^\w.-]/g, '_')}"`, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
    return new Response(Uint8Array.from(atob(doc.data), (c) => c.charCodeAt(0)), { headers: { 'content-type': doc.mime, 'cache-control': 'private, max-age=3600', 'content-disposition': 'inline', 'x-content-type-options': 'nosniff' } });
  }

  const sampM = p.match(/^\/api\/samples\/(\w+)\.svg$/);
  if (sampM) { const svg = sampleSvg(d, sampM[1]); return svg ? new Response(svg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } }) : bad('No such sample', 404); }

  // --- Master data ----------------------------------------------------------------------------------------------------
  if (p === '/api/master') {
    const uses = new Map<string, number>(); for (const m of d.movements) uses.set(m.item_id, (uses.get(m.item_id) || 0) + 1);
    return ok({ items: d.items.map((i) => ({ ...i, movements: uses.get(i.id) || 0, suppliers: d.supplierItems.filter((s) => s.item_id === i.id).length })), supplier_items: d.supplierItems, suppliers: d.suppliers,
      proposals: duplicateProposals(d), decided: d.merges, can_decide: can(user, 'merge_decide') });
  }
  const mergeM = p.match(/^\/api\/merges\/(MP-[A-Z0-9-]+)\/(approve|reject|reverse)$/);
  if (mergeM && M === 'POST') {
    require(user, 'merge_decide');
    const [, id, action] = mergeM;
    const open = duplicateProposals(d).find((m) => m.id === id), done = d.merges.find((m) => m.id === id);
    const prop = action === 'reverse' ? done : open;
    if (!prop) return bad('No such open proposal', 404);
    if (action === 'reverse' && prop.status !== 'approved') return bad('Only an approved merge can be reversed', 409);
    const drop = d.items.find((i) => i.id === prop.drop_id)!;
    const next = { ...prop, status: action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'reversed', decided_by: user.id, decided_at: at } as typeof prop;
    const stmts = [putMerge(db, S, next)];
    // A merge never deletes or rewrites history: the old code is marked merged and reports under the kept item.
    if (action === 'approve') stmts.push(putItem(db, S, { ...drop, status: 'merged', merged_into: prop.keep_id }));
    if (action === 'reverse') stmts.push(putItem(db, S, { ...drop, status: 'active', merged_into: null }));
    stmts.push(audit(db, S, user, `merge_${action}`, 'merge', id, { keep: prop.keep_id, drop: prop.drop_id }));
    await db.batch(stmts);
    return ok({ ok: true, merge: next });
  }

  // --- Transfers --------------------------------------------------------------------------------------------------------
  if (p === '/api/transfers' && M === 'GET') {
    const list = d.transfers.filter((t) => sees(user, t.from_loc) || sees(user, t.to_loc));
    const open = list.filter((t) => !['received', 'closed_short', 'rejected', 'cancelled'].includes(t.status));
    const recent = list.filter((t) => !open.includes(t)).sort((a, b) => (b.dispatched_at || b.created_at).localeCompare(a.dispatched_at || a.created_at)).slice(0, 25);
    const items = d.items.filter((i) => i.status === 'active').map((i) => ({ id: i.id, name_en: i.name_en, name_ar: i.name_ar, unit: i.base_unit, kind: i.kind }));
    const pos = positions(d);
    const decorate = (t: Transfer) => ({ ...t, from_name: name(t.from_loc), to_name: name(t.to_loc), overdue: !!overdue({ transfers: [t] }, `${d.today}T12:00:00`, d.policy.transfer_sla_hours).length,
      lines: t.lines.map((l) => ({ ...l, name_en: d.items.find((i) => i.id === l.item_id)?.name_en, name_ar: d.items.find((i) => i.id === l.item_id)?.name_ar, unit: d.items.find((i) => i.id === l.item_id)?.base_unit, available: pos.find((x) => x.location === t.from_loc && x.item_id === l.item_id)?.available ?? 0 })) });
    return ok({ open: open.map(decorate), recent: recent.map(decorate), items, sla_hours: d.policy.transfer_sla_hours });
  }
  if (p === '/api/transfers' && M === 'POST') {
    const b = await body(req);
    require(user, 'transfer_request', b.to_loc);
    if (!loc(b.from_loc) || !loc(b.to_loc) || b.from_loc === b.to_loc) return bad('Choose two different locations');
    const lines = (Array.isArray(b.lines) ? b.lines : []).filter((l: any) => d.items.some((i) => i.id === l.item_id && i.status === 'active') && Number(l.qty) > 0).slice(0, 40);
    if (!lines.length) return bad('Add at least one item with a quantity');
    const t: Transfer = { id: uid('TR'), code: `K${Math.floor(5000 + Math.random() * 4999)}`, from_loc: b.from_loc, to_loc: b.to_loc, status: 'submitted', requested_by: user.id, created_at: at, sla_due: `${addDays(d.today, 1)}T12:00:00`, urgent: !!b.urgent,
      lines: lines.map((l: any) => ({ item_id: l.item_id, qty_requested: r2(Number(l.qty)), qty_allocated: 0, qty_dispatched: 0, qty_received: 0, qty_damaged: 0 })) };
    await db.batch([...putTransfer(db, S, t), audit(db, S, user, 'transfer_requested', 'transfer', t.id, { from: t.from_loc, to: t.to_loc, lines: t.lines.length })]);
    return ok({ transfer: t });
  }
  const trM = p.match(/^\/api\/transfers\/(TR-[A-Z0-9]+)\/(approve|reject|allocate|dispatch|receive|close|cancel)$/);
  if (trM && M === 'POST') {
    const t = d.transfers.find((x) => x.id === trM[1]);
    if (!t) return bad('No such transfer', 404);
    const b = await body(req);
    if (b.version != null && Number(b.version) !== Number(t.version || 0)) return bad('This transfer changed in another session. Reload it before continuing.', 409);
    const r = act(d, t, trM[2] as TransferAction, user, at, { allocations: b.allocations, lines: b.lines, request_id: typeof b.request_id === 'string' ? b.request_id.slice(0, 40) : undefined });
    if (!r.ok) return bad(r.error, 409);
    if (r.replay) return ok({ transfer: r.transfer, movements: 0, replay: true });
    const receivedEvent = { transfer_id: t.id, code: t.code, to: t.to_loc, status: r.transfer.status, by: user.id, summary: `Delivery ${t.code} received`, summary_ar: `استُلم التحويل ${t.code}` };
    await db.batch([...putTransfer(db, S, r.transfer), ...r.movements.map((m) => putMovement(db, S, m)), ...(trM[2] === 'receive' ? [putOutbox(db, S, 'transfer.received', receivedEvent)] : []), audit(db, S, user, `transfer_${trM[2]}`, 'transfer', t.id, { status: r.transfer.status, movements: r.movements.map((m) => m.id) })]);
    if (trM[2] === 'receive') waitUntil(drainOutbox(db, env));
    return ok({ transfer: r.transfer, movements: r.movements.length });
  }
  const scanM = p.match(/^\/api\/transfers\/code\/(K\d{4})$/);
  if (scanM) {
    const t = d.transfers.find((x) => x.code === scanM[1]);
    if (!t || !(sees(user, t.from_loc) || sees(user, t.to_loc))) return bad('No transfer with that code for your locations', 404);
    return ok({ id: t.id });
  }

  // --- Waste, production, reversal ----------------------------------------------------------------------------------------
  if (p === '/api/waste' && M === 'POST') {
    const b = await body(req);
    require(user, 'waste_log', b.location);
    const it = d.items.find((i) => i.id === b.item_id && i.status === 'active'), q = Number(b.qty);
    if (!it || !(q > 0) || q > 1000) return bad('Choose an item and a quantity');
    if (!['spoilage', 'preparation', 'over_production', 'returned', 'other'].includes(b.reason)) return bad('Choose a reason');
    const id = uid('WS'), m: Movement = { id: uid('MV'), type: 'waste', item_id: it.id, qty_base: r2(q), from_loc: b.location, event_at: at, recorded_at: at, ref_type: 'waste', ref_id: id, actor: user.id, idem_key: `waste:${id}` };
    await db.batch([db.prepare('INSERT INTO waste_events (sb, id, location_id, item_id, qty_base, reason, at, recorded_by) VALUES (?,?,?,?,?,?,?,?)').bind(S, id, b.location, it.id, m.qty_base, b.reason, at, user.id), putMovement(db, S, m), audit(db, S, user, 'waste_logged', 'waste', id, { item: it.id, qty: m.qty_base, reason: b.reason })]);
    return ok({ ok: true, id });
  }
  if (p === '/api/production' && M === 'GET') {
    require(user, 'production_record');
    return ok({ batches: d.batches.filter((b) => sees(user, b.location_id)).slice(-30).reverse(), recipes: d.recipes.filter((r) => r.kind === 'prep').map((r) => ({ ...r, current: versionOn(r, d.today) })), items: d.items });
  }
  if (p === '/api/production' && M === 'POST') {
    const b = await body(req);
    const CK = d.locations.find((l) => l.kind === 'kitchen')?.id;
    if (!CK) return bad('There is no central kitchen in this setup.', 404);
    require(user, 'production_record', CK);
    const r = d.recipes.find((x) => x.id === b.recipe_id && x.kind === 'prep'), v = r ? versionOn(r, d.today) : null;
    const out = Number(b.output_qty), planned = Number(b.planned_qty || b.output_qty);
    if (!r || !v || !(out > 0) || out > 500) return bad('Choose a kitchen recipe and an output quantity');
    const id = uid('BT'), mv: Movement[] = [];
    for (const l of v.lines) {
      const actual = b.actual && Number(b.actual[l.item_id]) >= 0 ? Number(b.actual[l.item_id]) : l.qty_base * planned / v.output_qty;
      mv.push({ id: uid('MV'), type: 'production_consumption', item_id: l.item_id, qty_base: r2(actual), from_loc: CK, event_at: at, recorded_at: at, ref_type: 'batch', ref_id: id, actor: user.id, idem_key: `batch:${id}:in:${l.item_id}` });
    }
    mv.push({ id: uid('MV'), type: 'production_output', item_id: r.output_item_id!, qty_base: r2(out), to_loc: CK, event_at: at, recorded_at: at, ref_type: 'batch', ref_id: id, actor: user.id, idem_key: `batch:${id}:out` });
    const yieldPct = r2(out / planned * 100);
    await db.batch([db.prepare('INSERT INTO production_batches (sb, id, recipe_id, location_id, batch_date, planned_qty, output_qty, status, recorded_by) VALUES (?,?,?,?,?,?,?,?,?)').bind(S, id, r.id, 'CK', d.today, planned, out, 'recorded', user.id), ...mv.map((m) => putMovement(db, S, m)), audit(db, S, user, 'batch_recorded', 'batch', id, { recipe: r.id, planned, output: out, yield_pct: yieldPct })]);
    return ok({ id, yield_pct: yieldPct, movements: mv.length });
  }
  const revM = p.match(/^\/api\/movements\/([A-Z0-9-]+)\/reverse$/);
  if (revM && M === 'POST') {
    require(user, 'movement_reverse');
    const rv = reversible(d, revM[1]);
    if (!rv.ok) return bad(rv.reason, 409);
    const reason = String((await body(req)).reason || '').trim().slice(0, 300);
    if (!reason) return bad('Give a reason for the reversal');
    const m: Movement = { id: uid('MV'), type: 'reversal', item_id: rv.m.item_id, qty_base: rv.m.qty_base, from_loc: rv.m.from_loc, to_loc: rv.m.to_loc, event_at: at, recorded_at: at, ref_type: 'reversal', ref_id: rv.m.id, actor: user.id, approved_by: user.id, idem_key: `reversal:${rv.m.id}`, reverses: rv.m.id };
    await db.batch([putMovement(db, S, m), audit(db, S, user, 'movement_reversed', 'movement', rv.m.id, { reversal: m.id, reason })]);
    return ok({ reversal: m });
  }

  // --- Spot counts: counted on the phone, approved by someone else, then posted as adjustments --------------------------
  if (p === '/api/counts' && M === 'GET') {
    const rows = (await db.prepare("SELECT * FROM stock_counts WHERE sb = ? AND kind = 'spot' ORDER BY count_date DESC LIMIT 50").bind(S).all<any>()).results.filter((c) => sees(user, c.location_id));
    const lines = rows.length ? (await db.prepare('SELECT * FROM stock_count_lines WHERE sb = ?').bind(S).all<any>()).results : [];
    return ok({ counts: rows.map((c) => ({ ...c, lines: lines.filter((l) => l.count_id === c.id) })), can_approve: can(user, 'movement_reverse') });
  }
  if (p === '/api/counts' && M === 'POST') {
    const b = await body(req);
    if (!loc(b.location) || !sees(user, b.location) || !(can(user, 'waste_log') || can(user, 'transfer_receive'))) return bad('You can count only at your own locations.', 403);
    const lines = (Array.isArray(b.lines) ? b.lines : []).filter((l: any) => d.items.some((i) => i.id === l.item_id) && Number(l.qty) >= 0 && l.qty !== '' && l.qty != null).slice(0, 60);
    if (!lines.length) return bad('Count at least one item');
    const pos = positions(d), id = uid('CNT');
    const detail = lines.map((l: any) => ({ item_id: l.item_id, counted: r2(Number(l.qty)), book: pos.find((x) => x.location === b.location && x.item_id === l.item_id)?.on_hand ?? 0 }));
    await db.batch([db.prepare('INSERT INTO stock_counts (sb, id, location_id, count_date, kind, status, counted_by, approved_by) VALUES (?,?,?,?,?,?,?,?)').bind(S, id, b.location, at, 'spot', 'submitted', user.id, null),
      ...detail.map((x: any) => db.prepare('INSERT INTO stock_count_lines (sb, count_id, item_id, qty_base) VALUES (?,?,?,?)').bind(S, id, x.item_id, x.counted)),
      audit(db, S, user, 'count_submitted', 'count', id, { location: b.location, lines: detail })]);
    return ok({ id, lines: detail.map((x: any) => ({ ...x, difference: r2(x.counted - x.book) })) });
  }
  const cntM = p.match(/^\/api\/counts\/(CNT-[A-Z0-9]+)\/(approve|reject)$/);
  if (cntM && M === 'POST') {
    require(user, 'movement_reverse');
    const c = await db.prepare("SELECT * FROM stock_counts WHERE sb = ? AND id = ? AND kind = 'spot'").bind(S, cntM[1]).first<any>();
    if (!c) return bad('No such count', 404);
    if (c.status !== 'submitted') return bad(`This count is already ${c.status}.`, 409);
    const sod = separate(user.id, c.counted_by); if (sod) return bad(sod, 403);
    const stmts: D1PreparedStatement[] = [db.prepare('UPDATE stock_counts SET status = ?, approved_by = ? WHERE sb = ? AND id = ?').bind(cntM[2] === 'approve' ? 'approved' : 'rejected', user.id, S, c.id)];
    let posted = 0;
    if (cntM[2] === 'approve') {
      const lines = (await db.prepare('SELECT * FROM stock_count_lines WHERE sb = ? AND count_id = ?').bind(S, c.id).all<any>()).results, pos = positions(d);
      for (const l of lines) {
        const diff = r2(l.qty_base - (pos.find((x) => x.location === c.location_id && x.item_id === l.item_id)?.on_hand ?? 0));
        if (Math.abs(diff) < 0.001) continue;
        posted++;
        stmts.push(putMovement(db, S, { id: uid('MV'), type: 'count_adjustment', item_id: l.item_id, qty_base: diff, from_loc: c.location_id, event_at: c.count_date, recorded_at: at, ref_type: 'spot_count', ref_id: c.id, actor: c.counted_by, approved_by: user.id, idem_key: `count:${c.id}:${l.item_id}` }));
      }
    }
    stmts.push(audit(db, S, user, `count_${cntM[2]}d`, 'count', c.id, { adjustments: posted }));
    await db.batch(stmts);
    return ok({ ok: true, adjustments: posted });
  }

  // --- Recipes -------------------------------------------------------------------------------------------------------
  if (p === '/api/recipes' && M === 'GET') {
    const cov = recipeCoverage(d);
    return ok({ recipes: d.recipes.map((r) => ({ ...r, menu: d.menu.find((m) => m.id === r.menu_item_id) || null })), menu: d.menu, items: d.items.filter((i) => i.status === 'active'), coverage: cov, can_edit: can(user, 'policy_edit') });
  }
  if (p === '/api/recipes' && M === 'POST') {
    require(user, 'policy_edit');
    const b = await body(req);
    const menu = d.menu.find((m) => m.id === b.menu_item_id);
    if (!menu) return bad('Choose a menu item');
    const lines = (Array.isArray(b.lines) ? b.lines : []).filter((l: any) => d.items.some((i) => i.id === l.item_id && i.status === 'active') && Number(l.qty) > 0).slice(0, 40);
    if (!lines.length) return bad('Add at least one ingredient');
    const from = /^\d{4}-\d{2}-\d{2}$/.test(b.effective_from) ? b.effective_from : d.today;
    const note = String(b.note || '').slice(0, 200);
    let r = d.recipes.find((x) => x.menu_item_id === menu.id && x.kind !== 'prep');
    const stmts: D1PreparedStatement[] = [];
    if (!r) { r = { id: uid('R'), kind: menu.category === 'events' ? 'event' : 'menu', menu_item_id: menu.id, name_en: menu.name_en, versions: [] }; stmts.push(db.prepare('INSERT INTO recipes (sb, id, kind, menu_item_id, output_item_id, name_en) VALUES (?,?,?,?,?,?)').bind(S, r.id, r.kind, menu.id, null, menu.name_en)); }
    const version = Math.max(0, ...r.versions.map((v) => v.version)) + 1;
    // The previous version ends the day before the new one starts (effective dating, nothing is overwritten).
    const prev = versionOn(r, from);
    if (prev) stmts.push(db.prepare('INSERT OR REPLACE INTO recipe_versions (sb, id, recipe_id, version, effective_from, effective_to, yield_pct, output_qty, approved_by, note) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, prev.id, r.id, prev.version, prev.effective_from, addDays(from, -1), prev.yield_pct, prev.output_qty, prev.approved_by ?? null, prev.note ?? null),
      ...prev.lines.map((l) => db.prepare('INSERT OR REPLACE INTO recipe_lines (sb, version_id, item_id, qty_base) VALUES (?,?,?,?)').bind(S, prev.id, l.item_id, l.qty_base)));
    const vid = `${r.id}-v${version}`;
    stmts.push(db.prepare('INSERT INTO recipe_versions (sb, id, recipe_id, version, effective_from, effective_to, yield_pct, output_qty, approved_by, note) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, vid, r.id, version, from, null, 100, 1, user.id, note),
      ...lines.map((l: any) => db.prepare('INSERT INTO recipe_lines (sb, version_id, item_id, qty_base) VALUES (?,?,?,?)').bind(S, vid, l.item_id, r2(Number(l.qty) * 1000) / 1000)),
      audit(db, S, user, 'recipe_version_added', 'recipe', r.id, { version, effective_from: from, lines: lines.length, note }));
    await db.batch(stmts);
    return ok({ recipe: r.id, version, effective_from: from });
  }

  // --- Purchasing ---------------------------------------------------------------------------------------------------
  if (p === '/api/recommendations' && M === 'GET') {
    require(user, 'recommend_view');
    const recs = recommendations(d), decided = (await db.prepare('SELECT * FROM recommendations WHERE sb = ?').bind(S).all<any>()).results;
    return ok({ recommendations: recs.map((r) => { const x = decided.find((y) => y.id === r.id); return x ? { ...r, status: x.status, po_id: x.po_id } : r; }), orders: d.orders, cash_cap: d.policy.cash_cap_daily,
      suppliers: d.suppliers, can_approve: can(user, 'recommend_approve'), note: 'Drafts only. Approving creates a purchase order record; nothing is sent to a supplier and no cash is committed by the system.' });
  }
  if (p === '/api/recommendations/decide' && M === 'POST') {
    require(user, 'recommend_approve');
    const b = await body(req), ids: string[] = Array.isArray(b.ids) ? b.ids.slice(0, 50) : [], decision = b.decision === 'reject' ? 'rejected' : 'approved';
    const recs = recommendations(d).filter((r) => ids.includes(r.id));
    const decided = new Set((await db.prepare('SELECT id FROM recommendations WHERE sb = ?').bind(S).all<any>()).results.map((r) => r.id));
    const todo = recs.filter((r) => !decided.has(r.id));
    if (!todo.length) return bad('Nothing to decide (already decided or not found)', 409);
    if (decision === 'approved' && todo.some((r) => r.status === 'deferred_cash') && !b.override_cash) return bad('Some drafts exceed today’s cash limit. Tick “approve above the cash limit” to confirm.', 409);
    const stmts: D1PreparedStatement[] = [], pos: string[] = [];
    if (decision === 'approved') for (const sup of new Set(todo.map((r) => r.supplier_id))) {
      const ls = todo.filter((r) => r.supplier_id === sup), id = uid('PO'), total = r2(ls.reduce((s, r) => s + r.value, 0));
      pos.push(id);
      stmts.push(db.prepare('INSERT INTO purchase_orders (sb, id, supplier_id, location_id, status, total, created_by, created_at, approved_by, approved_at, total_halalas) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(S, id, sup, 'WH', 'approved', total, 'system', at, user.id, at, halalas(total)),
        ...ls.map((r) => db.prepare('INSERT INTO purchase_order_lines (sb, po_id, item_id, qty_base, unit_cost, unit_cost_micros) VALUES (?,?,?,?,?,?)').bind(S, id, r.item_id, r.qty_base, r.unit_cost, micros(r.unit_cost))),
        ...ls.map((r) => db.prepare('INSERT INTO recommendations (sb, id, location_id, supplier_id, item_id, qty_base, unit_cost, detail, status, created_at, po_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(S, r.id, 'WH', sup, r.item_id, r.qty_base, r.unit_cost, JSON.stringify(r), 'approved', at, id)));
    }
    else stmts.push(...todo.map((r) => db.prepare('INSERT INTO recommendations (sb, id, location_id, supplier_id, item_id, qty_base, unit_cost, detail, status, created_at, po_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(S, r.id, 'WH', r.supplier_id, r.item_id, r.qty_base, r.unit_cost, JSON.stringify(r), 'rejected', at, null)));
    stmts.push(audit(db, S, user, `recommendations_${decision}`, 'recommendation', null, { ids: todo.map((r) => r.id), purchase_orders: pos, override_cash: !!b.override_cash }));
    await db.batch(stmts);
    return ok({ ok: true, purchase_orders: pos });
  }

  // --- Assistant ----------------------------------------------------------------------------------------------------
  if (p === '/api/assistant' && M === 'POST') {
    require(user, 'assistant');
    const b = await body(req), q = String(b.question || '').trim().slice(0, 500);
    if (!q) return bad('Ask a question');
    const t0 = Date.now();
    const allowed = await aiBudget(db, Number(env.AI_DAILY_CAP || 150));
    const a = await answer({ ...env, AI_OFF: !allowed || b.rules_only }, d, user, q, b.lang === 'ar' ? 'ar' : 'en');
    await db.batch([db.prepare('INSERT INTO agent_runs (sb, id, actor, question, tools, model, ms, at) VALUES (?,?,?,?,?,?,?,?)').bind(S, uid('AR'), user.id, q, JSON.stringify(a.tools), a.summary_by, Date.now() - t0, at), audit(db, S, user, 'assistant_asked', 'agent_run', null, { intent: a.intent, tools: a.tools.map((x) => x.name) })]);
    return ok(a);
  }

  // --- Autopilot: the day's prepared tasks, per role -------------------------------------------------------------------
  if (p === '/api/autopilot/status') {
    const runs = (await db.prepare('SELECT stage, tasks, ms, at FROM autopilot_runs WHERE sb = ? AND day = ?').bind(S, d.today).all<any>()).results;
    return ok({ day: d.today, stages: STAGES, done: runs, kinds: KINDS, switches: d.policy.autopilot || {} });
  }
  if (p === '/api/autopilot/run' && M === 'POST') {
    const stage = String((await body(req)).stage) as Stage;
    if (!STAGES.includes(stage)) return bad('Unknown stage');
    const t0 = Date.now(), tasks = runStage(d, stage);
    // Stale tasks of this stage from earlier runs today are closed when their condition is gone (e.g. a delivery was confirmed).
    const kinds = KINDS.filter((k) => k.stage === stage).map((k) => k.kind);
    const prev = (await db.prepare(`SELECT id FROM tasks WHERE sb = ? AND day = ? AND status = 'open' AND kind IN (${kinds.map(() => '?').join(',')})`).bind(S, d.today, ...kinds).all<any>()).results.map((r) => r.id);
    const now2 = new Set(tasks.map((t) => t.id));
    await db.batch([...tasks.map((t) => db.prepare('INSERT INTO tasks (sb, id, day, kind, payload, status, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (sb, id) DO UPDATE SET payload = excluded.payload').bind(S, t.id, d.today, t.kind, JSON.stringify(t), 'open', at)),
      ...prev.filter((x) => !now2.has(x)).map((x) => db.prepare("UPDATE tasks SET status = 'resolved', done_by = 'autopilot', done_at = ? WHERE sb = ? AND id = ?").bind(at, S, x)),
      db.prepare('INSERT OR REPLACE INTO autopilot_runs (sb, day, stage, tasks, ms, at) VALUES (?,?,?,?,?,?)').bind(S, d.today, stage, tasks.length, Date.now() - t0, at)]);
    // When the whole morning run is done, tell the outside world once per day (Teams/WhatsApp via the event channels).
    const ran = await db.prepare('SELECT COUNT(DISTINCT stage) AS n FROM autopilot_runs WHERE sb = ? AND day = ?').bind(S, d.today).first<{ n: number }>();
    if ((ran?.n ?? 0) >= STAGES.length) {
      const sent = await db.prepare("SELECT 1 AS x FROM outbox_events WHERE sb = ? AND type = 'autopilot.ready' AND payload LIKE ? LIMIT 1").bind(S, `%"day":"${d.today}"%`).first();
      if (!sent) {
        const open = await db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE sb = ? AND day = ? AND status = 'open'").bind(S, d.today).first<{ n: number }>();
        await db.batch([putOutbox(db, S, 'autopilot.ready', { day: d.today, open_tasks: open?.n ?? 0, summary: `Today's tasks are ready: ${open?.n ?? 0} open`, summary_ar: `مهام اليوم جاهزة: ${open?.n ?? 0} مفتوحة` })]);
        waitUntil(drainOutbox(db, env));
      }
    }
    return ok({ stage, tasks: tasks.length, resolved: prev.filter((x) => !now2.has(x)).length });
  }
  if (p === '/api/tasks') {
    const rows = (await db.prepare('SELECT * FROM tasks WHERE sb = ? AND day = ? ORDER BY created_at').bind(S, d.today).all<any>()).results;
    const mine = rows.map((r) => ({ ...JSON.parse(r.payload), status: r.status, done_by: r.done_by, done_at: r.done_at })).filter((t) => visibleTo(t, user));
    return ok({ day: d.today, tasks: mine.sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || a.priority - b.priority) });
  }
  const taskM = p.match(/^\/api\/tasks\/(.+)\/(done|dismiss)$/);
  if (taskM && M === 'POST') {
    const tid = decodeURIComponent(taskM[1]);
    const r = await db.prepare('SELECT * FROM tasks WHERE sb = ? AND id = ?').bind(S, tid).first<any>();
    if (!r || !visibleTo(JSON.parse(r.payload), user)) return bad('No such task for you', 404);
    if (r.status !== 'open') return bad(`This task is already ${r.status}.`, 409);
    await db.batch([db.prepare('UPDATE tasks SET status = ?, done_by = ?, done_at = ? WHERE sb = ? AND id = ?').bind(taskM[2] === 'done' ? 'done' : 'dismissed', user.id, at, S, tid), audit(db, S, user, `task_${taskM[2]}`, 'task', tid)]);
    return ok({ ok: true });
  }
  // One tap: confirm that everything dispatched arrived (the receiver is still the one confirming, and it is audited).
  const raM = p.match(/^\/api\/transfers\/(TR-[A-Z0-9]+)\/receive-all$/);
  if (raM && M === 'POST') {
    const t = d.transfers.find((x) => x.id === raM[1]);
    if (!t) return bad('No such transfer', 404);
    const r = act(d, t, 'receive', user, at, { lines: t.lines.map((l) => ({ item_id: l.item_id, received: Math.round((l.qty_dispatched - l.qty_received - l.qty_damaged) * 1000) / 1000 })).filter((l) => l.received > 0), request_id: `all:${t.id}` });
    if (!r.ok) return bad(r.error, 409);
    if (!r.replay) await db.batch([...putTransfer(db, S, r.transfer), ...r.movements.map((m) => putMovement(db, S, m)), putOutbox(db, S, 'transfer.received', { transfer_id: t.id, code: t.code, to: t.to_loc, status: r.transfer.status, by: user.id, summary: `Delivery ${t.code} received`, summary_ar: `استُلم التحويل ${t.code}` }), audit(db, S, user, 'transfer_receive_all', 'transfer', t.id, { status: r.transfer.status })]);
    if (!r.replay) waitUntil(drainOutbox(db, env));
    return ok({ transfer: r.transfer });
  }
  // One tap: approve every invoice in review that passes every check with no warning, except the ones this user uploaded.
  if (p === '/api/invoices/approve-clean' && M === 'POST') {
    require(user, 'invoice_approve');
    const approved: string[] = [], skipped: { id: string; reason: string }[] = [], stmts: D1PreparedStatement[] = [];
    for (const inv of d.invoices.filter((i) => i.status === 'review')) {
      const checks = validate(d, inv).filter((c) => c.severity !== 'info');
      if (checks.length) { skipped.push({ id: inv.id, reason: checks[0].en }); continue; }
      if (separate(user.id, inv.created_by)) { skipped.push({ id: inv.id, reason: 'You uploaded it: someone else approves it.' }); continue; }
      const post = postingFor(d, inv, user.id, at);
      inv.status = 'approved'; inv.approved_by = user.id; inv.approved_at = at;
      d.prices.push(...post.prices); d.movements.push(...post.movements);
      stmts.push(...putInvoice(db, S, inv), ...post.movements.map((m) => putMovement(db, S, m)), ...post.prices.map((x) => putPrice(db, S, x)),
        ...post.alerts.map((a) => putAlert(db, S, { kind: a.kind, item_id: a.item_id, location_id: inv.location_id, severity: a.severity, detail: a.detail })), audit(db, S, user, 'invoice_approved', 'invoice', inv.id, { batch: true, movements: post.movements.length }));
      approved.push(inv.id);
    }
    if (stmts.length) await db.batch(stmts);
    return ok({ approved, skipped });
  }

  // --- AI features (each has a rules-only path; models only draft, and their output is validated) ------------------------
  if (p.startsWith('/api/ai/')) {
    const aiOn = async () => !url.searchParams.get('rules_only') && (await aiBudget(db, Number(env.AI_DAILY_CAP || 150)));
    const aiEnv = async () => ({ ...env, AI_OFF: !(await aiOn()) });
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
      const lexical = (await import('./matching.ts')).matchLine(d, b.supplier_id || null, desc, b.unit || null);
      const sem = (await aiOn()) ? await semanticMatch(env, d, desc).catch(() => null) : null;
      return ok({ lexical, semantic: sem, note: sem ? 'Embeddings: a suggestion for the reviewer, not a mapping.' : 'Embedding model unavailable: word and vocabulary matching only.' });
    }
    // 6. Variance investigator
    if (p === '/api/ai/investigate') { if (!can(user, 'assistant') && !can(user, 'view_group')) return bad('Your role cannot investigate variances.', 403); return ok(investigate(d, locParam())); }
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
      const dr = await parseBooking({ ...env, AI_OFF: true }, d, `${e.guests} guests ${e.date} ${e.dishes.map((x: any) => d.menu.find((m) => m.id === x.menu_item_id)?.name_en).filter(Boolean).join(', ')}`, l);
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

  // --- Settings, audit, exports, templates ------------------------------------------------------------------------------
  if (p === '/api/settings' && M === 'GET') return ok({ policy: d.policy, defaults: DEFAULT_POLICY, can_edit: can(user, 'policy_edit') });
  if (p === '/api/settings' && M === 'POST') {
    require(user, 'policy_edit');
    const b = await body(req), cur = d.policy, next: Policy = structuredClone(cur);
    const set = (k: keyof Policy, ok: (v: any) => boolean) => { if (k in b) { if (!ok(b[k])) throw new Denied(`Invalid value for ${String(k)}`); (next as any)[k] = b[k]; } };
    set('valuation', (v) => ['weighted_average', 'latest_price'].includes(v));
    set('vat_rate', (v) => v === null || (typeof v === 'number' && v >= 0 && v < 1));
    set('vat_confirmed', (v) => typeof v === 'boolean');
    set('staff_meals', (v) => ['consumption_only', 'excluded'].includes(v));
    set('refunds', (v) => ['consumption_kept', 'consumption_reversed'].includes(v));
    set('packaging_in_food_cost', (v) => typeof v === 'boolean');
    set('pos_patterns_enabled', (v) => typeof v === 'boolean');
    set('event_food_cost_pct', (v) => typeof v === 'number' && v >= 10 && v <= 60);
    set('autopilot', (v) => v && typeof v === 'object' && Object.entries(v).every(([k, x]) => KINDS.some((z) => z.kind === k) && typeof x === 'boolean'));
    for (const k of ['price_alert_pct', 'variance_alert_pts', 'transfer_sla_hours', 'cash_cap_daily', 'review_days'] as const) set(k, (v) => typeof v === 'number' && v >= 0 && v <= 100000);
    for (const k of ['targets', 'fixed_costs', 'other_variable_pct'] as const) set(k, (v) => v && typeof v === 'object' && Object.entries(v).every(([l, x]) => loc(l) && (x === null || (typeof x === 'number' && x >= 0 && x < 10_000_000))));
    await db.batch([db.prepare('INSERT OR REPLACE INTO settings (sb, key, value) VALUES (?,?,?)').bind(S, 'policy', JSON.stringify(next)), putOutbox(db, S, 'policy.changed', { by: user.id, keys: Object.keys(b), summary: 'Cost policy changed', summary_ar: 'تغيّرت سياسة التكلفة' }), audit(db, S, user, 'policy_changed', 'settings', 'policy', { before: cur, after: next })]);
    waitUntil(drainOutbox(db, env));
    return ok({ policy: next });
  }
  if (p === '/api/audit') {
    require(user, 'audit_view');
    const rows = (await db.prepare('SELECT * FROM audit_events WHERE sb = ? ORDER BY at DESC LIMIT 200').bind(S).all<any>()).results;
    const runs = (await db.prepare('SELECT * FROM agent_runs WHERE sb = ? ORDER BY at DESC LIMIT 50').bind(S).all<any>()).results;
    return ok({ events: rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })), agent_runs: runs.map((r) => ({ ...r, tools: JSON.parse(r.tools) })) });
  }
  if (p === '/api/export/cost.csv') {
    const l = url.searchParams.get('loc') || 'B1';
    if (!sees(user, l) || !loc(l)) return bad('This location is outside your access.', 403);
    const r = costRun(d, l);
    const head = ['item_id', 'item', 'unit', 'opening', 'receipts', 'transfers_in', 'production_out', 'transfers_out', 'returns', 'closing', 'actual_qty', 'theo_qty', 'waste_qty', 'unit_cost', 'actual_value', 'theo_value', 'variance_value', 'unexplained_value'];
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = r.lines.map((x) => [x.item_id, x.name_en, x.unit, x.opening, x.receipts, x.transfers_in, x.production_out, x.transfers_out, x.returns, x.closing, x.actual_qty, x.theo_qty, x.waste_qty, x.unit_cost, x.actual_value, x.theo_value, x.variance_value, x.unexplained_value].map(esc).join(','));
    const meta = `# ${name(l)} ${r.period_from}..${r.period_to}; engine ${r.engine_version}; valuation: ${r.method.label}; fictional demo data`;
    return new Response([meta, head.join(','), ...rows].join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="food-cost-${l}-${r.period_to}.csv"` } });
  }
  if (p === '/api/import/pos' && M === 'POST') {
    require(user, 'policy_edit');
    const b = await body(req), text = String(b.csv || '').slice(0, 200_000);
    const rows = text.split(/\r?\n/).filter((x) => x.trim() && !x.startsWith('#'));
    const head = rows.shift()?.split(',').map((x) => x.trim()) || [];
    const need = ['sale_date', 'location_id', 'menu_item_id', 'qty', 'gross', 'discount', 'vat', 'net', 'flag'];
    if (need.some((k) => !head.includes(k))) return bad(`The header must have: ${need.join(', ')}`);
    const errors: string[] = [], good: any[] = [], seen = new Set<string>();
    const e: string[] = [];
    rows.forEach((line, i) => {
      const c = line.split(','), o: any = Object.fromEntries(head.map((k, j) => [k, (c[j] || '').trim()]));
      const n = (k: string) => Number(o[k]);
      e.length = 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(o.sale_date)) e.push('date');
      if (!loc(o.location_id) || loc(o.location_id)!.kind !== 'branch') e.push('location');
      if (!d.menu.some((m) => m.id === o.menu_item_id)) e.push('menu item');
      if (['qty', 'gross', 'discount', 'vat', 'net'].some((k) => !isFinite(n(k)))) e.push('number');
      else if (Math.abs(n('gross') - n('discount') - n('vat') - n('net')) > 0.05) e.push('gross − discount − VAT ≠ net');
      if (!['normal', 'staff_meal', 'comp', 'refund'].includes(o.flag)) e.push('flag');
      const key = `${o.location_id}|${o.sale_date}|${o.menu_item_id}|${o.flag}`;
      if (seen.has(key) || d.sales.some((s) => `${s.location_id}|${s.sale_date}|${s.menu_item_id}|${s.flag}` === key)) e.push('duplicate row');
      seen.add(key);
      if (e.length) errors.push(`Row ${i + 2}: ${e.join(', ')}`); else good.push(o);
    });
    if (!b.commit || errors.length) return ok({ preview: true, valid: good.length, errors: errors.slice(0, 50), committed: false });
    const id = uid('IMP');
    await db.batch([db.prepare('INSERT INTO pos_imports (sb, id, source, period_from, period_to, rows, imported_by, imported_at) VALUES (?,?,?,?,?,?,?,?)').bind(S, id, 'csv', good.map((g) => g.sale_date).sort()[0], good.map((g) => g.sale_date).sort().pop(), good.length, user.id, at),
      ...good.map((g) => db.prepare('INSERT INTO sales_lines (sb, import_id, location_id, sale_date, menu_item_id, qty, gross, discount, vat, net, flag, gross_halalas, discount_halalas, vat_halalas, net_halalas) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(S, id, g.location_id, g.sale_date, g.menu_item_id, +g.qty, +g.gross, +g.discount, +g.vat, +g.net, g.flag, halalas(+g.gross), halalas(+g.discount), halalas(+g.vat), halalas(+g.net))),
      audit(db, S, user, 'pos_imported', 'pos_import', id, { rows: good.length })]);
    return ok({ committed: true, rows: good.length, id });
  }
  const pr = await platformRoutes({ req, env, url, db, S, d, user, waitUntil, body: () => body(req) });
  if (pr) return pr;
  return bad('Not found', 404);
}

function recipeCoverage(d: Data) {
  let covered = 0, total = 0; const missing = new Map<string, number>();
  for (const s of d.sales) {
    if (s.sale_date < d.period_from || s.sale_date > d.period_to || s.flag !== 'normal') continue;
    total += s.net;
    const r = d.recipes.find((x) => x.menu_item_id === s.menu_item_id && x.kind !== 'prep');
    if (r && versionOn(r, s.sale_date)) covered += s.net; else missing.set(s.menu_item_id, (missing.get(s.menu_item_id) || 0) + s.net);
  }
  return { pct: total ? r2(covered / total * 100) : null, missing: [...missing.entries()].map(([id, net]) => ({ menu_item_id: id, name_en: d.menu.find((m) => m.id === id)?.name_en, net: r2(net) })) };
}

