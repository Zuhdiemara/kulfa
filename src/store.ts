// D1 storage. The fictional base dataset is generated in code (seed.ts); D1 holds only what each sandbox changes
// or adds, as an overlay. Append-only records (movements, prices, documents, audit) are only ever inserted.
import { base, DEFAULT_POLICY } from './seed.ts';
import { fromHalalas, fromMicros, halalas, micros } from './money.ts';
import { addDays } from './dates.ts';
import type { Batch, Data, GoodsReceipt, Invoice, PeriodClose, Supplier, SupplierPayment, SupplierReturn, Item, MergeProposal, Movement, PricePoint, PurchaseOrder, Recipe, Sale, SupplierItem, Transfer, Waste } from './types.ts';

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

/** History kept in memory for forecasts and trends (days before today). Older data stays in the database and in the closes. */
export const HISTORY_DAYS = 70; // 10 weeks: the period, the weekday forecasts (4 weeks + a hold-out) and the backtest
const OPEN_TRANSFER = "('submitted','approved','allocated','dispatched','partially_received')";
const OPEN_PO = "('draft','approved','sent','confirmed','partially_received')";

/**
 * Loads one company's working set (assessment B-1): master data in full; transactions only from the history window
 * (HISTORY_DAYS, never later than the current period start); stock movements only after the last period close, with the
 * close's snapshot as the starting positions. Open work (invoices in review, open transfers and orders) always loads.
 * A monthly close therefore keeps the working set to about one period plus the history window, however old the company is.
 */
