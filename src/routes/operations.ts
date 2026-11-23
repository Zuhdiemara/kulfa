// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { require, sees } from '../auth.ts';
import { versionOn } from '../cost.ts';
import { reversible } from '../ledger.ts';
import { audit, putMovement, uid } from '../store.ts';
import type { Movement } from '../types.ts';
import { r2, body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function operationsRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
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

  return null;
}
