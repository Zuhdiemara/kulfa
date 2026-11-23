// The supplier's signed link to one purchase order (assessment F-3, supplier portal). The supplier sees the order and
// confirms (with the quantities it can deliver and a delivery date) or declines. No account and no other data: the
// link is an HMAC-signed token for one order, valid 14 days, and every answer is audited against the supplier.
import { drainOutbox } from './integrations.ts';
import { appEnv, dataSource, tenantId, type PlatformEnv } from './platform.ts';
import { poAct } from './procurement.ts';
import { audit, load, putOutbox, putPo, readMaster, sandbox, tenantSandbox } from './store.ts';
import { sign, unsign } from './sso.ts';
import { tenantBase } from './tenant.ts';

type LinkEnv = PlatformEnv & { SUPPLIER_LINK_SECRET?: string; SESSION_SECRET?: string; TODAY?: string };
const secretOf = (env: LinkEnv) => env.SUPPLIER_LINK_SECRET || env.SESSION_SECRET || (appEnv(env) === 'demo' ? 'demo-only-supplier-link-secret' : null);
const DAYS = 14;

export async function supplierLink(env: LinkEnv, origin: string, sb: string, po: string): Promise<string | null> {
  const secret = secretOf(env); if (!secret) return null;
  const t = await sign(secret, { sb, po, exp: Math.floor(Date.now() / 1000) + DAYS * 86_400 });
  return `${origin}/supplier.html#t=${encodeURIComponent(t)}`;
}

const J = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });

export async function supplierRoutes(req: Request, env: LinkEnv, url: URL, waitUntil: (p: Promise<unknown>) => void): Promise<Response | null> {
  if (url.pathname !== '/api/supplier/order') return null;
  const secret = secretOf(env); if (!secret) return J({ error: 'Supplier links are not configured.' }, 503);
  const tok = await unsign<{ sb: string; po: string }>(secret, url.searchParams.get('t') || req.headers.get('x-supplier-token'));
  if (!tok) return J({ error: 'This link is not valid or has expired. Ask the buyer for a new one.' }, 401);
  const today = env.TODAY || new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  let sb, from;
  if (dataSource(env) === 'tenant') { if (tok.sb !== tenantId(env)) return J({ error: 'This link is not for this company.' }, 401); sb = await tenantSandbox(env.DB, tok.sb, today); from = tenantBase(await readMaster(env.DB, sb.id), sb.today); }
  else sb = await sandbox(env.DB, tok.sb);
  if (!sb) return J({ error: 'This order no longer exists.' }, 404);
  // A link cannot be used to hammer the database: at most 30 calls a minute per order.
  const minute = new Date().toISOString().slice(0, 16);
  const calls = (await env.DB.prepare('INSERT INTO request_buckets (scope, bucket, calls) VALUES (?,?,1) ON CONFLICT(scope,bucket) DO UPDATE SET calls = calls + 1 RETURNING calls').bind(`${sb.id}:supplier:${tok.po}`, minute).first<{ calls: number }>())?.calls ?? 1;
  if (calls > 30) return J({ error: 'Too many requests. Try again in a minute.' }, 429);
  const d = await load(env.DB, sb, from);
  const po = d.orders.find((o) => o.id === tok.po); if (!po) return J({ error: 'This order no longer exists.' }, 404);
  const sup = d.suppliers.find((s) => s.id === po.supplier_id), loc = d.locations.find((l) => l.id === po.location_id);
  const view = () => ({ order: { id: po.id, status: po.status, expected_date: po.expected_date, total: po.total, created_at: po.created_at, supplier_note: po.supplier_note ?? null,
    lines: po.lines.map((l) => { const it = d.items.find((i) => i.id === l.item_id); return { item_id: l.item_id, name_en: it?.name_en || l.item_id, name_ar: it?.name_ar || l.item_id, unit: it?.base_unit, qty: l.qty_base, qty_confirmed: l.qty_confirmed ?? null, unit_cost: l.unit_cost }; }) },
    supplier: { id: sup?.id, name_en: sup?.name_en, name_ar: sup?.name_ar }, deliver_to: { name_en: loc?.name_en, name_ar: loc?.name_ar }, can_answer: po.status === 'sent' });
  if (req.method === 'GET') return J(view());
  if (req.method !== 'POST') return J({ error: 'Method not allowed' }, 405);
  let b: any; try { b = await req.json(); } catch { return J({ error: 'Body must be JSON' }, 400); }
  const action = b.action === 'decline' ? 'supplier_decline' : b.action === 'confirm' ? 'supplier_confirm' : null;
  if (!action) return J({ error: 'Choose confirm or decline.' }, 400);
  const at = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 19);
  const r = poAct(d, po, action, null, at, { lines: b.lines, note: b.note, delivery_date: b.delivery_date });
  if (!r.ok) return J({ error: r.error }, r.status || 400);
  const actor = { id: `supplier:${po.supplier_id}`, role: 'supplier' };
  await env.DB.batch([...putPo(env.DB, sb.id, r.po), audit(env.DB, sb.id, actor, action === 'supplier_confirm' ? 'po_confirmed_by_supplier' : 'po_declined_by_supplier', 'purchase_order', po.id, { lines: r.po.lines.map((l) => ({ item_id: l.item_id, qty: l.qty_base, confirmed: l.qty_confirmed ?? null })), note: r.po.supplier_note, delivery: r.po.expected_date }),
    putOutbox(env.DB, sb.id, action === 'supplier_confirm' ? 'po.confirmed' : 'po.declined', { po_id: po.id, supplier_id: po.supplier_id, expected_date: r.po.expected_date, summary: `${sup?.name_en || po.supplier_id} ${action === 'supplier_confirm' ? 'confirmed' : 'declined'} ${po.id}`, summary_ar: `${sup?.name_ar || po.supplier_id} ${action === 'supplier_confirm' ? 'أكّد' : 'رفض'} ${po.id}` })]);
  waitUntil(drainOutbox(env.DB, env as any));
  Object.assign(po, r.po);
  return J({ ok: true, ...view() });
}
