// Platform routes: sign-in (OIDC / Cloudflare Access), integration hooks, provider switching and tests, pilot data import,
// the accounting journal, and the production-readiness report shown on the Platform screen.
import { aiAllowed, limitsFor, usageReport } from './aiusage.ts';
import { accessFor, applyAccess, recordSignIn } from './access.ts';
import { overLimit, planOf, usageOf } from './plans.ts';
import { can, Denied, require } from './auth.ts';
import { costRun } from './cost.ts';
import { DEFAULT_GL, EVENT_TYPES, channels, emit, journal, jsonInvoice, parseUbl, signBody, validatePos, verifyBody, type HooksEnv } from './integrations.ts';
import { buildInvoice, validate, type Extraction } from './invoice.ts';
import { CATALOG, capabilityReport, configured, probe, type Capability, type EmbedEnv, type VisionEnv } from './llm.ts';
import { authMode, authProblems, oidcConfig, oidcFinish, oidcStart, roleMap, sessionFor, userFromClaims, type AuthEnv, safeReturn, emailOf, hasMfa, mfaProblem, ssoId } from './sso.ts';
import { audit, now, putInvoice, putTransfer, readMaster, sandbox as findSandbox, tenantSandbox, uid, writeMaster } from './store.ts';
import { validatePosOrders } from './posconnector.ts';
import { receiptCode } from './transfers.ts';
import { IMPORT_KINDS, masterGaps, tenantBase, TEMPLATES, validateImport, type ImportKind, type Master } from './tenant.ts';
import type { Data, Policy, User } from './types.ts';
import { COMPONENTS, estimate, picks, TOKENS, WORKLOADS } from './pricing.ts';
import { halalas } from './money.ts';

