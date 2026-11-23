// The administrator's decisions about people (assessment S-4), applied on every request: a removed person is refused
// at once (not when the session ends), and a changed role or location list takes effect on the next request.
import type { Role, User } from './types.ts';

export const ROLES: Role[] = ['ceo', 'cost_controller', 'procurement', 'warehouse', 'branch_manager', 'receiver', 'driver', 'kitchen', 'admin'];
export interface AccessRow { user_id: string; email: string | null; name: string | null; role: Role | null; locations: string[] | null; active: boolean; source: string; mfa: boolean; last_seen: string | null; updated_by: string | null; updated_at: string | null }
const row = (r: any): AccessRow => ({ ...r, active: !!r.active, mfa: !!r.mfa, locations: r.locations ? JSON.parse(r.locations) : null });

export async function accessFor(db: D1Database, sb: string, userId: string, email?: string | null): Promise<AccessRow | null> {
  // An empty email never matches (emails are stored lower-case or null). Plain comparisons keep the SQL portable.
  const r = await db.prepare("SELECT * FROM user_access WHERE sb = ? AND (user_id = ? OR (email = ? AND email <> '')) ORDER BY CASE WHEN user_id = ? THEN 0 ELSE 1 END LIMIT 1")
    .bind(sb, userId, (email || '').toLowerCase(), userId).first<any>();
  return r ? row(r) : null;
}
/** The person after the administrator's decisions; null when access was removed. */
export function applyAccess<U extends User>(u: U, a: AccessRow | null): U | null {
  if (!a) return u;
  if (!a.active) return null;
  return { ...u, role: a.role || u.role, locations: a.locations?.length ? a.locations : u.locations };
}
export const recordSignIn = (db: D1Database, sb: string, u: User, email: string | null, mfa: boolean, at: string) =>
  db.prepare(`INSERT INTO user_access (sb, user_id, email, name, active, source, mfa, last_seen) VALUES (?,?,?,?,1,'idp',?,?)
    ON CONFLICT (sb, user_id) DO UPDATE SET email = COALESCE(excluded.email, email), name = excluded.name, mfa = excluded.mfa, last_seen = excluded.last_seen`)
    .bind(sb, u.id, email ? email.toLowerCase() : null, u.name, mfa ? 1 : 0, at).run();
export async function listAccess(db: D1Database, sb: string): Promise<AccessRow[]> {
  return (await db.prepare('SELECT * FROM user_access WHERE sb = ? ORDER BY COALESCE(last_seen, updated_at) DESC').bind(sb).all<any>()).results.map(row);
}
