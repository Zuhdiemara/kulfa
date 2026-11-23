// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { finality } from '../close.ts';
import { anomalies } from '../anomalies.ts';
import { can, require, sees, visibleLocations } from '../auth.ts';
import { breakEven, canonical, costRun, drivers, groupRun, unitCosts, versionOn } from '../cost.ts';
import { positions } from '../ledger.ts';
import { duplicateProposals } from '../matching.ts';
import { confirmationStats, overdue } from '../transfers.ts';
import { r2, recipeCoverage } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function dashboardsRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Dashboards -----------------------------------------------------------------------------------------------------
  if (p === '/api/overview') {
    require(user, 'view_group');
    const g = groupRun(d);
    const brand = url.searchParams.get('brand');
    if (brand && !(d.brands || []).some((b) => b.id === brand)) return bad('Unknown brand');
    const branches = g.runs.filter((r) => r.kind === 'branch' && (!brand || loc(r.location_id)?.brand_id === brand)).map((r) => ({ location: r.location_id, name: name(r.location_id), brand_id: loc(r.location_id)?.brand_id ?? null, net_sales: r.net_sales, ...r.totals, confidence: r.confidence, gaps: r.gaps.length, top: drivers(d, r, 3) }));
    // Company → brand → branch: each brand's branches added up (shared sites such as the warehouse stay at company level).
    const brands = (d.brands || []).map((b) => {
      const rs = g.runs.filter((r) => r.kind === 'branch' && loc(r.location_id)?.brand_id === b.id), net = rs.reduce((a, r) => a + r.net_sales, 0);
      const act = rs.reduce((a, r) => a + r.totals.actual_value, 0), theo = rs.reduce((a, r) => a + r.totals.theo_value, 0);
      return { id: b.id, name_en: b.name_en, name_ar: b.name_ar, branches: rs.length, net_sales: Math.round(net * 100) / 100, actual_pct: net ? Math.round(act / net * 1e4) / 100 : null, theo_pct: net ? Math.round(theo / net * 1e4) / 100 : null, variance_value: Math.round((act - theo) * 100) / 100 };
    });
    const ck = g.runs.find((r) => r.kind === 'kitchen') || null;
    const coverage = recipeCoverage(d);
    return ok({ finality: finality(d), brands, brand: brand || null, period: [d.period_from, d.period_to], valuation: (ck || g.runs[0])?.method.label ?? '', group: { net_sales: g.net_sales, actual_pct: g.actual_pct, theo_pct: g.theo_pct, variance_value: g.variance_value, note: g.note }, branches,
      kitchen: ck ? { location: ck.location_id, variance_value: ck.totals.variance_value, top: drivers(d, ck, 3) } : null,
      kpis: { confirmation: confirmationStats(d, d.period_from, d.period_to), overdue_transfers: overdue(d, `${d.today}T12:00:00`, d.policy.transfer_sla_hours).length,
        invoices_in_review: d.invoices.filter((i) => i.status === 'review').length, active_items: d.items.filter((i) => i.status === 'active' && i.kind === 'raw').length,
        duplicate_proposals: duplicateProposals(d).length, recipe_coverage_pct: coverage.pct, open_alerts: d.alerts.filter((a) => a.status === 'open').length },
      alerts: d.alerts.slice(0, 8) });
  }
  if (p === '/api/brief') {
    const l = url.searchParams.get('loc') || visibleLocations(user, d.locations.filter((x) => x.kind === 'branch').map((x) => x.id))[0];
    if (!l || !sees(user, l)) return bad('Choose one of your locations', 403);
    const r = costRun(d, l), y = d.period_to;
    const uc = unitCosts(d, d.period_from, d.period_to, d.policy.valuation);
    const ySales = d.sales.filter((s) => s.location_id === l && s.sale_date === y);
    let yTheo = 0;
    for (const s of ySales) { const rc = d.recipes.find((x) => x.menu_item_id === s.menu_item_id && x.kind !== 'prep'), v = rc ? versionOn(rc, y) : null; if (v) for (const ln of v.lines) { const it = d.items.find((i) => i.id === canonical(d, ln.item_id)); if (it?.food !== false) yTheo += ln.qty_base * s.qty * (uc[canonical(d, ln.item_id)] || 0); } }
    const yNet = ySales.filter((s) => s.flag === 'normal' || s.flag === 'refund').reduce((a, s) => a + s.net, 0);
    const toReceive = d.transfers.filter((t) => t.to_loc === l && ['dispatched', 'partially_received'].includes(t.status));
    const actions: { en: string; ar: string; view: string }[] = [];
    if (toReceive.length && can(user, 'transfer_receive')) actions.push({ en: `Confirm receipt of ${toReceive.map((t) => t.code).join(', ')}`, ar: `أكّد استلام ${toReceive.map((t) => t.code).join('، ')}`, view: 'transfers' });
    const inv = d.invoices.filter((i) => i.status === 'review' && (i.location_id === l));
    if (inv.length) actions.push({ en: `${inv.length} invoice(s) for this site waiting for review`, ar: `${inv.length} فاتورة لهذا الموقع بانتظار المراجعة`, view: 'invoices' });
    return ok({ location: l, name: name(l), yesterday: { date: y, net_sales: r2(yNet), theo_cost: r2(yTheo), theo_pct: yNet ? r2(yTheo / yNet * 100) : null, covers: ySales.filter((s) => s.flag === 'normal').reduce((a, s) => a + s.qty, 0) },
      period: { from: r.period_from, to: r.period_to, ...r.totals, net_sales: r.net_sales, confidence: r.confidence, complete: r.complete }, drivers: drivers(d, r, 3), gaps: r.gaps,
      to_receive: toReceive.map((t) => ({ id: t.id, code: t.code, from: t.from_loc, status: t.status, lines: t.lines.length })), actions,
      alerts: d.alerts.filter((a) => a.kind === 'price_change').slice(0, 3), note: 'Actual food cost needs a count: it is shown for the period between the last two approved counts. Yesterday shows expected (theoretical) cost from sales.', note_ar: 'تكلفة الطعام الفعلية تحتاج جردًا: تُعرض للفترة بين آخر جردين معتمدين. ويعرض «أمس» التكلفة المتوقعة (النظرية) من المبيعات.' });
  }
  if (p === '/api/cost') {
    const l = url.searchParams.get('loc') || d.locations.find((x) => x.kind === 'branch' && sees(user, x.id))?.id || d.locations.find((x) => sees(user, x.id))?.id || '';
    if (!loc(l)) return bad('Unknown location');
    if (!sees(user, l)) return bad('This location is outside your access.', 403);
    // A closed period is served from its stored final run; anything else is computed now and marked provisional (F-1, F-2).
    const qf = url.searchParams.get('from'), qt = url.searchParams.get('to');
    const closed = qf && qt ? (d.closes || []).find((x) => x.status === 'closed' && x.period_from === qf && x.period_to === qt) : null;
    if (closed) {
      const row = await db.prepare('SELECT cost_run FROM period_snapshots WHERE sb = ? AND close_id = ? AND location_id = ?').bind(S, closed.id, l).first<{ cost_run: string }>();
      if (!row) return bad('No stored result for this location in that close', 404);
      const r = JSON.parse(row.cost_run);
      return ok({ run: r, drivers: [], break_even: null, name: name(l), finality: { status: 'final', locked_through: d.locked_through, period: [qf, qt], close_id: closed.id, en: `Final: closed on ${closed.closed_at.slice(0, 10)}.`, ar: `نهائي: أُقفلت في ${closed.closed_at.slice(0, 10)}.` }, closes: (d.closes || []).filter((x) => x.status === 'closed') });
    }
    const okDay = (x: string | null) => !!x && /^\d{4}-\d{2}-\d{2}$/.test(x);
    if ((qf || qt) && (!okDay(qf) || !okDay(qt) || qf! > qt! || (d.locked_through && qf! <= d.locked_through))) return bad('Choose an open period after the last close, or a closed period from the list.');
    const r = qf && qt ? costRun(d, l, qf, qt) : costRun(d, l);
    return ok({ run: r, drivers: drivers(d, r, 8), break_even: r.kind === 'branch' ? breakEven(d, r) : null, name: name(l), finality: finality(d, r.period_from, r.period_to), closes: (d.closes || []).filter((x) => x.status === 'closed') });
  }
  if (p === '/api/cost/lineage') {
    const l = url.searchParams.get('loc')!, item = url.searchParams.get('item')!;
    if (!sees(user, l)) return bad('This location is outside your access.', 403);
    const r = costRun(d, l), line = r.lines.find((x) => x.item_id === item);
    if (!line) return bad('No such line');
    const mv = d.movements.filter((m) => canonical(d, m.item_id) === item && (m.to_loc === l || m.from_loc === l) && m.event_at >= `${r.period_from}T00:00:00` && m.event_at <= `${r.period_to}T23:59:59` && m.type !== 'count_adjustment');
    const recipes = d.recipes.filter((rc) => rc.versions.some((v) => v.lines.some((x) => canonical(d, x.item_id) === item))).map((rc) => ({ id: rc.id, name: rc.name_en, qty: versionOn(rc, r.period_to)?.lines.find((x) => canonical(d, x.item_id) === item)?.qty_base }));
    return ok({ line, counts: { opening: r.lineage.opening_count, closing: r.lineage.closing_count }, movements: mv.slice(0, 200), recipes, method: r.method });
  }
  if (p === '/api/anomalies') return ok({ anomalies: anomalies(d, user) });
  if (p === '/api/inventory') {
    const l = url.searchParams.get('loc') || visibleLocations(user, d.locations.map((x) => x.id))[0];
    if (!sees(user, l)) return bad('This location is outside your access.', 403);
    const uc = unitCosts(d, d.period_from, d.period_to, d.policy.valuation);
    const rows = positions(d).filter((x) => x.location === l && (x.on_hand || x.in_transit || x.reserved)).map((x) => { const it = d.items.find((i) => i.id === x.item_id); return { ...x, name_en: it?.name_en, name_ar: it?.name_ar, unit: it?.base_unit, status: it?.status, value: r2(x.on_hand * (uc[canonical(d, x.item_id)] || 0)) }; });
    return ok({ location: l, name: name(l), rows: rows.sort((a, b) => (a.name_en || '').localeCompare(b.name_en || '')), note: loc(l)?.kind === 'branch' ? 'Branch positions are as of the last approved count plus movements since; sales are not booked item by item, so between counts the on-hand figure overstates what is on the shelf.' : null });
  }

  return null;
}
