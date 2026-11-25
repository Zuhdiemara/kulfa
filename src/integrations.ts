// Integration hooks. Everything the client's other systems need to plug in, behind small, documented contracts:
//   inbound  POST /api/hooks/pos/sales      sales lines from the POS (Foodics, Marn, Square… or a middleware)
//            POST /api/hooks/invoices       supplier e-invoices (ZATCA UBL 2.1 XML) or structured invoice JSON
//   outbound events to a webhook (ERP, Make/n8n, Teams…) and WhatsApp Business notifications
//   exports  GET /api/export/journal.csv   cost-of-sales / waste / count-adjustment journal for the accounting system
//   errors   Sentry (or any Sentry-compatible collector) when SENTRY_DSN is set
// Inbound requests are signed: header `x-kulfa-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`,
// rejected if older than 5 minutes (replay) and de-duplicated by an idempotency key.
import type { Extraction } from './invoice.ts';

export interface HooksEnv {
  HOOK_SECRET_POS?: string; HOOK_SECRET_INVOICES?: string;
  /** POS connector: where approved purchases and counts go (the client's POS API or a relay), and its signing secret. */
  POS_SYNC_URL?: string; POS_SYNC_SECRET?: string;
  EVENTS_WEBHOOK_URL?: string; EVENTS_WEBHOOK_SECRET?: string; EVENTS?: string;
  WHATSAPP_TOKEN?: string; WHATSAPP_PHONE_ID?: string; WHATSAPP_TEMPLATE?: string; WHATSAPP_LANG?: string; WHATSAPP_RECIPIENTS?: string;
  SENTRY_DSN?: string; RELEASE?: string;
  FETCH?: typeof fetch;
}
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function hmac(secret: string, msg: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
/** Signature header for a body (used for outbound events, and by clients/tests to call inbound hooks). */
export async function signBody(secret: string, raw: string, t = Math.floor(Date.now() / 1000)) { return `t=${t},v1=${await hmac(secret, `${t}.${raw}`)}`; }
/** Constant-time check of an inbound signature. Returns a reason when it fails. */
export async function verifyBody(secret: string | undefined, raw: string, header: string | null, now = Math.floor(Date.now() / 1000)): Promise<string | null> {
  if (!secret) return 'This hook is not configured (no secret set).';
  const parts = Object.fromEntries((header || '').split(',').map((p) => p.trim().split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || !parts.v1) return 'Missing x-kulfa-signature header.';
  if (Math.abs(now - t) > 300) return 'Signature timestamp is too old or in the future.';
  const want = await hmac(secret, `${t}.${raw}`);
  if (want.length !== parts.v1.length) return 'Bad signature.';
  let diff = 0; for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ parts.v1.charCodeAt(i);
  return diff ? 'Bad signature.' : null;
}

// --- POS sales --------------------------------------------------------------------------------------------------------------
export interface PosLine { external_id: string; sale_date: string; location_id: string; menu_item_id: string; qty: number; gross: number; discount?: number; vat?: number; net: number; flag?: 'normal' | 'staff_meal' | 'comp' | 'refund' }
/** Validates POS lines against the known branches and menu. Returns the good lines and row errors (nothing is partially trusted). */
export function validatePos(lines: unknown, known: { locations: Set<string>; menu: Set<string>; lockedThrough?: string | null }) {
  const ok: PosLine[] = [], errors: { row: number; error: string }[] = [];
  if (!Array.isArray(lines)) return { ok, errors: [{ row: 0, error: 'Body must be {"lines": [...]}' }] };
  if (lines.length > 5000) return { ok, errors: [{ row: 0, error: 'At most 5,000 lines per call' }] };
  lines.forEach((l: any, i) => {
    const e = (m: string) => errors.push({ row: i + 1, error: m });
    if (!l || typeof l !== 'object') return e('Not an object');
    if (!l.external_id) return e('external_id is required (used to ignore repeats)');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(l.sale_date))) return e('sale_date must be YYYY-MM-DD');
    if (known.lockedThrough && String(l.sale_date) <= known.lockedThrough) return e(`sale_date ${l.sale_date} is in a closed period (closed through ${known.lockedThrough}); finance must reopen it first`);
    if (!known.locations.has(l.location_id)) return e(`Unknown location_id ${l.location_id}`);
    if (!known.menu.has(l.menu_item_id)) return e(`Unknown menu_item_id ${l.menu_item_id}: map it in the POS menu mapping first`);
    for (const k of ['qty', 'gross', 'net'] as const) if (typeof l[k] !== 'number' || !isFinite(l[k])) return e(`${k} must be a number`);
    if (l.flag && !['normal', 'staff_meal', 'comp', 'refund'].includes(l.flag)) return e('flag must be normal, staff_meal, comp or refund');
    ok.push({ external_id: String(l.external_id).slice(0, 80), sale_date: l.sale_date, location_id: l.location_id, menu_item_id: l.menu_item_id, qty: l.qty, gross: l.gross, discount: Number(l.discount || 0), vat: Number(l.vat || 0), net: l.net, flag: l.flag || 'normal' });
  });
  return { ok, errors };
}

