// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { accessFor, applyAccess } from '../access.ts';
import { permissions, visibleLocations } from '../auth.ts';
import { groqKeys } from '../llm.ts';
import { audit, sandbox } from '../store.ts';
import { appEnv, dataSource } from '../platform.ts';
import { authMode } from '../sso.ts';
import { VERSION, json, cookie, setCookie, withCookies, body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function sessionRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Session (demo sign-in: choose a persona) --------------------------------------------------------------------------
  if (p === '/api/session' && M === 'POST' && authMode(env) !== 'demo') return bad('Roles come from your company sign-in here.', 403);
  if (p === '/api/session' && M === 'POST') {
    const want = (await body(req)).user, u = d.users.find((x) => x.id === want);
    if (!u) return bad('Unknown user');
    if (!applyAccess(u, await accessFor(db, S, u.id))) return bad('This person’s access was removed by the administrator.', 403);
    await db.batch([audit(db, S, u, 'sign_in', 'user', u.id)]);
    return withCookies(json({ ok: true }), [...(headers['set-cookie'] ? [headers['set-cookie']] : []), setCookie('kulfa_user', u.id)]);
  }
  if (p === '/api/session') {
    const all = d.locations.map((l) => l.id);
    return ok({ version: VERSION, sandbox: S, today: d.today, period: [d.period_from, d.period_to], user, permissions: permissions(user.role), users: authMode(env) === 'demo' ? d.users : [user],
      locations: d.locations.filter((l) => visibleLocations(user, all).includes(l.id)), all_locations: d.locations, ai: groqKeys(env).length > 0 || !!env.AI,
      platform: { app_env: appEnv(env), auth_mode: authMode(env), data_source: dataSource(env), logout: authMode(env) === 'oidc' ? '/api/auth/logout' : null } });
  }

  return null;
}