export async function load(db: D1Database, sb: Sandbox, from?: Data, opts: { historyDays?: number; light?: boolean } = {}): Promise<Data & { alerts: any[] }> {
  const d = from ?? base(sb.today);
  // light: master data, open work and the lock only (integration hooks validate against these; no sales history).
  const win = opts.light ? sb.today : [addDays(sb.today, -(opts.historyDays ?? HISTORY_DAYS)), d.period_from].sort()[0];
  const LOCK = "(SELECT MAX(period_to) FROM period_closes WHERE sb = ? AND status = 'closed')";
  const q = (sql: string, ...extra: unknown[]) => db.prepare(sql).bind(sb.id, ...extra);
  const invWhere = "sb = ? AND (status = 'review' OR COALESCE(invoice_date, substr(created_at, 1, 10)) >= ?)";
  const trWhere = `sb = ? AND (status IN ${OPEN_TRANSFER} OR substr(created_at, 1, 10) >= ?)`;
  const poWhere = `sb = ? AND (status IN ${OPEN_PO} OR substr(created_at, 1, 10) >= ?)`;
  const retWhere = "sb = ? AND (status IN ('draft', 'approved') OR substr(created_at, 1, 10) >= ?)";
  const [items, sis, merges, prices, rv, rec, rl, inv, il, tr, tl, mv, ws, bt, po, pol, sales, settings, alerts, events, checks, closes, snaps, counts, countLines, sups, grn, grnl, rets, retl, pays] = (await db.batch([
    q('SELECT * FROM items WHERE sb = ?'), q('SELECT * FROM supplier_items WHERE sb = ?'), q('SELECT * FROM merge_proposals WHERE sb = ?'),
    // Prices inside the window, plus the latest price before it for each item and supplier (valuation and price alerts need it).
    q(`SELECT * FROM price_history WHERE sb = ? AND (effective >= ? OR id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY item_id, supplier_id ORDER BY effective DESC, id DESC) AS rn
        FROM price_history WHERE sb = ? AND effective < ?) WHERE rn = 1))`, win, sb.id, win),
    q('SELECT * FROM recipe_versions WHERE sb = ?'), q('SELECT * FROM recipes WHERE sb = ?'), q('SELECT * FROM recipe_lines WHERE sb = ?'),
    q(`SELECT * FROM invoices WHERE ${invWhere}`, win),
    q(`SELECT * FROM invoice_lines WHERE sb = ? AND invoice_id IN (SELECT id FROM invoices WHERE ${invWhere}) ORDER BY invoice_id, line_no`, sb.id, win),
    q(`SELECT * FROM transfers WHERE ${trWhere}`, win), q(`SELECT * FROM transfer_lines WHERE sb = ? AND transfer_id IN (SELECT id FROM transfers WHERE ${trWhere})`, sb.id, win),
    q(`SELECT * FROM stock_movements WHERE sb = ? AND (${LOCK} IS NULL OR substr(event_at, 1, 10) > ${LOCK})${opts.light ? ' AND 1 = 0' : ''}`, sb.id, sb.id),
    q('SELECT * FROM waste_events WHERE sb = ? AND at >= ?', win), q('SELECT * FROM production_batches WHERE sb = ? AND batch_date >= ?', win),
    q(`SELECT * FROM purchase_orders WHERE ${poWhere}`, win), q(`SELECT * FROM purchase_order_lines WHERE sb = ? AND po_id IN (SELECT id FROM purchase_orders WHERE ${poWhere})`, sb.id, win),
    q('SELECT * FROM sales_lines WHERE sb = ? AND sale_date >= ?', win), q('SELECT * FROM settings WHERE sb = ?'),
    q("SELECT * FROM alerts WHERE sb = ? ORDER BY at DESC LIMIT 100"), q('SELECT * FROM planned_events WHERE sb = ?'), q('SELECT * FROM portion_checks WHERE sb = ? AND at >= ?', win),
    q('SELECT * FROM period_closes WHERE sb = ? ORDER BY period_to DESC, closed_at DESC'),
    q(`SELECT * FROM period_snapshots WHERE sb = ? AND close_id = (SELECT id FROM period_closes WHERE sb = ? AND status = 'closed' ORDER BY period_to DESC LIMIT 1)`, sb.id),
    q("SELECT * FROM stock_counts WHERE sb = ? AND kind IN ('opening', 'closing') AND status = 'approved' AND substr(count_date, 1, 10) >= ?", addDays(win, -1)),
    q("SELECT l.* FROM stock_count_lines l JOIN stock_counts c ON c.sb = l.sb AND c.id = l.count_id WHERE l.sb = ? AND c.kind IN ('opening', 'closing') AND c.status = 'approved' AND substr(c.count_date, 1, 10) >= ?", addDays(win, -1)),
    q('SELECT * FROM suppliers WHERE sb = ?'),
    q(`SELECT * FROM goods_receipts WHERE sb = ? AND po_id IN (SELECT id FROM purchase_orders WHERE ${poWhere})`, sb.id, win),
    q(`SELECT l.* FROM goods_receipt_lines l JOIN goods_receipts g ON g.sb = l.sb AND g.id = l.grn_id WHERE l.sb = ? AND g.po_id IN (SELECT id FROM purchase_orders WHERE ${poWhere})`, sb.id, win),
    q(`SELECT * FROM supplier_returns WHERE ${retWhere}`, win), q(`SELECT * FROM supplier_return_lines WHERE sb = ? AND return_id IN (SELECT id FROM supplier_returns WHERE ${retWhere})`, sb.id, win),
    q('SELECT * FROM supplier_payments WHERE sb = ? AND paid_on >= ? ORDER BY paid_on DESC', win),
  ])).map((r) => r.results as any[]);
  const replace = <T extends { id: string }>(list: T[], rows: T[]) => { for (const r of rows) { const i = list.findIndex((x) => x.id === r.id); if (i >= 0) list[i] = r; else list.push(r); } };
  d.history_from = win;
  replace(d.suppliers, sups.map((r) => ({ ...r, vat_registered: !!r.vat_registered, active: !!r.active, direct: !!r.direct, credit_limit: fromHalalas(r.credit_limit_halalas) })) as any);
  d.receipts = grn.map((g) => ({ ...g, lines: grnl.filter((l) => l.grn_id === g.id) }));
  d.returns = rets.map((r) => ({ ...r, total: fromHalalas(r.total_halalas) ?? 0, credit: fromHalalas(r.credit_halalas), lines: retl.filter((l) => l.return_id === r.id) }));
  d.payments = pays.map((x) => ({ ...x, amount: fromHalalas(x.amount_halalas) ?? 0 }));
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
  // Period close: generated history up to the locked date is replaced by the close's snapshot (the same positions, final).
  d.closes = closes.map((c): PeriodClose => ({ ...c, warnings: J(c.warnings, []) }));
  const lock = d.closes.filter((c) => c.status === 'closed').map((c) => c.period_to).sort().pop() ?? null;
  d.locked_through = lock;
  if (lock) {
    const end = `${lock}T23:59:59`, closeId = d.closes.find((c) => c.status === 'closed' && c.period_to === lock)!.id;
    d.movements = d.movements.filter((m) => m.event_at > end);
    for (const s of snaps) for (const x of J(s.positions, []) as { item_id: string; on_hand: number; in_transit: number }[]) {
      if (x.on_hand) d.movements.push({ id: `OB-${closeId}-${s.location_id}-${x.item_id}`, type: 'opening_balance', item_id: x.item_id, qty_base: x.on_hand, to_loc: s.location_id, event_at: end, recorded_at: end, ref_type: 'period_close', ref_id: closeId, actor: 'close', idem_key: `close:${closeId}:${s.location_id}:${x.item_id}:oh` });
      if (x.in_transit) d.movements.push({ id: `OT-${closeId}-${s.location_id}-${x.item_id}`, type: 'opening_in_transit', item_id: x.item_id, qty_base: x.in_transit, to_loc: s.location_id, event_at: end, recorded_at: end, ref_type: 'period_close', ref_id: closeId, actor: 'close', idem_key: `close:${closeId}:${s.location_id}:${x.item_id}:it` });
    }
    // The working period starts after the lock; results up to the lock come from the stored final runs.
    if (d.period_from <= lock) { d.period_from = addDays(lock, 1); if (d.period_to < d.period_from) d.period_to = d.period_from; }
  }
  d.movements.push(...(mv as Movement[]));
  d.waste.push(...(ws as Waste[]));
  d.batches.push(...(bt as Batch[]));
  replace(d.orders, po.map((o): PurchaseOrder => ({ ...o, total: fromHalalas(o.total_halalas) ?? o.total, lines: pol.filter((l) => l.po_id === o.id).map((l) => ({ ...l, unit_cost: fromMicros(l.unit_cost_micros) ?? l.unit_cost })) })));
  d.sales.push(...sales.map((s) => ({ ...s, gross: fromHalalas(s.gross_halalas) ?? s.gross, discount: fromHalalas(s.discount_halalas) ?? s.discount, vat: fromHalalas(s.vat_halalas) ?? s.vat, net: fromHalalas(s.net_halalas) ?? s.net })) as Sale[]);
  // Period counts (stocktakes): an approved closing count on day X is also the opening count of day X + 1.
  for (const c of counts) {
    const lines = Object.fromEntries(countLines.filter((l) => l.count_id === c.id).map((l) => [l.item_id, Number(l.qty_base)]));
    const day = String(c.count_date).slice(0, 10);
    d.counts = d.counts.filter((k) => !(k.location_id === c.location_id && k.kind === c.kind && k.count_date === day));
    d.counts.push({ id: c.id, location_id: c.location_id, count_date: day, kind: c.kind, status: 'approved', counted_by: c.counted_by, approved_by: c.approved_by, lines });
    if (c.kind === 'closing') {
      const next = addDays(day, 1);
      d.counts = d.counts.filter((k) => !(k.location_id === c.location_id && k.kind === 'opening' && k.count_date === next));
      d.counts.push({ id: `${c.id}-O`, location_id: c.location_id, count_date: next, kind: 'opening', status: 'approved', counted_by: c.counted_by, approved_by: c.approved_by, lines });
    }
  }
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
    db.prepare('INSERT OR REPLACE INTO invoices (sb, id, document_id, supplier_id, supplier_raw, invoice_no, invoice_date, location_id, subtotal, vat, total, status, confidence, flags, extraction, doc_hash, adapter, created_by, created_at, approved_by, approved_at, subtotal_halalas, vat_halalas, total_halalas, version, po_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(sb, inv.id, inv.document_id ?? null, inv.supplier_id, inv.supplier_raw, inv.invoice_no, inv.invoice_date, inv.location_id, inv.subtotal, inv.vat, inv.total, inv.status, inv.confidence, JSON.stringify(inv.flags), (inv as any).extraction ? JSON.stringify((inv as any).extraction).slice(0, 20000) : null, inv.doc_hash ?? null, inv.adapter ?? null, inv.created_by, inv.created_at, inv.approved_by ?? null, inv.approved_at ?? null, halalas(inv.subtotal), halalas(inv.vat), halalas(inv.total), v, inv.po_id ?? null),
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
export function putPo(db: D1Database, sb: string, po: PurchaseOrder): Stmt[] {
  const g = guard(db, 'purchase_orders', sb, po.id, po.version), v = Number(po.version || 0) + 1;
  const out = [g,
    db.prepare(`INSERT OR REPLACE INTO purchase_orders (sb, id, supplier_id, location_id, status, total, created_by, created_at, approved_by, approved_at, total_halalas, expected_date, sent_at, sent_by, confirmed_at, supplier_note, closed_at, closed_by, close_reason, version)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(sb, po.id, po.supplier_id, po.location_id, po.status, po.total, po.created_by, po.created_at, po.approved_by ?? null, po.approved_at ?? null, halalas(po.total),
      po.expected_date ?? null, po.sent_at ?? null, po.sent_by ?? null, po.confirmed_at ?? null, po.supplier_note ?? null, po.closed_at ?? null, po.closed_by ?? null, po.close_reason ?? null, v),
    db.prepare('DELETE FROM purchase_order_lines WHERE sb = ? AND po_id = ?').bind(sb, po.id),
    ...po.lines.map((l) => db.prepare('INSERT INTO purchase_order_lines (sb, po_id, item_id, qty_base, unit_cost, unit_cost_micros, qty_confirmed, qty_received) VALUES (?,?,?,?,?,?,?,?)')
      .bind(sb, po.id, l.item_id, l.qty_base, l.unit_cost, micros(l.unit_cost), l.qty_confirmed ?? null, l.qty_received ?? 0))];
  po.version = v;
  return out;
}
export const putReceipt = (db: D1Database, sb: string, g: GoodsReceipt): Stmt[] => [
  db.prepare('INSERT INTO goods_receipts (sb, id, po_id, location_id, received_by, received_at, note) VALUES (?,?,?,?,?,?,?)').bind(sb, g.id, g.po_id, g.location_id, g.received_by, g.received_at, g.note ?? null),
  ...g.lines.map((l) => db.prepare('INSERT INTO goods_receipt_lines (sb, grn_id, item_id, qty_received, qty_damaged) VALUES (?,?,?,?,?)').bind(sb, g.id, l.item_id, l.qty_received, l.qty_damaged)),
];
export function putReturn(db: D1Database, sb: string, r: SupplierReturn): Stmt[] {
  const g = guard(db, 'supplier_returns', sb, r.id, r.version), v = Number(r.version || 0) + 1;
  const out = [g,
    db.prepare(`INSERT OR REPLACE INTO supplier_returns (sb, id, supplier_id, location_id, status, reason, invoice_id, total_halalas, created_by, created_at, approved_by, approved_at, credit_note_no, credit_halalas, credited_by, credited_at, version)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(sb, r.id, r.supplier_id, r.location_id, r.status, r.reason, r.invoice_id ?? null, halalas(r.total), r.created_by, r.created_at, r.approved_by ?? null, r.approved_at ?? null,
      r.credit_note_no ?? null, r.credit == null ? null : halalas(r.credit), r.credited_by ?? null, r.credited_at ?? null, v),
    db.prepare('DELETE FROM supplier_return_lines WHERE sb = ? AND return_id = ?').bind(sb, r.id),
    ...r.lines.map((l) => db.prepare('INSERT INTO supplier_return_lines (sb, return_id, item_id, qty_base, unit_cost) VALUES (?,?,?,?,?)').bind(sb, r.id, l.item_id, l.qty_base, l.unit_cost))];
  r.version = v;
  return out;
}
export const putSupplier = (db: D1Database, sb: string, s: Supplier): Stmt =>
  db.prepare(`INSERT OR REPLACE INTO suppliers (sb, id, name_en, name_ar, terms, lead_days, vat_registered, active, payment_days, credit_limit_halalas, contact_name, phone, email, vat_number, cr_number, direct, notes, updated_by, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(sb, s.id, s.name_en, s.name_ar, s.terms, s.lead_days, s.vat_registered ? 1 : 0, s.active ? 1 : 0, s.payment_days ?? null,
    s.credit_limit == null ? null : halalas(s.credit_limit), s.contact_name ?? null, s.phone ?? null, s.email ?? null, s.vat_number ?? null, s.cr_number ?? null, s.direct ? 1 : 0, s.notes ?? null, s.updated_by ?? null, s.updated_at ?? null);
export const putPayment = (db: D1Database, sb: string, x: SupplierPayment): Stmt =>
  db.prepare('INSERT INTO supplier_payments (sb, id, supplier_id, amount_halalas, paid_on, method, reference, recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(sb, x.id, x.supplier_id, halalas(x.amount), x.paid_on, x.method, x.reference ?? null, x.recorded_by, x.recorded_at);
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
  const tables = ['items', 'supplier_items', 'merge_proposals', 'price_history', 'recipes', 'recipe_versions', 'recipe_lines', 'documents', 'invoices', 'invoice_lines', 'review_actions', 'transfers', 'transfer_lines', 'stock_movements', 'stock_counts', 'stock_count_lines', 'pos_imports', 'sales_lines', 'production_batches', 'waste_events', 'cost_runs', 'cost_run_lines', 'purchase_orders', 'purchase_order_lines', 'recommendations', 'alerts', 'settings', 'agent_runs', 'audit_events', 'planned_events', 'portion_checks', 'tasks', 'autopilot_runs', 'hook_events', 'operation_receipts', 'outbox_events', 'period_closes', 'period_snapshots', 'ai_calls', 'read_cache', 'tenant_state'];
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
