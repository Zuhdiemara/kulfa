// Kulfa API (Cloudflare Worker + D1). The prelude resolves the tenant, the signed-in user and rate limits; each route
// module checks the role and location on the server and writes an audit event with every change.
import { can, Denied } from './auth.ts';
import { ENGINE_VERSION } from './cost.ts';
import { USERS } from './seed.ts';
import { isClosedPeriod, isStale, isUnique } from './store.ts';
import { load, newSandbox, now, purge, sandbox } from './store.ts';
import type { Data, User } from './types.ts';
import { drainOutbox, reportError } from './integrations.ts';
import { appEnv, authRoutes, dataSource, hookRoutes, platformRoutes, tenantId, withOverrides } from './platform.ts';
import { accessClaims, authMode, authProblems, sessionUser, userFromClaims } from './sso.ts';
import { readMaster, tenantSandbox } from './store.ts';
import { tenantBase } from './tenant.ts';
import { body, cookie, json, secure, setCookie, todayKsa, uploadMime, VERSION, withCookies, d0, type Env } from './shared.ts';
import type { Ctx, Route } from './routes/ctx.ts';
import { sessionRoutes } from './routes/session.ts';
import { dashboardsRoutes } from './routes/dashboards.ts';
import { invoicesRoutes } from './routes/invoices.ts';
import { masterRoutes } from './routes/master.ts';
import { transfersRoutes } from './routes/transfers.ts';
import { operationsRoutes } from './routes/operations.ts';
import { countsRoutes } from './routes/counts.ts';
import { recipesRoutes } from './routes/recipes.ts';
import { purchasingRoutes } from './routes/purchasing.ts';
import { assistantRoutes } from './routes/assistant.ts';
import { autopilotRoutes } from './routes/autopilot.ts';
import { aiRoutes } from './routes/ai.ts';
import { settingsRoutes } from './routes/settings.ts';
import { closeRoutes } from './routes/close.ts';
import { procurementRoutes } from './routes/procurement.ts';
import { usersRoutes } from './routes/users.ts';
import { saasRoutes } from './routes/saas.ts';
import { insightsRoutes } from './routes/insights.ts';
import { opsRoutes } from './routes/ops.ts';
import { replenishRoutes } from './routes/replenish.ts';
import { alertable, opsStatus } from './ops.ts';
import { supplierRoutes } from './supplierlink.ts';
import { idempotent, purgeReceipts } from './idempotency.ts';
import { withMeter } from './aiusage.ts';
import { accessFor, applyAccess } from './access.ts';
import { cacheLookup, cacheStore, purgeCache } from './readcache.ts';


export { uploadMime };

