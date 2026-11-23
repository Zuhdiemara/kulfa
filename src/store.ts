// D1 storage. The fictional base dataset is generated in code (seed.ts); D1 holds only what each sandbox changes
// or adds, as an overlay. Append-only records (movements, prices, documents, audit) are only ever inserted.
import { base, DEFAULT_POLICY } from './seed.ts';
import { fromHalalas, fromMicros, halalas, micros } from './money.ts';
import type { Batch, Data, Invoice, Item, MergeProposal, Movement, PricePoint, PurchaseOrder, Recipe, Sale, SupplierItem, Transfer, Waste } from './types.ts';

export const now = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 19); // KSA local time
export const uid = (p: string) => `${p}-${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
const J = (s: string | null | undefined, d: any) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

export interface Sandbox { id: string; today: string }
export async function sandbox(db: D1Database, id: string | null): Promise<Sandbox | null> {
  if (!id || !/^SB-[A-F0-9]{10}$/.test(id)) return null;
  return db.prepare('SELECT id, today FROM sandboxes WHERE id = ?').bind(id).first<Sandbox>();
}
export async function newSandbox(db: D1Database, today: string): Promise<Sandbox> {
  const sb = { id: uid('SB'), today };
  await db.prepare('INSERT INTO sandboxes (id, today, created_utc) VALUES (?,?,?)').bind(sb.id, today, new Date().toISOString()).run();
  return sb;
}

export async function load(db: D1Database, sb: Sandbox, from?: Data): Promise<Data & { alerts: any[] }> {
  const d = from ?? base(sb.today);
  const q = (sql: string) => db.prepare(sql).bind(sb.id);
  const [items, sis, merges, prices, rv, rec, rl, inv, il, tr, tl, mv, ws, bt, po, pol, sales, settings, alerts, events, checks] = (await db.batch([
    q('SELECT * FROM items WHERE sb = ?'), q('SELECT * FROM supplier_items WHERE sb = ?'), q('SELECT * FROM merge_proposals WHERE sb = ?'),
    q('SELECT * FROM price_history WHERE sb = ?'), q('SELECT * FROM recipe_versions WHERE sb = ?'), q('SELECT * FROM recipes WHERE sb = ?'),
    q('SELECT * FROM recipe_lines WHERE sb = ?'), q('SELECT * FROM invoices WHERE sb = ?'), q('SELECT * FROM invoice_lines WHERE sb = ? ORDER BY invoice_id, line_no'),
    q('SELECT * FROM transfers WHERE sb = ?'), q('SELECT * FROM transfer_lines WHERE sb = ?'), q('SELECT * FROM stock_movements WHERE sb = ?'),
    q('SELECT * FROM waste_events WHERE sb = ?'), q('SELECT * FROM production_batches WHERE sb = ?'), q('SELECT * FROM purchase_orders WHERE sb = ?'),
    q('SELECT * FROM purchase_order_lines WHERE sb = ?'), q('SELECT * FROM sales_lines WHERE sb = ?'), q('SELECT * FROM settings WHERE sb = ?'),
    q("SELECT * FROM alerts WHERE sb = ? ORDER BY at DESC LIMIT 100"), q('SELECT * FROM planned_events WHERE sb = ?'), q('SELECT * FROM portion_checks WHERE sb = ?'),
  ])).map((r) => r.results as any[]);
  const replace = <T extends { id: string }>(list: T[], rows: T[]) => { for (const r of rows) { const i = list.findIndex((x) => x.id === r.id); if (i >= 0) list[i] = r; else list.push(r); } };
  replace(d.items, items.map((r): Item => ({ ...r, food: !!r.food || r.category !== 'packaging', merged_into: r.merged_into || null })) as Item[]);
  for (const r of d.items) if (r.food === undefined) r.food = r.category !== 'packaging';
  replace(d.supplierItems, sis as SupplierItem[]);
  d.merges = merges.map((m): MergeProposal => ({ ...m, evidence: J(m.evidence, []) }));
  d.prices.push(...prices.map((r) => ({ ...r, price_base: fromMicros(r.price_base_micros) ?? r.price_base })) as PricePoint[]);
  for (const r of rec as any[]) if (!d.recipes.some((x) => x.id === r.id)) d.recipes.push({ id: r.id, kind: r.kind, menu_item_id: r.menu_item_id, output_item_id: r.output_item_id, name_en: r.name_en, versions: [] } as Recipe);
  for (const v of rv as any[]) {
    const r = d.recipes.find((x) => x.id === v.recipe_id); if (!r) continue;
    const ver = { ...v, lines: rl.filter((l) => l.version_id === v.id).map((l) => ({ item_id: l.item_id, qty_base: l.qty_base })) };
    const i = r.versions.findIndex((x) => x.id === v.id); if (i >= 0) r.versions[i] = ver; else r.versions.push(ver);
  }
  d.invoices.push(...inv.map((i): Invoice => ({ ...i, subtotal: fromHalalas(i.subtotal_halalas) ?? i.subtotal, vat: fromHalalas(i.vat_halalas) ?? i.vat, total: fromHalalas(i.total_halalas) ?? i.total,
    extraction: J(i.extraction, null), flags: J(i.flags, []), lines: il.filter((l) => l.invoice_id === i.id).map((l) => ({ ...l, unit_price: fromMicros(l.unit_price_micros) ?? l.unit_price, line_total: fromHalalas(l.line_total_halalas) ?? l.line_total, flags: J(l.flags, []) })) })));
  replace(d.transfers, tr.map((t): Transfer => ({ ...t, urgent: !!t.urgent, lines: tl.filter((l) => l.transfer_id === t.id) })));
  d.movements.push(...(mv as Movement[]));
  d.waste.push(...(ws as Waste[]));
  d.batches.push(...(bt as Batch[]));
  replace(d.orders, po.map((o): PurchaseOrder => ({ ...o, total: fromHalalas(o.total_halalas) ?? o.total, lines: pol.filter((l) => l.po_id === o.id).map((l) => ({ ...l, unit_cost: fromMicros(l.unit_cost_micros) ?? l.unit_cost })) })));
  d.sales.push(...sales.map((s) => ({ ...s, gross: fromHalalas(s.gross_halalas) ?? s.gross, discount: fromHalalas(s.discount_halalas) ?? s.discount, vat: fromHalalas(s.vat_halalas) ?? s.vat, net: fromHalalas(s.net_halalas) ?? s.net })) as Sale[]);
  d.plannedEvents.push(...events.map((e) => ({ ...e, lines: J(e.lines, []), menu: J(e.menu, []) })));
  d.portionChecks.push(...(checks as any[]));
  const pset = settings.find((s) => s.key === 'policy');
  if (pset) d.policy = { ...DEFAULT_POLICY, ...J(pset.value, {}) };
  return Object.assign(d, { alerts: alerts.map((a) => ({ ...a, detail: J(a.detail, {}) })) });
}

// --- Writes (each one also writes an audit event in the same batch) ------------------------------------------------------
type Stmt = D1PreparedStatement;
export const audit = (db: D1Database, sb: string, actor: { id: string; role: string }, action: string, subject_type: string | null, subject_id: string | null, detail?: unknown): Stmt =>
  db.prepare('INSERT INTO audit_events (sb, id, actor, role, action, subject_type, subject_id, detail, at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(sb, uid('AU'), actor.id, actor.role, action, subject_type, subject_id, detail == null ? null : JSON.stringify(detail).slice(0, 4000), now());

export const putMovement = (db: D1Database, sb: string, m: Movement): Stmt =>
  db.prepare('INSERT OR IGNORE INTO stock_movements (sb, id, type, item_id, qty_base, from_loc, to_loc, unit_cost, event_at, recorded_at, ref_type, ref_id, actor, approved_by, idem_key, reverses) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(sb, m.id, m.type, m.item_id, m.qty_base, m.from_loc ?? null, m.to_loc ?? null, m.unit_cost ?? null, m.event_at, m.recorded_at, m.ref_type ?? null, m.ref_id ?? null, m.actor, m.approved_by ?? null, m.idem_key, m.reverses ?? null);
export const putPrice = (db: D1Database, sb: string, p: PricePoint): Stmt =>
  db.prepare('INSERT OR IGNORE INTO price_history (sb, id, item_id, supplier_id, price_base, qty_base, effective, invoice_id, price_base_micros) VALUES (?,?,?,?,?,?,?,?,?)').bind(sb, p.id, p.item_id, p.supplier_id, p.price_base, p.qty_base, p.effective, p.invoice_id ?? null, micros(p.price_base));
export const putAlert = (db: D1Database, sb: string, a: { kind: string; location_id?: string | null; item_id?: string | null; severity: string; detail: unknown }): Stmt =>
  db.prepare('INSERT INTO alerts (sb, id, kind, location_id, item_id, severity, detail, status, at) VALUES (?,?,?,?,?,?,?,?,?)').bind(sb, uid('AL'), a.kind, a.location_id ?? null, a.item_id ?? null, a.severity, JSON.stringify(a.detail), 'open', now());
export const putOutbox = (db: D1Database, sb: string, type: string, payload: Record<string, unknown>): Stmt =>
  db.prepare('INSERT INTO outbox_events (sb, id, type, payload, created_at) VALUES (?,?,?,?,?)').bind(sb, uid('EV'), type, JSON.stringify(payload).slice(0, 20_000), new Date().toISOString());

/** Optimistic-concurrency guard, first statement of a write batch: fails the whole batch (CHECK stale_version) when the
 * stored version differs from the version this request read. A record that exists only in the generated demo base reads as 0. */
export const guard = (db: D1Database, table: 'invoices' | 'transfers' | 'purchase_orders' | 'supplier_returns', sb: string, id: string, expected: number | undefined): Stmt =>
  db.prepare(`INSERT INTO write_guards (ok) SELECT 0 WHERE COALESCE((SELECT version FROM ${table} WHERE sb = ? AND id = ?), 0) <> ?`).bind(sb, id, Number(expected || 0));
/** True when a D1 error is a failed guard (another session changed the record first). */
export const isStale = (e: unknown) => /stale_version/.test(String((e as any)?.message || e));
/** True when a D1 error is the closed-period trigger. */
export const isClosedPeriod = (e: unknown) => /period_closed/.test(String((e as any)?.message || e));
/** True when a D1 error is a uniqueness violation. */
export const isUnique = (e: unknown) => /UNIQUE constraint failed/.test(String((e as any)?.message || e));

export function putInvoice(db: D1Database, sb: string, inv: Invoice): Stmt[] {
  const g = guard(db, 'invoices', sb, inv.id, inv.version), v = Number(inv.version || 0) + 1;
  const out = [
    g,
    db.prepare('INSERT OR REPLACE INTO invoices (sb, id, document_id, supplier_id, supplier_raw, invoice_no, invoice_date, location_id, subtotal, vat, total, status, confidence, flags, extraction, doc_hash, adapter, created_by, created_at, approved_by, approved_at, subtotal_halalas, vat_halalas, total_halalas, version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(sb, inv.id, inv.document_id ?? null, inv.supplier_id, inv.supplier_raw, inv.invoice_no, inv.invoice_date, inv.location_id, inv.subtotal, inv.vat, inv.total, inv.status, inv.confidence, JSON.stringify(inv.flags), (inv as any).extraction ? JSON.stringify((inv as any).extraction).slice(0, 20000) : null, inv.doc_hash ?? null, inv.adapter ?? null, inv.created_by, inv.created_at, inv.approved_by ?? null, inv.approved_at ?? null, halalas(inv.subtotal), halalas(inv.vat), halalas(inv.total), v),
    db.prepare('DELETE FROM invoice_lines WHERE sb = ? AND invoice_id = ?').bind(sb, inv.id),
    ...inv.lines.map((l) => db.prepare('INSERT INTO invoice_lines (sb, invoice_id, line_no, source_desc, qty, unit, unit_price, line_total, item_id, factor, confidence, match_score, flags, unit_price_micros, line_total_halalas) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(sb, inv.id, l.line_no, l.source_desc, l.qty, l.unit, l.unit_price, l.line_total, l.item_id, l.factor, l.confidence, l.match_score, JSON.stringify(l.flags), micros(l.unit_price), halalas(l.line_total))),
  ];
  inv.version = v; // a second write of the same record in this request expects the new version
  return out;
}
export function putTransfer(db: D1Database, sb: string, t: Transfer): Stmt[] {
  const g = guard(db, 'transfers', sb, t.id, t.version), v = Number(t.version || 0) + 1;
  const out = [
    g,
    db.prepare('INSERT OR REPLACE INTO transfers (sb, id, code, from_loc, to_loc, status, requested_by, approved_by, allocated_by, dispatched_by, received_by, created_at, dispatched_at, received_at, sla_due, urgent, version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(sb, t.id, t.code, t.from_loc, t.to_loc, t.status, t.requested_by ?? null, t.approved_by ?? null, t.allocated_by ?? null, t.dispatched_by ?? null, t.received_by ?? null, t.created_at, t.dispatched_at ?? null, t.received_at ?? null, t.sla_due ?? null, t.urgent ? 1 : 0, v),
    db.prepare('DELETE FROM transfer_lines WHERE sb = ? AND transfer_id = ?').bind(sb, t.id),
    ...t.lines.map((l) => db.prepare('INSERT INTO transfer_lines (sb, transfer_id, item_id, qty_requested, qty_allocated, qty_dispatched, qty_received, qty_damaged, note) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(sb, t.id, l.item_id, l.qty_requested, l.qty_allocated, l.qty_dispatched, l.qty_received, l.qty_damaged, l.note ?? null)),
  ];
  t.version = v;
  return out;
}
export const putItem = (db: D1Database, sb: string, i: Item): Stmt =>
  db.prepare('INSERT OR REPLACE INTO items (sb, id, name_en, name_ar, category, base_unit, kind, status, merged_into, pack_size, moq, shelf_days, default_supplier, effective_to) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(sb, i.id, i.name_en, i.name_ar, i.category, i.base_unit, i.kind, i.status, i.merged_into ?? null, i.pack_size, i.moq, i.shelf_days ?? null, i.default_supplier ?? null, i.effective_to ?? null);
export const putSupplierItem = (db: D1Database, sb: string, s: SupplierItem): Stmt =>
  db.prepare('INSERT OR REPLACE INTO supplier_items (sb, id, supplier_id, item_id, source_desc, source_sku, unit, factor, mapped_by, mapped_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(sb, s.id, s.supplier_id, s.item_id, s.source_desc, s.source_sku ?? null, s.unit, s.factor, s.mapped_by ?? null, s.mapped_at ?? null);
export const putMerge = (db: D1Database, sb: string, m: MergeProposal): Stmt =>
  db.prepare('INSERT OR REPLACE INTO merge_proposals (sb, id, keep_id, drop_id, score, evidence, status, decided_by, decided_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(sb, m.id, m.keep_id, m.drop_id, m.score, JSON.stringify(m.evidence), m.status, m.decided_by ?? null, m.decided_at ?? null);

/** Delete sandboxes older than the retention window (the base dataset needs no clean-up: it is code). */
export async function purge(db: D1Database, hours: number, keep: string[] = []) {
  const cutoff = new Date(Date.now() - hours * 3_600_000).toISOString();
  // Pilot/production tenants are never purged: only demo sandboxes older than the retention window.
  const tables = ['items', 'supplier_items', 'merge_proposals', 'price_history', 'recipes', 'recipe_versions', 'recipe_lines', 'documents', 'invoices', 'invoice_lines', 'review_actions', 'transfers', 'transfer_lines', 'stock_movements', 'stock_counts', 'stock_count_lines', 'pos_imports', 'sales_lines', 'production_batches', 'waste_events', 'cost_runs', 'cost_run_lines', 'purchase_orders', 'purchase_order_lines', 'recommendations', 'alerts', 'settings', 'agent_runs', 'audit_events', 'planned_events', 'portion_checks', 'tasks', 'autopilot_runs', 'hook_events', 'operation_receipts', 'outbox_events'];
  let deleted = 0;
  // Drain in bounded batches. The previous single LIMIT 50 left an unbounded backlog when a public demo
  // created more than 50 sandboxes per day. The cap keeps one cron invocation bounded if cleanup was disabled.
  for (let batch = 0; batch < 20; batch++) {
    const old = (await db.prepare("SELECT id FROM sandboxes WHERE created_utc < ? AND kind = 'demo' ORDER BY created_utc LIMIT 50").bind(cutoff).all<{ id: string }>()).results.map((r) => r.id).filter((id) => !keep.includes(id));
    if (!old.length) break;
    for (const id of old) await db.batch([...tables.map((t) => db.prepare(`DELETE FROM ${t} WHERE sb = ?`).bind(id)), db.prepare('DELETE FROM sandboxes WHERE id = ?').bind(id)]);
    deleted += old.length;
    if (old.length < 50) break;
  }
  return deleted;
}

/** A daily cap on model calls across all visitors, so the free tiers are never exceeded (the rules answer instead). */
export async function aiBudget(db: D1Database, cap: number): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const r = await db.prepare('INSERT INTO ai_usage (day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1 RETURNING calls').bind(day).first<{ calls: number }>();
  return (r?.calls ?? 0) <= cap;
}

// --- Pilot tenant -------------------------------------------------------------------------------------------------------
/** The tenant's sandbox row (kind 'tenant'): created once, never purged. Its "today" is the real date on every request. */
export async function tenantSandbox(db: D1Database, id: string, today: string): Promise<Sandbox> {
  await db.prepare("INSERT OR IGNORE INTO sandboxes (id, today, created_utc, kind) VALUES (?,?,?,'tenant')").bind(id, today, new Date().toISOString()).run();
  return { id, today };
}
export async function readMaster(db: D1Database, tenant: string): Promise<Record<string, any[]>> {
  const rows = (await db.prepare('SELECT kind, payload FROM tenant_master WHERE tenant = ?').bind(tenant).all<{ kind: string; payload: string }>()).results;
  return Object.fromEntries(rows.map((r) => [r.kind, J(r.payload, [])]));
}
export const writeMaster = (db: D1Database, tenant: string, kind: string, rows: any[], by: string) =>
  db.prepare('INSERT INTO tenant_master (tenant, kind, payload, rows, updated_by, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (tenant, kind) DO UPDATE SET payload = excluded.payload, rows = excluded.rows, updated_by = excluded.updated_by, updated_at = excluded.updated_at, version = version + 1')
    .bind(tenant, kind, JSON.stringify(rows), rows.length, by, now());