// --- ZATCA e-invoices (UBL 2.1) ------------------------------------------------------------------------------------------------
const tag = (xml: string, path: string[]): string | null => {
  let cur = xml;
  for (const t of path) { const m = cur.match(new RegExp(`<(?:\\w+:)?${t}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${t}>`)); if (!m) return null; cur = m[1]; }
  return cur.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
};
const all = (xml: string, t: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${t}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${t}>`, 'g'))].map((m) => m[1]);
const num = (s: string | null) => (s == null || s === '' || !isFinite(Number(s)) ? null : Number(s));
const unitAttr = (xml: string) => xml.match(/<(?:\w+:)?InvoicedQuantity\b[^>]*unitCode="([^"]+)"/)?.[1] ?? null;
/** Reads a ZATCA (FATOORA) UBL 2.1 invoice into the same extraction the review screen uses. Structured data → high confidence;
 *  missing fields stay empty for a person to fill. The XML is untrusted: no entities are expanded, nothing is executed. */
export function parseUbl(xml: string): Extraction | null {
  if (!/<(?:\w+:)?Invoice\b/.test(xml) || xml.length > 2_000_000 || /<!ENTITY/i.test(xml)) return null;
  const F = <T,>(v: T | null, c = 0.99) => ({ value: v, confidence: v == null ? 0 : c });
  const supplier = tag(xml, ['AccountingSupplierParty', 'Party', 'PartyLegalEntity', 'RegistrationName']) || tag(xml, ['AccountingSupplierParty', 'Party', 'PartyName', 'Name']);
  const lines = all(xml, 'InvoiceLine').slice(0, 200).map((l) => {
    const qty = num(tag(l, ['InvoicedQuantity'])), total = num(tag(l, ['LineExtensionAmount'])), price = num(tag(l, ['Price', 'PriceAmount']));
    return { desc: F(tag(l, ['Item', 'Name'])), qty: F(qty), unit: F(unitAttr(l)), unit_price: F(price ?? (qty && total != null ? Math.round((total / qty) * 100) / 100 : null)), line_total: F(total) };
  });
  return { adapter: 'zatca' as any, model: 'UBL 2.1', note: 'Read from the supplier’s ZATCA e-invoice (structured data, no AI).',
    supplier_name: F(supplier), invoice_no: F(tag(xml, ['ID'])), invoice_date: F(tag(xml, ['IssueDate'])),
    subtotal: F(num(tag(xml, ['LegalMonetaryTotal', 'TaxExclusiveAmount']))), vat: F(num(tag(xml, ['TaxTotal', 'TaxAmount']))), total: F(num(tag(xml, ['LegalMonetaryTotal', 'TaxInclusiveAmount']))), lines };
}
/** Structured invoice JSON (from an ERP or a supplier portal) into the same extraction shape. */
export function jsonInvoice(j: any): Extraction | null {
  if (!j || !Array.isArray(j.lines)) return null;
  const F = <T,>(v: T | null | undefined, c = 0.97) => ({ value: v ?? null, confidence: v == null ? 0 : c });
  return { adapter: 'api' as any, model: 'structured', note: 'Received from an integrated system (structured data, no AI).', supplier_name: F(j.supplier_name), invoice_no: F(j.invoice_no), invoice_date: F(j.invoice_date),
    subtotal: F(j.subtotal), vat: F(j.vat), total: F(j.total), lines: j.lines.slice(0, 200).map((l: any) => ({ desc: F(l.desc), qty: F(l.qty), unit: F(l.unit), unit_price: F(l.unit_price), line_total: F(l.line_total) })) };
}

// --- Outbound events -------------------------------------------------------------------------------------------------------------
export const EVENT_TYPES = ['invoice.approved', 'transfer.received', 'alert.created', 'autopilot.ready', 'policy.changed', 'period.closed', 'period.reopened', 'po.sent', 'po.confirmed', 'po.declined', 'po.received', 'ops.alert', 'test.ping', 'pos.purchase', 'pos.stock_count'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
const wanted = (env: HooksEnv, type: string) => !env.EVENTS || env.EVENTS.split(',').map((x) => x.trim()).includes(type);
/** Sends an event to every configured channel. Never throws; returns what happened per channel (for the test button and logs). */
export async function emit(env: HooksEnv, type: EventType, data: Record<string, unknown>, tenant = 'demo') {
  const out: { channel: string; ok: boolean; status?: number | string }[] = [], f = env.FETCH || fetch;
  if (!wanted(env, type)) return out;
  const event = { id: crypto.randomUUID(), type, tenant, at: new Date().toISOString(), data };
  // POS documents go only to the POS connector (src/posconnector.ts): the client's POS, or the simulated POS in the demo.
  if (type.startsWith('pos.')) {
    if (!env.POS_SYNC_URL) { out.push({ channel: 'pos-simulated', ok: true, status: 'simulated' }); return out; }
    const raw = JSON.stringify(event), headers: Record<string, string> = { 'content-type': 'application/json', 'x-kulfa-event': type };
    if (env.POS_SYNC_SECRET) headers['x-kulfa-signature'] = await signBody(env.POS_SYNC_SECRET, raw);
    const res = await f(env.POS_SYNC_URL, { method: 'POST', headers, body: raw }).catch(() => null);
    out.push({ channel: 'pos', ok: !!res?.ok, status: res?.status ?? 'network' });
    if (!res?.ok) console.error(JSON.stringify({ at: 'emit', type, results: out }));
    return out;
  }
  if (env.EVENTS_WEBHOOK_URL) {
    const raw = JSON.stringify(event);
    const headers: Record<string, string> = { 'content-type': 'application/json', 'x-kulfa-event': type };
    if (env.EVENTS_WEBHOOK_SECRET) headers['x-kulfa-signature'] = await signBody(env.EVENTS_WEBHOOK_SECRET, raw);
    const res = await f(env.EVENTS_WEBHOOK_URL, { method: 'POST', headers, body: raw }).catch(() => null);
    out.push({ channel: 'webhook', ok: !!res?.ok, status: res?.status ?? 'network' });
  }
  const to = recipients(env, type);
  if (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID && env.WHATSAPP_TEMPLATE && to.length) {
    for (const phone of to.slice(0, 20)) {
      const res = await f(`https://graph.facebook.com/v21.0/${env.WHATSAPP_PHONE_ID}/messages`, { method: 'POST', headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: phone, type: 'template', template: { name: env.WHATSAPP_TEMPLATE, language: { code: env.WHATSAPP_LANG || 'ar' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: String(data.summary_ar || data.summary || type).slice(0, 900) }] }] } }) }).catch(() => null);
      out.push({ channel: 'whatsapp', ok: !!res?.ok, status: res?.status ?? 'network' });
    }
  }
  if (out.some((o) => !o.ok)) console.error(JSON.stringify({ at: 'emit', type, results: out }));
  return out;
}
/** Delivers committed outbox events. Failures stay pending with exponential backoff; callers may safely retry. */
export async function drainOutbox(db: D1Database, env: HooksEnv, limit = 50) {
  const now = new Date().toISOString();
  const rows = (await db.prepare('SELECT * FROM outbox_events WHERE delivered_at IS NULL AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at LIMIT ?').bind(now, limit).all<any>()).results;
  let delivered = 0;
  for (const row of rows) {
    let results: Awaited<ReturnType<typeof emit>> = [];
    try { results = await emit(env, row.type as EventType, JSON.parse(row.payload), row.sb); } catch { /* retained for retry */ }
    if (!results.length || results.every((x) => x.ok)) {
      await db.prepare('UPDATE outbox_events SET delivered_at = ?, last_error = NULL WHERE sb = ? AND id = ? AND delivered_at IS NULL').bind(new Date().toISOString(), row.sb, row.id).run();
      delivered++;
    } else {
      const attempts = Number(row.attempts || 0) + 1, delay = Math.min(86_400_000, 30_000 * 2 ** Math.min(attempts - 1, 11));
      await db.prepare('UPDATE outbox_events SET attempts = ?, next_attempt_at = ?, last_error = ? WHERE sb = ? AND id = ? AND delivered_at IS NULL')
        .bind(attempts, new Date(Date.now() + delay).toISOString(), JSON.stringify(results).slice(0, 1000), row.sb, row.id).run();
    }
  }
  return { attempted: rows.length, delivered };
}
/** WHATSAPP_RECIPIENTS JSON: { "<event type or *>": ["9665xxxxxxxx", …] } — utility templates only, approved in Meta Business Manager. */
function recipients(env: HooksEnv, type: string): string[] {
  try { const m = JSON.parse(env.WHATSAPP_RECIPIENTS || '{}'); return [...(m[type] || []), ...(m['*'] || [])].filter((x: unknown) => typeof x === 'string' && /^\d{8,15}$/.test(x)); } catch { return []; }
}
export const channels = (env: HooksEnv) => ({ webhook: !!env.EVENTS_WEBHOOK_URL, webhook_signed: !!env.EVENTS_WEBHOOK_SECRET, whatsapp: !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID && env.WHATSAPP_TEMPLATE) });

