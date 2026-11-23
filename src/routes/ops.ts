// Operations status for the administrator and the cost controller (assessment INF-4).
import { can, Denied } from '../auth.ts';
import { opsStatus } from '../ops.ts';
import type { Ctx } from './ctx.ts';

export async function opsRoutes(c: Ctx): Promise<Response | null> {
  if (c.p !== '/api/ops/status' || c.M !== 'GET') return null;
  if (!can(c.user, 'policy_edit') && !can(c.user, 'user_admin')) throw new Denied('Operations status is for the administrator and the cost controller.');
  return c.ok(await opsStatus(c.db, c.S, c.d));
}
