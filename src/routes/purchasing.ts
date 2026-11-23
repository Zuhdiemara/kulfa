// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { can, require } from '../auth.ts';
import { recommendations } from '../forecast.ts';
import { audit, uid } from '../store.ts';
import { halalas, micros } from '../money.ts';
import { r2, body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function purchasingRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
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

  return null;
}