// --- Accounting journal ----------------------------------------------------------------------------------------------------------
/** GL codes default to placeholders until finance maps them (Settings → policy `gl`). */
export const DEFAULT_GL = { inventory: '1400-INVENTORY', cogs_food: '5100-COGS-FOOD', waste: '5150-WASTE', variance: '5160-INVENTORY-VARIANCE', transit_loss: '5170-TRANSIT-LOSS' };
export interface JournalRow { date: string; location: string; account: string; debit: number; credit: number; memo: string; source: string }
/** Period journal per location from the cost runs: food cost (theoretical) + waste + unexplained variance against inventory.
 *  Balanced by construction (every debit has the matching inventory credit). */
export function journal(runs: { location: string; period_to: string; theo: number; waste: number; unexplained: number; engine: string }[], gl: Partial<typeof DEFAULT_GL> = {}): JournalRow[] {
  const G = { ...DEFAULT_GL, ...gl }, r = (n: number) => Math.round(n * 100) / 100, rows: JournalRow[] = [];
  for (const x of runs) {
    const add = (account: string, amount: number, memo: string) => {
      if (Math.abs(amount) < 0.005) return;
      const a = r(Math.abs(amount)), dr = amount > 0;
      rows.push({ date: x.period_to, location: x.location, account: dr ? account : G.inventory, debit: a, credit: 0, memo, source: x.engine });
      rows.push({ date: x.period_to, location: x.location, account: dr ? G.inventory : account, debit: 0, credit: a, memo, source: x.engine });
    };
    add(G.cogs_food, x.theo, 'Food cost of sales (recipes × sales)');
    add(G.waste, x.waste, 'Recorded waste');
    add(G.variance, x.unexplained, 'Unexplained usage (count variance)');
  }
  return rows;
}

