// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { can, require } from '../auth.ts';
import { duplicateProposals } from '../matching.ts';
import { audit, putItem, putMerge } from '../store.ts';
import type { Ctx } from './ctx.ts';


export async function masterRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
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

  return null;
}
