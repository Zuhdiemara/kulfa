// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { isLocked } from '../close.ts';
import { can, require, sees, separate } from '../auth.ts';
import { positions } from '../ledger.ts';
import { audit, putMovement, putOutbox, uid } from '../store.ts';
import { countDoc } from '../posconnector.ts';
import { drainOutbox } from '../integrations.ts';
import { r2, body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function countsRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Spot counts: counted on the phone, approved by someone else, then posted as adjustments --------------------------
  if (p === '/api/counts' && M === 'GET') {
    const rows = (await db.prepare("SELECT * FROM stock_counts WHERE sb = ? AND kind IN ('spot', 'closing') ORDER BY count_date DESC LIMIT 50").bind(S).all<any>()).results.filter((c) => sees(user, c.location_id));
    const lines = rows.length ? (await db.prepare('SELECT * FROM stock_count_lines WHERE sb = ?').bind(S).all<any>()).results : [];
    return ok({ counts: rows.map((c) => ({ ...c, lines: lines.filter((l) => l.count_id === c.id) })), can_approve: can(user, 'movement_reverse') });
  }
  if (p === '/api/counts' && M === 'POST') {
    const b = await body(req);
    if (!loc(b.location) || !sees(user, b.location) || !(can(user, 'waste_log') || can(user, 'transfer_receive'))) return bad('You can count only at your own locations.', 403);
    const lines = (Array.isArray(b.lines) ? b.lines : []).filter((l: any) => d.items.some((i) => i.id === l.item_id) && Number(l.qty) >= 0 && l.qty !== '' && l.qty != null).slice(0, 60);
    if (!lines.length) return bad('Count at least one item');
    // A closing count (stocktake) is dated the last day of a period; a spot count is dated now.
    const kind = b.kind === 'closing' ? 'closing' : 'spot';
    const day = kind === 'closing' ? String(b.count_date || '') : at.slice(0, 10);
    if (kind === 'closing' && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > d.today)) return bad('A closing count needs its date (the last day of the period, not in the future).');
    if (isLocked(d, day)) return bad(`That date is in a closed period (closed through ${d.locked_through}).`, 409);
    const countAt = kind === 'closing' ? `${day}T23:59:00` : at;
    const pos = positions(d, kind === 'closing' ? countAt : undefined), id = uid('CNT');
    const detail = lines.map((l: any) => ({ item_id: l.item_id, counted: r2(Number(l.qty)), book: pos.find((x) => x.location === b.location && x.item_id === l.item_id)?.on_hand ?? 0 }));
    await db.batch([db.prepare('INSERT INTO stock_counts (sb, id, location_id, count_date, kind, status, counted_by, approved_by) VALUES (?,?,?,?,?,?,?,?)').bind(S, id, b.location, countAt, kind, 'submitted', user.id, null),
      ...detail.map((x: any) => db.prepare('INSERT INTO stock_count_lines (sb, count_id, item_id, qty_base) VALUES (?,?,?,?)').bind(S, id, x.item_id, x.counted)),
      audit(db, S, user, 'count_submitted', 'count', id, { location: b.location, kind, date: day, lines: detail })]);
    return ok({ id, lines: detail.map((x: any) => ({ ...x, difference: r2(x.counted - x.book) })) });
  }
  const cntM = p.match(/^\/api\/counts\/(CNT-[A-Z0-9]+)\/(approve|reject)$/);
  if (cntM && M === 'POST') {
    require(user, 'movement_reverse');
    const c = await db.prepare("SELECT * FROM stock_counts WHERE sb = ? AND id = ? AND kind IN ('spot', 'closing')").bind(S, cntM[1]).first<any>();
    if (!c) return bad('No such count', 404);
    if (c.status !== 'submitted') return bad(`This count is already ${c.status}.`, 409);
    const sod = separate(user.id, c.counted_by); if (sod) return bad(sod, 403);
    const stmts: D1PreparedStatement[] = [db.prepare('UPDATE stock_counts SET status = ?, approved_by = ? WHERE sb = ? AND id = ?').bind(cntM[2] === 'approve' ? 'approved' : 'rejected', user.id, S, c.id)];
    let posted = 0;
    if (cntM[2] === 'approve') {
      const lines = (await db.prepare('SELECT * FROM stock_count_lines WHERE sb = ? AND count_id = ?').bind(S, c.id).all<any>()).results, pos = positions(d, c.kind === 'closing' ? c.count_date : undefined);
      for (const l of lines) {
        const diff = r2(l.qty_base - (pos.find((x) => x.location === c.location_id && x.item_id === l.item_id)?.on_hand ?? 0));
        if (Math.abs(diff) < 0.001) continue;
        posted++;
        stmts.push(putMovement(db, S, { id: uid('MV'), type: 'count_adjustment', item_id: l.item_id, qty_base: diff, from_loc: c.location_id, event_at: c.count_date, recorded_at: at, ref_type: 'spot_count', ref_id: c.id, actor: c.counted_by, approved_by: user.id, idem_key: `count:${c.id}:${l.item_id}` }));
      }
    }
    stmts.push(audit(db, S, user, `count_${cntM[2]}d`, 'count', c.id, { adjustments: posted }));
    if (cntM[2] === 'approve') {
      const lines = (await db.prepare('SELECT item_id, qty_base FROM stock_count_lines WHERE sb = ? AND count_id = ?').bind(S, c.id).all<any>()).results;
      stmts.push(putOutbox(db, S, 'pos.stock_count', countDoc(d, c, lines)));
    }
    await db.batch(stmts);
    if (cntM[2] === 'approve') waitUntil(drainOutbox(db, env));
    return ok({ ok: true, adjustments: posted });
  }

  return null;
}