/** Computations in progress in this isolate, by company, cache key and data version (single flight). */
const INFLIGHT = new Map<string, Promise<string | null>>();
const ROUTES: Route[] = [replenishRoutes, closeRoutes, procurementRoutes, usersRoutes, saasRoutes, insightsRoutes, opsRoutes, sessionRoutes, dashboardsRoutes, invoicesRoutes, masterRoutes, transfersRoutes, operationsRoutes, countsRoutes, recipesRoutes, purchasingRoutes, assistantRoutes, autopilotRoutes, aiRoutes, settingsRoutes];

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(req.url), rid = req.headers.get('cf-ray') || crypto.randomUUID();
    const waitUntil = (p: Promise<unknown>) => (ctx ? ctx.waitUntil(p.catch(() => null)) : void p.catch(() => null));
    if (!url.pathname.startsWith('/api/')) return secure(await env.ASSETS.fetch(req));
    const length = Number(req.headers.get('content-length') || 0);
    if (length > 6_500_000) return secure(json({ error: 'Request body is too large.' }, 413));
    const t0 = Date.now();
    try {
      const r = secure(await api(req, env, url, waitUntil)); r.headers.set('x-request-id', rid);
      // One structured line per API call (no bodies, no user data): route with ids masked, status and duration.
      console.log(JSON.stringify({ at: 'req', request_id: rid, method: req.method, route: url.pathname.replace(/[A-Z]{2,4}-[A-Z0-9-]{4,}/g, ':id'), status: r.status, ms: Date.now() - t0, cache: r.headers.get('x-cache') || undefined }));
      return r;
    }
    catch (e: any) {
      if (e instanceof Denied) return json({ error: e.message }, 403);
      // Database-enforced rules surface as clear conflicts; the whole batch was rolled back, so nothing changed.
      if (isStale(e)) return secure(json({ error: 'This record changed in another session. Reload it and try again. Nothing was changed.', code: 'stale_version' }, 409));
      if (isClosedPeriod(e)) return secure(json({ error: 'That date is in a closed period. Post the correction in the open period, or ask finance to reopen the period. Nothing was changed.', code: 'period_closed' }, 409));
      if (isUnique(e)) return secure(json({ error: 'This would create a duplicate (same code or the same approved invoice number). Nothing was changed.', code: 'duplicate' }, 409));
      // Structured log line (no request body, no user data) and, when configured, an error report.
      console.error(JSON.stringify({ at: 'error', request_id: rid, route: `${req.method} ${url.pathname}`, error: String(e?.message || e).slice(0, 300) }));
      waitUntil(reportError(env, e, { route: `${req.method} ${url.pathname}`, request_id: rid }));
      return json({ error: 'Something went wrong. Nothing was changed.', request_id: rid }, 500);
    }
  },
  async scheduled(event: ScheduledController, env: Env) {
    // One schedule only (the free plan allows 5 per account): the nightly clean-up runs in the 03:15–03:19 UTC slot.
    const t = new Date(event.scheduledTime || Date.now()), nightly = event.cron === '17 3 * * *' || (t.getUTCHours() === 3 && t.getUTCMinutes() >= 15 && t.getUTCMinutes() < 20);
    if (nightly) await purge(env.DB, Number(env.DEMO_RETENTION_HOURS || 48), [tenantId(env)]);
    await drainOutbox(env.DB, env);
    if (nightly) { await purgeReceipts(env.DB); await purgeCache(env.DB); }
    // Hourly in company mode: operations checks; a failing check (or a stale feed / stuck outbox) becomes one signed
    // ops.alert event a day per check, delivered by the outbox like every other event.
    if (dataSource(env) === 'tenant' && new Date().getUTCMinutes() < 5) {
      const sb = await tenantSandbox(env.DB, tenantId(env), todayKsa(env));
      const d = await load(env.DB, sb, tenantBase(await readMaster(env.DB, sb.id), sb.today));
      const st = await opsStatus(env.DB, sb.id, d), day = new Date().toISOString().slice(0, 10);
      for (const c of alertable(st.checks)) await env.DB.prepare('INSERT OR IGNORE INTO outbox_events (sb, id, type, payload, created_at) VALUES (?,?,?,?,?)')
        .bind(sb.id, `OPS-${day}-${c.id}`, 'ops.alert', JSON.stringify({ check: c.id, status: c.status, value: c.value, threshold: c.threshold, summary: c.en, summary_ar: c.en }), new Date().toISOString()).run();
    }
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
  const supR = await supplierRoutes(req, env, url, waitUntil); if (supR) return supR;
  const hookR = await hookRoutes(req, env, url, (sb, from, opts) => load(env.DB, sb, from, { ...opts, historyDays: env.HISTORY_DAYS ? Number(env.HISTORY_DAYS) : undefined })); if (hookR) return hookR;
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
  if (tenant) sb = await tenantSandbox(env.DB, tenantId(env), todayKsa(env));
  else { sb = await sandbox(env.DB, cookie(req, 'kulfa_sb')); if (!sb) { sb = await newSandbox(env.DB, todayKsa(env)); headers['set-cookie'] = setCookie('kulfa_sb', sb.id); } }
  // Read models: an unchanged company answers heavy screens from the cache, without loading or recomputing anything.
  const cached = headers['set-cookie'] ? null : await cacheLookup(env, req, url, sb.id, sb.today, (k) => cookie(req, k));
  if (cached?.hit) return new Response(cached.hit, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-cache': 'hit' } });
  // Single flight: identical requests arriving while the first is being computed wait for it instead of recomputing.
  const flight = cached ? `${sb.id}|${cached.key}|${cached.version}` : null;
  if (flight && INFLIGHT.has(flight)) { const shared = await INFLIGHT.get(flight); if (shared) return new Response(shared, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-cache': 'shared' } }); }
  let land: (body: string | null) => void = () => {};
  if (flight) INFLIGHT.set(flight, new Promise<string | null>((r) => { land = r; }));
  try {
  if (tenant) from = tenantBase(await readMaster(env.DB, sb.id), sb.today);
  const d = await load(env.DB, sb, from, { historyDays: env.HISTORY_DAYS ? Number(env.HISTORY_DAYS) : undefined });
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
  // The administrator's access list applies on every request: removal is immediate, role and location changes too (S-4).
  {
    const applied = applyAccess(user, await accessFor(env.DB, sb.id, user.id, (user as any).email));
    // In the demo, choosing another persona stays possible (the chosen persona's own access is checked there).
    const switching = authMode(env) === 'demo' && p === '/api/session' && M === 'POST';
    if (!applied && !switching) return json({ error: 'Your Kulfa access was removed by the administrator.' }, 403);
    if (applied && applied !== user) { const i = d.users.findIndex((x) => x.id === user.id); if (i >= 0) d.users[i] = applied; user = applied; }
  }
  // Provider order chosen on the Platform screen applies to every AI call in this request.
  env = withMeter(withOverrides(env, d.policy.providers), env.DB, sb.id, waitUntil);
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

  // Every route that takes ?loc= gets a known location or a clear 400 (never an engine error on an unknown id).
  const qloc = url.searchParams.get('loc');
  if (qloc && !d.locations.some((l) => l.id === qloc)) return bad('Unknown location', 400);
  const c: Ctx = { req, env: env as Env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil };
  return await idempotent(c, async () => {
    for (const r of ROUTES) {
      const res = await r(c);
      if (res) {
        if (cached) { res.headers.set('x-cache', 'miss'); waitUntil(cacheStore(env as Env, S, cached.key, cached.version, res)); if (res.status === 200) land(await res.clone().text()); }
        return res;
      }
    }
    const pr = await platformRoutes({ req, env, url, db, S, d, user, waitUntil, body: () => body(req) });
    if (pr) return pr;
    return bad('Not found', 404);
  });
  } finally { land(null); if (flight) INFLIGHT.delete(flight); }
}
