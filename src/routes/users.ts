// People and access (assessment S-4): the administrator sees who has access, invites people by email, changes a role
// or the locations, and removes access. Nobody can change their own access, and the last administrator stays.
import { listAccess, ROLES, type AccessRow } from '../access.ts';
import { require } from '../auth.ts';
import { authMode, mfaRoles } from '../sso.ts';
import { audit, now } from '../store.ts';
import { body } from '../shared.ts';
import type { Role } from '../types.ts';
import type { Ctx } from './ctx.ts';

export async function usersRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, p, M, d, user, db, S, ok, bad } = c;
  if (p !== '/api/users') return null;
  require(user, 'user_admin');
  const rows = await listAccess(db, S);
  // Everyone known: people who signed in or were invited, and (in the demo) the personas, with their effective access.
  const people = (): (AccessRow & { effective_role: Role | null; effective_locations: string[] })[] => {
    const out = rows.map((r) => { const u = d.users.find((x) => x.id === r.user_id); return { ...r, effective_role: r.role || u?.role || null, effective_locations: r.locations?.length ? r.locations : u?.locations || [] }; });
    for (const u of d.users) if (!out.some((r) => r.user_id === u.id)) out.push({ user_id: u.id, email: null, name: u.name, role: null, locations: null, active: true, source: authMode(env) === 'demo' ? 'demo persona' : 'idp', mfa: false, last_seen: null, updated_by: null, updated_at: null, effective_role: u.role, effective_locations: u.locations });
    return out;
  };
  if (M === 'GET') return ok({ people: people(), roles: ROLES, locations: d.locations.map((l) => ({ id: l.id, name_en: l.name_en, name_ar: l.name_ar })), mfa_roles: mfaRoles(env as any), me: user.id });
  if (M !== 'POST') return null;
  const b = await body(req);
  const email = b.email ? String(b.email).trim().toLowerCase() : null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad('Enter a valid email address.');
  const id = b.user_id ? String(b.user_id) : email ? `INVITE:${email}` : '';
  if (!id) return bad('Choose a person or enter the email of the person to invite.');
  if (id === user.id) return bad('You cannot change your own access. Ask another administrator.', 403);
  const role = b.role == null || b.role === '' ? null : String(b.role) as Role;
  if (role && !ROLES.includes(role)) return bad('Unknown role.');
  const locs: string[] | null = Array.isArray(b.locations) ? b.locations.map(String) : null;
  if (locs && locs.some((l) => l !== '*' && !d.locations.some((x) => x.id === l))) return bad('Unknown location in the list.');
  const active = b.active == null ? true : !!b.active;
  const all = people(), cur = all.find((x) => x.user_id === id);
  if (!cur && !email) return bad('No such person.', 404);
  if (id.startsWith('INVITE:') && !role) return bad('An invitation needs a role.');
  // The last administrator stays an administrator.
  const admins = all.filter((x) => x.active && x.effective_role === 'admin');
  if (cur?.effective_role === 'admin' && (!active || (role && role !== 'admin')) && admins.length <= 1) return bad('This is the last administrator. Make someone else an administrator first.', 409);
  const at = now();
  await db.batch([
    db.prepare(`INSERT INTO user_access (sb, user_id, email, name, role, locations, active, source, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (sb, user_id) DO UPDATE SET role = excluded.role, locations = excluded.locations, active = excluded.active, email = COALESCE(excluded.email, email), name = COALESCE(excluded.name, name), updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(S, id, email ?? cur?.email ?? null, b.name ? String(b.name).slice(0, 120) : cur?.name ?? null, role, locs ? JSON.stringify(locs) : null, active ? 1 : 0, cur?.source || (id.startsWith('INVITE:') ? 'invite' : 'override'), user.id, at),
    audit(db, S, user, active ? (cur ? 'access_changed' : 'person_invited') : 'access_removed', 'user', id, { role, locations: locs, active, before: cur ? { role: cur.effective_role, locations: cur.effective_locations, active: cur.active } : null })]);
  return ok({ ok: true, people: people().map((x) => (x.user_id === id ? { ...x, role, locations: locs, active } : x)) });
}
