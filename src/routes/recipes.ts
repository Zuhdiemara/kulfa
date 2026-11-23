// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { can, require } from '../auth.ts';
import { versionOn } from '../cost.ts';
import { addDays } from '../dates.ts';
import { audit, uid } from '../store.ts';
import { r2, body, recipeCoverage } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function recipesRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Recipes -------------------------------------------------------------------------------------------------------
  if (p === '/api/recipes' && M === 'GET') {
    const cov = recipeCoverage(d);
    return ok({ recipes: d.recipes.map((r) => ({ ...r, menu: d.menu.find((m) => m.id === r.menu_item_id) || null })), menu: d.menu, items: d.items.filter((i) => i.status === 'active'), coverage: cov, can_edit: can(user, 'policy_edit') });
  }
  if (p === '/api/recipes' && M === 'POST') {
    require(user, 'policy_edit');
    const b = await body(req);
    const menu = d.menu.find((m) => m.id === b.menu_item_id);
    if (!menu) return bad('Choose a menu item');
    const lines = (Array.isArray(b.lines) ? b.lines : []).filter((l: any) => d.items.some((i) => i.id === l.item_id && i.status === 'active') && Number(l.qty) > 0).slice(0, 40);
    if (!lines.length) return bad('Add at least one ingredient');
    const from = /^\d{4}-\d{2}-\d{2}$/.test(b.effective_from) ? b.effective_from : d.today;
    const note = String(b.note || '').slice(0, 200);
    let r = d.recipes.find((x) => x.menu_item_id === menu.id && x.kind !== 'prep');
    const stmts: D1PreparedStatement[] = [];
    if (!r) { r = { id: uid('R'), kind: menu.category === 'events' ? 'event' : 'menu', menu_item_id: menu.id, name_en: menu.name_en, versions: [] }; stmts.push(db.prepare('INSERT INTO recipes (sb, id, kind, menu_item_id, output_item_id, name_en) VALUES (?,?,?,?,?,?)').bind(S, r.id, r.kind, menu.id, null, menu.name_en)); }
    const version = Math.max(0, ...r.versions.map((v) => v.version)) + 1;
    // The previous version ends the day before the new one starts (effective dating, nothing is overwritten).
    const prev = versionOn(r, from);
    if (prev) stmts.push(db.prepare('INSERT OR REPLACE INTO recipe_versions (sb, id, recipe_id, version, effective_from, effective_to, yield_pct, output_qty, approved_by, note) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, prev.id, r.id, prev.version, prev.effective_from, addDays(from, -1), prev.yield_pct, prev.output_qty, prev.approved_by ?? null, prev.note ?? null),
      ...prev.lines.map((l) => db.prepare('INSERT OR REPLACE INTO recipe_lines (sb, version_id, item_id, qty_base) VALUES (?,?,?,?)').bind(S, prev.id, l.item_id, l.qty_base)));
    const vid = `${r.id}-v${version}`;
    stmts.push(db.prepare('INSERT INTO recipe_versions (sb, id, recipe_id, version, effective_from, effective_to, yield_pct, output_qty, approved_by, note) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, vid, r.id, version, from, null, 100, 1, user.id, note),
      ...lines.map((l: any) => db.prepare('INSERT INTO recipe_lines (sb, version_id, item_id, qty_base) VALUES (?,?,?,?)').bind(S, vid, l.item_id, r2(Number(l.qty) * 1000) / 1000)),
      audit(db, S, user, 'recipe_version_added', 'recipe', r.id, { version, effective_from: from, lines: lines.length, note }));
    await db.batch(stmts);
    return ok({ recipe: r.id, version, effective_from: from });
  }

  return null;
}