// --- Error reporting (Sentry envelope) ----------------------------------------------------------------------------------------
/** Sends an error to Sentry when SENTRY_DSN is set. Only the message, stack and route: never request bodies or user data. */
export async function reportError(env: HooksEnv, err: unknown, ctx: { route: string; request_id: string }) {
  if (!env.SENTRY_DSN) return false;
  const m = env.SENTRY_DSN.match(/^https:\/\/([^@]+)@([^/]+)\/(\d+)$/);
  if (!m) return false;
  const [, key, host, project] = m, e = err instanceof Error ? err : new Error(String(err)), id = crypto.randomUUID().replace(/-/g, '');
  const event = { event_id: id, timestamp: Date.now() / 1000, platform: 'javascript', level: 'error', release: env.RELEASE || 'kulfa', tags: { route: ctx.route, request_id: ctx.request_id },
    exception: { values: [{ type: e.name, value: e.message.slice(0, 500), stacktrace: { frames: (e.stack || '').split('\n').slice(1, 15).map((l) => ({ function: l.trim().slice(0, 200) })) } }] } };
  const body = `${JSON.stringify({ event_id: id, sent_at: new Date().toISOString(), dsn: env.SENTRY_DSN })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}`;
  const res = await (env.FETCH || fetch)(`https://${host}/api/${project}/envelope/`, { method: 'POST', headers: { 'content-type': 'application/x-sentry-envelope', 'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${key}, sentry_client=kulfa/1.0` }, body }).catch(() => null);
  return !!res?.ok;
}
