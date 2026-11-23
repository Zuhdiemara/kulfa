// Forecast quality (AI-2) and price what-ifs (AI-3) as screens and API, next to the assistant's answers.
import { can, Denied, sees } from '../auth.ts';
import { backtest, itemsFor, whatIfPrice } from '../insights.ts';
import { body } from '../shared.ts';
import type { Ctx } from './ctx.ts';

export async function insightsRoutes(c: Ctx): Promise<Response | null> {
  const { req, url, p, M, d, user, ok, bad } = c;
  if (p === '/api/ai/backtest' && M === 'GET') {
    const l = url.searchParams.get('loc') || d.locations.find((x) => x.kind === 'branch' && sees(user, x.id))?.id;
    if (!l || !d.locations.some((x) => x.id === l)) return bad('Choose a location');
    if (!sees(user, l) || !(can(user, 'recommend_view') || can(user, 'view_group') || can(user, 'waste_log'))) throw new Denied('Forecast quality is for planning roles at this location.');
    return ok(backtest(d, l, Math.min(20, Number(url.searchParams.get('top')) || 8), Math.min(28, Number(url.searchParams.get('days')) || 14)));
  }
  if (p === '/api/ai/what-if' && M === 'POST') {
    if (!can(user, 'view_group') && user.role !== 'branch_manager') throw new Denied('Price scenarios need a group or branch manager role.');
    const b = await body(req), pct = Number(b.pct);
    const items = Array.isArray(b.item_ids) ? d.items.filter((i) => b.item_ids.includes(i.id)) : itemsFor(d, String(b.phrase || ''));
    if (!items.length) return bad('Choose at least one item (or a name such as “chicken”).');
    if (!Number.isFinite(pct) || Math.abs(pct) > 200) return bad('Give a change between −200% and +200%.');
    const w = whatIfPrice(d, items, pct);
    return ok({ ...w, branches: w.branches.filter((x) => sees(user, x.location)) });
  }
  return null;
}