export interface PlatformEnv extends AuthEnv, HooksEnv, VisionEnv, EmbedEnv {
  DB: D1Database; DOCS?: R2Bucket; APP_ENV?: string; DATA_SOURCE?: string; TENANT_ID?: string; AI_DAILY_CAP?: string; AI_TENANT_DAILY_CAP?: string; AI_TENANT_MONTHLY_USD?: string; AI_GLOBAL_DAILY_CAP?: string; TODAY?: string; RELEASE?: string;
  MALWARE_SCAN_URL?: string; MALWARE_SCAN_SECRET?: string;
  RATE_LIMIT_USER_PER_MIN?: string; RATE_LIMIT_TENANT_PER_MIN?: string;
}
export const tenantId = (env: PlatformEnv) => env.TENANT_ID || 'SB-0000000001';
export const dataSource = (env: PlatformEnv): 'seed' | 'tenant' => (env.DATA_SOURCE === 'tenant' ? 'tenant' : 'seed');
export const appEnv = (env: PlatformEnv) => (['pilot', 'production'].includes(env.APP_ENV || '') ? env.APP_ENV! : 'demo');
const todayKsa = (env: PlatformEnv) => env.TODAY || new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
const J = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const cookieOf = (req: Request, k: string) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${k}=`))?.slice(k.length + 1) || null;
const sessionCookie = (k: string, v: string, maxAge: number) => `${k}=${v}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${maxAge}`;

/** Provider order chosen on the Platform screen (per tenant/sandbox) layered over the deployment's configuration. */
export function withOverrides<E extends object>(env: E, providers: Policy['providers']): E {
  if (!providers || !Object.keys(providers).length) return env;
  const o = Object.create(env);
  const vars: Record<Capability, string> = { llm: 'LLM_CHAIN', vision: 'VISION_CHAIN', speech: 'SPEECH_CHAIN', embed: 'EMBED_CHAIN' };
  for (const [cap, order] of Object.entries(providers)) if (order != null && vars[cap as Capability]) o[vars[cap as Capability]] = order;
  return o;
}

// --- Sign-in -------------------------------------------------------------------------------------------------------------------
export async function authRoutes(req: Request, env: PlatformEnv, url: URL): Promise<Response | null> {
  const p = url.pathname, mode = authMode(env);
  if (!p.startsWith('/api/auth/')) return null;
  if (mode !== 'oidc') return p === '/api/auth/logout' ? new Response(null, { status: 302, headers: { location: '/' } }) : J({ error: 'Sign-in is handled by ' + (mode === 'demo' ? 'the demo persona picker' : 'Cloudflare Access') }, 404);
  const problems = authProblems(env);
  if (problems.length) return J({ error: 'Sign-in is not configured', problems }, 503);
  if (p === '/api/auth/login') {
    const s = await oidcStart(env, url.origin, url.searchParams.get('return') || '/');
    return new Response(null, { status: 302, headers: { location: s.url, 'set-cookie': sessionCookie('kulfa_oidc', s.cookie, 600) } });
  }
  if (p === '/api/auth/callback') {
    try {
      const { claims, returnTo } = await oidcFinish(env, url.origin, url.searchParams, cookieOf(req, 'kulfa_oidc'));
      const text = (msg: string, status = 403) => new Response(msg, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      // The identity provider authenticates; the administrator's access list can invite, change or remove (S-4).
      const sb = tenantId(env), email = emailOf(claims), mapped = userFromClaims(env, claims);
      const acc = await accessFor(env.DB, sb, mapped?.id || ssoId(claims), email);
      if (acc && !acc.active) return text('Your Kulfa access was removed by the administrator.');
      const base = mapped || (acc?.role ? { id: ssoId(claims), name: String(claims.name || email || ''), role: acc.role, locations: acc.locations || [] } : null);
      const user = base ? applyAccess(base, acc) : null;
      if (!user) return text('Your account has no Kulfa role yet. Ask the administrator to invite you or to add your group to ROLE_MAP.');
      const mfa = hasMfa(claims), why = mfaProblem(env, user.role, claims);
      if (why) return text(why);
      if (!acc?.last_seen) { const full = overLimit(planOf(env), await usageOf(env.DB, sb, { locations: [], users: [] }), 'users'); if (full) return text(full); }
      // An accepted invitation becomes the person's own row (their company id), keeping the role the administrator chose.
      if (acc?.user_id.startsWith('INVITE:')) await env.DB.prepare("UPDATE user_access SET user_id = ?, source = 'invited' WHERE sb = ? AND user_id = ?").bind(user.id, sb, acc.user_id).run();
      await recordSignIn(env.DB, sb, user, email, mfa, new Date().toISOString());
      Object.assign(user, { email, mfa });
      const h = new Headers({ location: safeReturn(returnTo) });
      h.append('set-cookie', sessionCookie('kulfa_session', await sessionFor(env, user), 3600 * Number(env.SESSION_HOURS || 8)));
      h.append('set-cookie', sessionCookie('kulfa_oidc', '', 0));
      return new Response(null, { status: 302, headers: h });
    } catch (e: any) { return new Response(`Sign-in failed: ${String(e.message).slice(0, 200)}`, { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } }); }
  }
  if (p === '/api/auth/logout') {
    const cfg = await oidcConfig(env).catch(() => null);
    return new Response(null, { status: 302, headers: { location: cfg?.end_session_endpoint || '/', 'set-cookie': sessionCookie('kulfa_session', '', 0) } });
  }
  return J({ error: 'Not found' }, 404);
}

// --- Inbound hooks ---------------------------------------------------------------------------------------------------------------
const SYSTEM = (source: string): User => ({ id: `SYS-${source.toUpperCase()}`, name: `${source} integration`, role: 'admin', locations: ['*'] });
/** Machine-to-machine: POST /api/hooks/pos/sales and /api/hooks/invoices. Signed with HMAC; tenant data in pilot,
 *  or the demo sandbox named in x-kulfa-sandbox in the demo. */
export async function hookRoutes(req: Request, env: PlatformEnv, url: URL, load: (sb: { id: string; today: string }, from?: Data, opts?: { light?: boolean }) => Promise<Data>): Promise<Response | null> {
  const p = url.pathname;
  if (!p.startsWith('/api/hooks/')) return null;
  if (req.method !== 'POST') return J({ error: 'POST only' }, 405);
  const kind = p === '/api/hooks/pos/sales' ? 'pos' : p === '/api/hooks/pos/orders' ? 'orders' : p === '/api/hooks/invoices' ? 'invoices' : null;
  if (!kind) return J({ error: 'Not found' }, 404);
  const raw = await req.text();
  if (raw.length > 2_000_000) return J({ error: 'Body larger than 2 MB' }, 413);
  const why = await verifyBody(kind === 'invoices' ? env.HOOK_SECRET_INVOICES : env.HOOK_SECRET_POS, raw, req.headers.get('x-kulfa-signature'));
  if (why) return J({ error: why }, 401);
  let payload: any; try { payload = JSON.parse(raw); } catch { return J({ error: 'Body must be JSON' }, 400); }
  // POS deliveries only need the master data and the lock; e-invoices load fully (duplicate checks need the history).
  const target = await resolveSandbox(env, req, load, kind === 'pos');
  if (target && kind === 'orders') { const r = await processPosOrders(env.DB, target.id, target.d, payload?.orders); return J(r, r.errors?.length && !r.accepted ? 422 : 200); }
  if (!target) return J({ error: 'No target: in the demo, send x-kulfa-sandbox with a live sandbox id' }, 404);
  const r = kind === 'pos' ? await processPos(env.DB, target.id, target.d, payload?.lines, 'pos') : await processInvoice(env, target.id, target.d, payload, 'invoices');
  return J(r, r.errors?.length && !r.accepted ? 422 : 200);
}
async function resolveSandbox(env: PlatformEnv, req: Request, load: (sb: { id: string; today: string }, from?: Data, opts?: { light?: boolean }) => Promise<Data>, light = false) {
  if (dataSource(env) === 'tenant') { const sb = await tenantSandbox(env.DB, tenantId(env), todayKsa(env)); return { id: sb.id, d: await load(sb, tenantBase(await readMaster(env.DB, sb.id), sb.today), { light }) }; }
  const sb = await findSandbox(env.DB, req.headers.get('x-kulfa-sandbox'));
  return sb ? { id: sb.id, d: await load(sb, undefined, { light }) } : null;
}
/** Branch and kitchen orders entered in the POS become transfer requests (journey step 1): raw items from the warehouse,
 *  kitchen items from the central kitchen; orders after the 9 AM cut-off go to the next day's run unless urgent. */
export async function processPosOrders(db: D1Database, S: string, d: Data, orders: unknown) {
  const v = validatePosOrders(d, orders);
  if (v.errors.length) return { accepted: 0, duplicates: 0, late: 0, transfers: [], errors: v.errors.slice(0, 50) };
  const ids = v.ok.map((o) => o.external_id);
  const seen = new Set((await db.prepare(`SELECT external_id FROM hook_events WHERE sb = ? AND source = 'pos-orders' AND external_id IN (${ids.map(() => '?').join(',')})`).bind(S, ...ids).all<{ external_id: string }>()).results.map((r) => r.external_id));
  const fresh = v.ok.filter((o) => !seen.has(o.external_id));
  const wh = d.locations.find((l) => l.kind === 'warehouse')?.id, ck = d.locations.find((l) => l.kind === 'kitchen')?.id;
  const at = now(), stmts: D1PreparedStatement[] = [], made: { code: string; from: string; to: string; for_date: string; late: boolean; lines: number }[] = [];
  const existing = [...d.transfers];
  for (const o of fresh) {
    const bySource: Record<string, { item_id: string; qty: number }[]> = {};
    for (const l of o.lines) { const it = d.items.find((i) => i.id === l.item_id)!; const src = it.kind === 'prep' ? ck : wh; if (src && src !== o.location_id) (bySource[src] ||= []).push(l); }
    for (const [src, ls] of Object.entries(bySource)) {
      const t = { id: uid('TR'), code: receiptCode(existing), from_loc: src, to_loc: o.location_id, status: 'submitted' as const, requested_by: 'SYS-POS', created_at: at, sla_due: `${o.for_date}T12:00:00`, urgent: !!o.urgent,
        lines: ls.map((l) => ({ item_id: l.item_id, qty_requested: l.qty, qty_allocated: 0, qty_dispatched: 0, qty_received: 0, qty_damaged: 0 })) };
      existing.push(t as any);
      stmts.push(...putTransfer(db, S, t as any));
      made.push({ code: t.code, from: src, to: o.location_id, for_date: o.for_date, late: o.late, lines: ls.length });
    }
    stmts.push(db.prepare('INSERT INTO hook_events (sb, source, external_id, received_at, ref) VALUES (?,?,?,?,?)').bind(S, 'pos-orders', o.external_id, at, made.map((m) => m.code).join(',')));
  }
  if (fresh.length) stmts.push(audit(db, S, SYSTEM('pos'), 'pos_orders', 'transfer', made.map((m) => m.code).join(',').slice(0, 200), { orders: fresh.length, transfers: made.length, late: fresh.filter((o) => o.late).length }));
  if (stmts.length) await db.batch(stmts);
  return { accepted: fresh.length, duplicates: v.ok.length - fresh.length, late: fresh.filter((o) => o.late).length, transfers: made, errors: [] as string[],
    note: 'Orders after 09:00 are scheduled for the next day unless marked urgent; the warehouse approves and picks them as usual.' };
}

export async function processPos(db: D1Database, S: string, d: Data, lines: unknown, source: string) {
  const v = validatePos(lines, { locations: new Set(d.locations.filter((l) => l.kind === 'branch').map((l) => l.id)), menu: new Set(d.menu.map((m) => m.id)), lockedThrough: d.locked_through });
  if (v.errors.length) return { accepted: 0, duplicates: 0, errors: v.errors.slice(0, 50) };
  const seen = new Set<string>();
  for (let i = 0; i < v.ok.length; i += 90) {
    const chunk = v.ok.slice(i, i + 90).map((l) => l.external_id);
    const rows = (await db.prepare(`SELECT external_id FROM hook_events WHERE sb = ? AND source = ? AND external_id IN (${chunk.map(() => '?').join(',')})`).bind(S, source, ...chunk).all<{ external_id: string }>()).results;
    for (const r of rows) seen.add(r.external_id);
  }
  const fresh = v.ok.filter((l) => !seen.has(l.external_id) && !seen.has(`dup:${l.external_id}`) && (seen.add(`dup:${l.external_id}`), true));
  const imp = uid('IMP'), at = now(), stmts: D1PreparedStatement[] = [];
  for (const l of fresh) {
    // Lines with the same day/item/flag add up (a POS sends one line per order).
    stmts.push(db.prepare(`INSERT INTO sales_lines (sb, import_id, location_id, sale_date, menu_item_id, qty, gross, discount, vat, net, flag, gross_halalas, discount_halalas, vat_halalas, net_halalas) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (sb, location_id, sale_date, menu_item_id, flag) DO UPDATE SET qty = qty + excluded.qty, gross = gross + excluded.gross, discount = discount + excluded.discount, vat = vat + excluded.vat, net = net + excluded.net,
      gross_halalas = gross_halalas + excluded.gross_halalas, discount_halalas = discount_halalas + excluded.discount_halalas, vat_halalas = vat_halalas + excluded.vat_halalas, net_halalas = net_halalas + excluded.net_halalas`)
      .bind(S, imp, l.location_id, l.sale_date, l.menu_item_id, l.qty, l.gross, l.discount, l.vat, l.net, l.flag, halalas(l.gross), halalas(l.discount), halalas(l.vat), halalas(l.net)));
    stmts.push(db.prepare('INSERT INTO hook_events (sb, source, external_id, received_at, ref) VALUES (?,?,?,?,?)').bind(S, source, l.external_id, at, imp));
  }
  if (fresh.length) {
    const dates = fresh.map((l) => l.sale_date).sort();
    stmts.push(db.prepare('INSERT INTO pos_imports (sb, id, source, period_from, period_to, rows, imported_by, imported_at) VALUES (?,?,?,?,?,?,?,?)').bind(S, imp, `hook:${source}`, dates[0], dates[dates.length - 1], fresh.length, SYSTEM(source).id, at));
    stmts.push(audit(db, S, SYSTEM(source), 'pos_hook', 'pos_import', imp, { lines: fresh.length, duplicates: v.ok.length - fresh.length }));
    for (let i = 0; i < stmts.length; i += 400) await db.batch(stmts.slice(i, i + 400));
  }
  return { accepted: fresh.length, duplicates: v.ok.length - fresh.length, import_id: fresh.length ? imp : null, errors: [] as { row: number; error: string }[] };
}
export async function processInvoice(env: PlatformEnv, S: string, d: Data, payload: any, source: string) {
  const ext = String(payload?.external_id || '').slice(0, 80);
  if (!ext) return { accepted: 0, errors: [{ row: 0, error: 'external_id is required' }] };
  const location = String(payload?.location_id || '');
  if (!d.locations.some((l) => l.id === location)) return { accepted: 0, errors: [{ row: 0, error: `Unknown location_id ${location}` }] };
  const dup = await env.DB.prepare('SELECT ref FROM hook_events WHERE sb = ? AND source = ? AND external_id = ?').bind(S, source, ext).first<{ ref: string }>();
  if (dup) return { accepted: 0, duplicate: true, invoice_id: dup.ref, errors: [] };
  const ex: Extraction | null = typeof payload?.xml === 'string' ? parseUbl(payload.xml) : jsonInvoice(payload?.invoice);
  if (!ex) return { accepted: 0, errors: [{ row: 0, error: 'Send "xml" (ZATCA UBL 2.1) or "invoice" (structured JSON)' }] };
  const at = now(), docId = uid('DOC'), sys = SYSTEM(source);
  const raw = typeof payload.xml === 'string' ? payload.xml : JSON.stringify(payload.invoice);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const inv = buildInvoice(d, ex, { id: uid('INV'), location, by: sys.id, at, document_id: docId, doc_hash: hash });
  (inv as any).extraction = ex; inv.adapter = ex.adapter as any;
  d.invoices.push(inv); inv.flags = validate(d, inv).map((c) => c.code);
  const b64 = btoa(unescape(encodeURIComponent(raw)));
  await env.DB.batch([
    env.DB.prepare('INSERT INTO documents (sb, id, hash, name, mime, size, data, sample, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, docId, hash, `${ext}.${payload.xml ? 'xml' : 'json'}`, payload.xml ? 'application/xml' : 'application/json', raw.length, b64, null, sys.id, at),
    ...putInvoice(env.DB, S, inv), env.DB.prepare('INSERT INTO hook_events (sb, source, external_id, received_at, ref) VALUES (?,?,?,?,?)').bind(S, source, ext, at, inv.id),
    audit(env.DB, S, sys, 'invoice_received', 'invoice', inv.id, { adapter: ex.adapter, external_id: ext, checks: inv.flags })]);
  return { accepted: 1, invoice_id: inv.id, status: inv.status, checks: inv.flags, errors: [] };
}

// --- Platform screen -------------------------------------------------------------------------------------------------------------
export interface Ctx { req: Request; env: PlatformEnv; url: URL; db: D1Database; S: string; d: Data; user: User; waitUntil: (p: Promise<unknown>) => void; body: () => Promise<any> }
const SAMPLE_UBL = (d: Data) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>ZT-${Math.floor(Math.random() * 90000 + 10000)}</cbc:ID><cbc:IssueDate>${d.today}</cbc:IssueDate>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>${d.suppliers.find((s) => s.id === 'S-DAIRY')?.name_en || d.suppliers[0]?.name_en || 'Supplier'}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="SAR">57.60</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="SAR">384.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="SAR">441.60</cbc:TaxInclusiveAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="KGM">10</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="SAR">384.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>CHEDDAR SLICES 1KG</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="SAR">38.40</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;

const aiLimitText = (env: PlatformEnv, d: Data, used: number) => {
  const l = limitsFor(env, d.policy);
  return `${used} calls today across the deployment; this company: ${l.daily_calls} calls a day, ` + (l.monthly_usd == null ? 'no monthly budget' : `USD ${l.monthly_usd} a month`);
};

export async function platformRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, db, S, d, user } = c, p = url.pathname, M = req.method;
  const admin = () => { if (!can(user, 'policy_edit')) throw new Denied('Only the cost controller or an administrator can change platform settings.'); };
  if (p === '/api/platform' && M === 'GET') {
    if (!can(user, 'view_group') && !can(user, 'policy_edit')) throw new Denied('Platform settings are for the executive, cost controller and administrator.');
    return J(await report(c));
  }
  if (p === '/api/platform/pricing' && M === 'GET') {
    if (!can(user, 'view_group') && !can(user, 'policy_edit')) throw new Denied('Platform settings are for the executive, cost controller and administrator.');
    return J({ checked: '2026-11-22', workloads: WORKLOADS, tokens: TOKENS,
      components: COMPONENTS.map((c) => ({ id: c.id, name: c.name, what: c.what, pick: c.pick, options: c.options.map((o) => ({ id: o.id, name: o.name, price: o.price, residency: o.residency, basis: o.basis, source: o.source, note: o.note, config: o.config || '', cost: { pilot: o.cost(WORKLOADS.pilot), production: o.cost(WORKLOADS.production) } })) })),
      scenarios: { pilot: estimate(picks('pilot'), WORKLOADS.pilot), production: estimate(picks('production'), WORKLOADS.production), ksa: estimate(picks('ksa'), WORKLOADS.production) } });
  }
  if (p === '/api/platform/providers' && M === 'POST') {
    admin();
    const b = await c.body(), cap = b.capability as Capability, order: string[] | null = b.chain === null ? null : Array.isArray(b.chain) ? b.chain.map(String) : [];
    if (!['llm', 'vision', 'speech', 'embed'].includes(cap)) return J({ error: 'Unknown capability' }, 400);
    if (order && order.some((id) => !CATALOG.some((x) => x.id === id && x.caps.includes(cap)))) return J({ error: 'A provider in the list cannot do this capability' }, 400);
    if (order && order.some((id) => !configured(env, id))) return J({ error: 'Only providers configured on this deployment can be put in the chain' }, 400);
    const next: Policy = structuredClone(d.policy); next.providers = { ...(next.providers || {}) };
    if (order === null) delete next.providers[cap]; else next.providers[cap] = order.length ? order.join(',') : 'none';
    await db.batch([db.prepare('INSERT OR REPLACE INTO settings (sb, key, value) VALUES (?,?,?)').bind(S, 'policy', JSON.stringify(next)), audit(db, S, user, 'providers_changed', 'settings', cap, { before: d.policy.providers?.[cap] ?? null, after: next.providers[cap] ?? null })]);
    return J({ ok: true, providers: next.providers });
  }
  const testM = p.match(/^\/api\/platform\/test\/(llm|vision|speech|embed)$/);
  if (testM && M === 'POST') {
    admin();
    if (!(await aiAllowed(db, env, S, d.policy))) return J({ ok: false, detail: 'The daily AI cap is reached; the rules keep working.' });
    return J(await probe(env, testM[1] as Capability));
  }
  if (p === '/api/platform/ai-usage' && M === 'GET') {
    if (!can(user, 'view_group') && !can(user, 'policy_edit')) throw new Denied('Platform settings are for the executive, cost controller and administrator.');
    return J(await usageReport(db, env, S, d.policy));
  }
  if (p === '/api/platform/ai-limits' && M === 'POST') {
    admin();
    const b = await c.body(), dc = Number(b.daily_calls), mu = b.monthly_usd === null || b.monthly_usd === '' ? null : Number(b.monthly_usd);
    if (!Number.isInteger(dc) || dc < 0 || dc > 100_000) return J({ error: 'Daily calls must be a whole number from 0 to 100,000' }, 400);
    if (mu !== null && (!Number.isFinite(mu) || mu < 0 || mu > 1_000_000)) return J({ error: 'Monthly budget must be from 0 to 1,000,000 USD, or empty for no budget' }, 400);
    const next: Policy = structuredClone(d.policy); next.ai_limits = { daily_calls: dc, monthly_usd: mu };
    await db.batch([db.prepare('INSERT OR REPLACE INTO settings (sb, key, value) VALUES (?,?,?)').bind(S, 'policy', JSON.stringify(next)), audit(db, S, user, 'ai_limits_changed', 'settings', 'ai_limits', next.ai_limits)]);
    return J({ ok: true, limits: limitsFor(env, next) });
  }
  if (p === '/api/platform/event-test' && M === 'POST') {
    admin();
    const r = await emit(env, 'test.ping', { summary: 'Kulfa test event', summary_ar: 'رسالة اختبار من كلفة', by: user.id }, S);
    return J({ results: r, configured: channels(env) });
  }
  const htM = p.match(/^\/api\/platform\/hook-test\/(pos|invoices)$/);
  if (htM && M === 'POST') {
    admin();
    // Runs the real hook path (signature check, validation, de-duplication) against this sandbox with a sample payload.
    const secret = (htM[1] === 'pos' ? env.HOOK_SECRET_POS : env.HOOK_SECRET_INVOICES) || (appEnv(env) === 'demo' ? 'demo-only-secret' : '');
    if (!secret) return J({ error: 'Set the hook secret first' }, 400);
    const branch = d.locations.find((l) => l.kind === 'branch'), dish = d.menu[0];
    const payload = htM[1] === 'pos'
      ? { lines: [{ external_id: `TEST-${Date.now()}`, sale_date: d.period_to, location_id: branch?.id, menu_item_id: dish?.id, qty: 2, gross: 2 * (dish?.price || 30), discount: 0, vat: 0, net: 2 * (dish?.price || 30), flag: 'normal' }] }
      : { external_id: `TEST-${Date.now()}`, location_id: d.locations.find((l) => l.kind === 'warehouse')?.id || branch?.id, xml: SAMPLE_UBL(d) };
    const raw = JSON.stringify(payload), sig = await signBody(secret, raw), why = await verifyBody(secret, raw, sig);
    if (why) return J({ error: why }, 401);
    const r = htM[1] === 'pos' ? await processPos(db, S, d, payload.lines, 'pos') : await processInvoice(env, S, d, payload, 'invoices');
    return J({ ...r, signed_with: htM[1] === 'pos' ? (env.HOOK_SECRET_POS ? 'HOOK_SECRET_POS' : 'demo secret') : (env.HOOK_SECRET_INVOICES ? 'HOOK_SECRET_INVOICES' : 'demo secret'), payload });
  }
  if (p === '/api/export/journal.csv') {
    require(user, 'view_group');
    const runs = d.locations.filter((l) => l.kind === 'branch' || l.kind === 'kitchen').map((l) => { const r = costRun(d, l.id); // Only branches sell: the kitchen's recipe usage is internal (it reaches cost of sales through the branches), so the
      // kitchen posts its waste and yield loss only. This keeps the group journal free of double counting.
      return { location: l.id, period_to: r.period_to, theo: l.kind === 'branch' ? r.totals.theo_value : 0, waste: r.totals.waste_value, unexplained: r.totals.unexplained_value, engine: `kulfa-cost ${r.engine_version}` }; });
    const rows = journal(runs, (d.policy as any).gl || {});
    const esc = (s: unknown) => { const x = String(s ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
    const csv = ['date,location,account,debit,credit,memo,source', ...rows.map((r) => [r.date, r.location, r.account, r.debit.toFixed(2), r.credit.toFixed(2), r.memo, r.source].map(esc).join(','))].join('\n');
    return new Response(`# Kulfa journal ${d.period_from} to ${d.period_to}. GL codes: Settings → policy (placeholders until finance maps them).\n${csv}\n`, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="journal-${d.period_to}.csv"` } });
  }
  if (p.startsWith('/api/templates/')) {
    const f = p.slice('/api/templates/'.length);
    if (!TEMPLATES[f]) return J({ error: 'No such template' }, 404);
    return new Response(TEMPLATES[f] + '\n', { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${f}"` } });
  }
  if (p === '/api/import/master' && M === 'POST') {
    admin();
    const b = await c.body(), kind = b.kind as ImportKind;
    if (!IMPORT_KINDS.includes(kind)) return J({ error: 'Unknown import kind' }, 400);
    const tenant = dataSource(env) === 'tenant';
    const master: Master = tenant ? await readMaster(db, S) : demoMaster(d);
    const v = validateImport(kind, String(b.csv || ''), master);
    if (!b.commit || v.errors.length) return J({ kind, valid: v.rows.length, errors: v.errors.slice(0, 100), committed: false, preview: v.rows.slice(0, 5) });
    if (!tenant) return J({ kind, valid: v.rows.length, errors: [], committed: false, note: 'Validated against the demo data. Committing is available when DATA_SOURCE=tenant (pilot).' });
    const lim = planOf(env).locations;
    if (kind === 'locations' && lim != null && v.rows.length > lim) return J({ kind, valid: v.rows.length, errors: [{ row: 0, error: `The ${planOf(env).en} plan allows ${lim} locations; this file has ${v.rows.length}. Ask your provider to change the plan.` }], committed: false }, 429);
    await db.batch([writeMaster(db, S, kind, v.rows, user.id), audit(db, S, user, 'master_imported', 'import', kind, { rows: v.rows.length })]);
    return J({ kind, valid: v.rows.length, errors: [], committed: true });
  }
  return null;
}
/** The demo data seen as master data, so imports can be validated (references checked) in the demo too. */
function demoMaster(d: Data): Master {
  return { locations: d.locations.map((l) => ({ location_id: l.id })), suppliers: d.suppliers.map((s) => ({ supplier_id: s.id })), items: d.items.map((i) => ({ item_id: i.id })), menu: d.menu.map((m) => ({ menu_item_id: m.id })) };
}

// --- Readiness -------------------------------------------------------------------------------------------------------------------
type Status = 'done' | 'partial' | 'todo' | 'manual';
interface Check { id: string; area: string; title: string; status: Status; detail: string; how: string }
async function report(c: Ctx) {
  const { env, db, S, d } = c, mode = authMode(env), src = dataSource(env);
  const caps = (['llm', 'vision', 'speech', 'embed'] as Capability[]).map((cap) => capabilityReport(env, cap));
  const hookCounts = Object.fromEntries((await db.prepare('SELECT source, COUNT(*) AS n, MAX(received_at) AS last FROM hook_events WHERE sb = ? GROUP BY source').bind(S).all<any>()).results.map((r) => [r.source, { n: r.n, last: r.last }]));
  const usage = await db.prepare('SELECT calls FROM ai_usage WHERE day = ?').bind(new Date().toISOString().slice(0, 10)).first<{ calls: number }>().catch(() => null);
  const outbox = await db.prepare('SELECT COUNT(*) AS pending, MIN(created_at) AS oldest FROM outbox_events WHERE sb = ? AND delivered_at IS NULL').bind(S).first<{ pending: number; oldest: string | null }>().catch(() => null);
  const master = src === 'tenant' ? await readMaster(db, S) : null, gaps = master ? masterGaps(master) : null;
  let roleCount = 0; try { roleCount = Object.keys(roleMap(env)).length; } catch { /* reported by authProblems */ }
  const llm = caps[0], active = llm.providers.find((x) => x.id === llm.active), inKingdom = active?.residency === 'Saudi Arabia';
  const P = d.policy, branches = d.locations.filter((l) => l.kind === 'branch');
  const ch = channels(env), problems = authProblems(env);
  const checks: Check[] = [
    { id: 'hosting', area: 'Infrastructure', title: 'Deployed outside demo mode', status: appEnv(env) === 'demo' ? 'todo' : 'done', detail: `APP_ENV=${appEnv(env)} · release ${env.RELEASE || 'not set'}`, how: 'Deploy with the pilot/production environment (docs/DEPLOYMENT.md); set APP_ENV and RELEASE.' },
    { id: 'residency', area: 'Infrastructure', title: 'Hosting and data in the Kingdom', status: 'manual', detail: 'Decided per the client’s PDPL assessment; the code runs on Cloudflare (demo) or any container host.', how: 'Pick the hosting option in docs/INFRASTRUCTURE_AND_PRICING.md; record the PDPL transfer assessment.' },
    { id: 'signin', area: 'Security', title: 'Company sign-in (SSO)', status: mode === 'demo' ? 'todo' : problems.length ? 'partial' : 'done', detail: mode === 'demo' ? 'Demo persona picker: anyone can choose a role' : problems.length ? problems.join('; ') : `${mode === 'oidc' ? 'OpenID Connect' : 'Cloudflare Access'} · ${roleCount} group mapping(s)`, how: 'Set AUTH_MODE=oidc (Entra ID, Okta, Google, Keycloak) or cf-access, SESSION_SECRET and ROLE_MAP.' },
    { id: 'mfa', area: 'Security', title: 'Multi-factor sign-in enforced', status: mode === 'demo' ? 'todo' : 'manual', detail: 'Enforced in the identity provider (conditional access), not in the app.', how: 'Require MFA for the Kulfa app registration in Entra ID / Okta.' },
    { id: 'data', area: 'Data', title: 'Real master data loaded', status: src === 'seed' ? 'todo' : gaps!.length ? 'partial' : 'done', detail: src === 'seed' ? 'Fictional demo dataset' : gaps!.length ? gaps!.join('; ') : 'All master files imported', how: 'Set DATA_SOURCE=tenant and import the CSV templates on this screen (dry run first).' },
    { id: 'pos', area: 'Integrations', title: 'POS sales feed', status: hookCounts.pos ? 'done' : env.HOOK_SECRET_POS ? 'partial' : 'todo', detail: hookCounts.pos ? `${hookCounts.pos.n} line(s) received, last ${hookCounts.pos.last}` : env.HOOK_SECRET_POS ? 'Secret set; nothing received yet' : 'Not configured (CSV upload still works)', how: 'Set HOOK_SECRET_POS; the POS or a middleware posts signed sales lines to /api/hooks/pos/sales.' },
    { id: 'einvoice', area: 'Integrations', title: 'Supplier e-invoices (ZATCA XML)', status: hookCounts.invoices ? 'done' : env.HOOK_SECRET_INVOICES ? 'partial' : 'todo', detail: hookCounts.invoices ? `${hookCounts.invoices.n} invoice(s) received` : env.HOOK_SECRET_INVOICES ? 'Secret set; nothing received yet' : 'Not configured (photo and manual entry still work)', how: 'Set HOOK_SECRET_INVOICES; suppliers or the ERP post UBL 2.1 XML to /api/hooks/invoices.' },
    { id: 'events', area: 'Integrations', title: 'Outbound events (ERP / automation)', status: ch.webhook ? (ch.webhook_signed ? 'done' : 'partial') : 'todo', detail: ch.webhook ? `Webhook set${ch.webhook_signed ? ', signed' : ', not signed'}` : 'Not configured', how: 'Set EVENTS_WEBHOOK_URL and EVENTS_WEBHOOK_SECRET.' },
    { id: 'notify', area: 'Integrations', title: 'WhatsApp notifications', status: ch.whatsapp ? 'done' : 'todo', detail: ch.whatsapp ? 'WhatsApp Business template configured' : 'Not configured (in-app inbox only)', how: 'Set WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_TEMPLATE (approved utility template), WHATSAPP_RECIPIENTS.' },
    { id: 'gl', area: 'Integrations', title: 'Accounting journal mapped to GL codes', status: (P as any).gl && Object.keys((P as any).gl).length ? 'done' : 'todo', detail: (P as any).gl ? 'GL codes set' : `Placeholders (${Object.values(DEFAULT_GL).slice(0, 2).join(', ')}…)`, how: 'Finance maps the GL codes; export /api/export/journal.csv into the accounting system.' },
    { id: 'ai', area: 'AI', title: 'AI provider chosen and tested', status: llm.active ? (inKingdom ? 'done' : 'partial') : 'partial', detail: llm.active ? `${active?.label} (${active?.model}) · data processed in: ${active?.residency}` : 'Rules only: every feature still works without a model', how: 'Choose the providers per capability below; for in-Kingdom processing use an OpenAI-compatible endpoint hosted in KSA (COMPAT_*).' },
    { id: 'aicap', area: 'AI', title: 'AI limits per company', status: (d.policy.ai_limits?.monthly_usd != null || env.AI_TENANT_MONTHLY_USD) ? 'done' : 'partial', detail: aiLimitText(env, d, usage?.calls ?? 0), how: 'Set the monthly budget on Platform → AI usage (or AI_TENANT_MONTHLY_USD). Above a limit, the rules answer.' },
    { id: 'policy', area: 'Client decisions', title: 'Accounting policies confirmed', status: P.vat_confirmed && branches.every((b) => P.fixed_costs[b.id] != null) ? 'done' : 'partial', detail: [P.vat_confirmed ? 'VAT rule confirmed' : 'VAT rule not confirmed', `${branches.filter((b) => P.fixed_costs[b.id] != null).length}/${branches.length} branches with fixed costs`].join(' · '), how: 'Settings & policy: VAT, valuation, staff meals, refunds, targets, fixed costs.' },
    { id: 'monitoring', area: 'Operations', title: 'Error monitoring', status: env.SENTRY_DSN ? 'done' : 'todo', detail: env.SENTRY_DSN ? 'Errors reported to Sentry' : 'Logs only (structured JSON in the platform logs)', how: 'Set SENTRY_DSN; uptime check on /api/ready.' },
    { id: 'outbox', area: 'Operations', title: 'Outbound delivery queue', status: (outbox?.pending || 0) === 0 ? 'done' : 'partial', detail: `${outbox?.pending || 0} pending event(s)${outbox?.oldest ? ` · oldest ${outbox.oldest}` : ''}`, how: 'The five-minute schedule retries failures. Alert when the oldest event exceeds 15 minutes.' },
    { id: 'uploads', area: 'Security', title: 'Document malware scanning', status: env.MALWARE_SCAN_URL ? 'done' : appEnv(env) === 'demo' ? 'partial' : 'todo', detail: env.MALWARE_SCAN_URL ? 'Uploads are scanned before storage' : 'Magic-byte validation only; production uploads are blocked until a scanner is configured', how: 'Set MALWARE_SCAN_URL and MALWARE_SCAN_SECRET to a private scanner endpoint returning {"clean":true}.' },
    { id: 'backups', area: 'Operations', title: 'Backups and restore drill', status: 'manual', detail: 'D1 Time Travel (30 days) on the paid plan, plus a nightly export (scripts/backup.sh).', how: 'Schedule scripts/backup.sh; run a restore drill before go-live (docs/RUNBOOK.md).' },
    { id: 'security', area: 'Security', title: 'Security review and penetration test', status: 'manual', detail: 'Not done yet.', how: 'Third-party test before go-live; fix findings; re-test (docs/SECURITY.md).' },
    { id: 'load', area: 'Operations', title: 'Load test at pilot volume', status: 'manual', detail: 'Not done yet.', how: 'Replay a month of real POS lines through /api/hooks/pos/sales and check the morning run (docs/RUNBOOK.md).' },
  ];
  const score = Math.round((checks.filter((x) => x.status === 'done').length + checks.filter((x) => x.status === 'partial').length * 0.5) / checks.length * 100);
  return {
    app_env: appEnv(env), auth_mode: mode, data_source: src, release: env.RELEASE || null, score, checks, capabilities: caps, overrides: d.policy.providers || {},
    ai: { cap: Number(env.AI_DAILY_CAP || 150), used_today: usage?.calls ?? 0 },
    integrations: {
      channels: ch, events: EVENT_TYPES, hooks: hookCounts,
      endpoints: [
        { id: 'pos', method: 'POST', path: '/api/hooks/pos/sales', auth: 'HMAC signature (HOOK_SECRET_POS)', configured: !!env.HOOK_SECRET_POS },
        { id: 'invoices', method: 'POST', path: '/api/hooks/invoices', auth: 'HMAC signature (HOOK_SECRET_INVOICES)', configured: !!env.HOOK_SECRET_INVOICES },
        { id: 'journal', method: 'GET', path: '/api/export/journal.csv', auth: 'Signed-in finance user', configured: true },
        { id: 'cost', method: 'GET', path: '/api/export/cost.csv?loc=B1', auth: 'Signed-in user', configured: true },
        { id: 'ready', method: 'GET', path: '/api/ready', auth: 'Public (uptime checks)', configured: true },
      ],
    },
    imports: { kinds: IMPORT_KINDS, can_commit: src === 'tenant', master: master ? Object.fromEntries(IMPORT_KINDS.map((k) => [k, (master as any)[k]?.length || 0])) : null, gaps },
    storage: { documents: env.DOCS ? 'R2 bucket' : 'D1 (fine for the demo and a small pilot)' },
  };
}
