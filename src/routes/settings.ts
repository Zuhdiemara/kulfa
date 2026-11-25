// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { KINDS } from '../ai/autopilot.ts';
import { can, Denied, require, sees } from '../auth.ts';
import { costRun } from '../cost.ts';
import { DEFAULT_POLICY } from '../seed.ts';
import { audit, putOutbox, uid } from '../store.ts';
import type { Policy } from '../types.ts';
import { drainOutbox } from '../integrations.ts';
import { halalas } from '../money.ts';
import { body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function settingsRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Settings, audit, exports, templates ------------------------------------------------------------------------------
  if (p === '/api/settings' && M === 'GET') return ok({ policy: d.policy, defaults: DEFAULT_POLICY, can_edit: can(user, 'policy_edit') });
  if (p === '/api/settings' && M === 'POST') {
    require(user, 'policy_edit');
    const b = await body(req), cur = d.policy, next: Policy = structuredClone(cur);
    const set = (k: keyof Policy, ok: (v: any) => boolean) => { if (k in b) { if (!ok(b[k])) throw new Denied(`Invalid value for ${String(k)}`); (next as any)[k] = b[k]; } };
    set('valuation', (v) => ['weighted_average', 'latest_price'].includes(v));
    set('vat_rate', (v) => v === null || (typeof v === 'number' && v >= 0 && v < 1));
    set('vat_confirmed', (v) => typeof v === 'boolean');
    set('staff_meals', (v) => ['consumption_only', 'excluded'].includes(v));
    set('refunds', (v) => ['consumption_kept', 'consumption_reversed'].includes(v));
    set('packaging_in_food_cost', (v) => typeof v === 'boolean');
    set('pos_patterns_enabled', (v) => typeof v === 'boolean');
    set('event_food_cost_pct', (v) => typeof v === 'number' && v >= 10 && v <= 60);
    set('autopilot', (v) => v && typeof v === 'object' && Object.entries(v).every(([k, x]) => KINDS.some((z) => z.kind === k) && typeof x === 'boolean'));
    for (const k of ['price_alert_pct', 'variance_alert_pts', 'transfer_sla_hours', 'cash_cap_daily', 'review_days'] as const) set(k, (v) => typeof v === 'number' && v >= 0 && v <= 100000);
    set('history', (v) => Array.isArray(v) && v.length <= 240 && v.every((r: any) => r && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.month) && loc(r.location_id) && [r.target_pct, r.actual_pct].every((x) => typeof x === 'number' && x > 0 && x < 100)));
    for (const k of ['targets', 'fixed_costs', 'other_variable_pct'] as const) set(k, (v) => v && typeof v === 'object' && Object.entries(v).every(([l, x]) => loc(l) && (x === null || (typeof x === 'number' && x >= 0 && x < 10_000_000))));
    await db.batch([db.prepare('INSERT OR REPLACE INTO settings (sb, key, value) VALUES (?,?,?)').bind(S, 'policy', JSON.stringify(next)), putOutbox(db, S, 'policy.changed', { by: user.id, keys: Object.keys(b), summary: 'Cost policy changed', summary_ar: 'تغيّرت سياسة التكلفة' }), audit(db, S, user, 'policy_changed', 'settings', 'policy', { before: cur, after: next })]);
    waitUntil(drainOutbox(db, env));
    return ok({ policy: next });
  }
  if (p === '/api/audit') {
    require(user, 'audit_view');
    const rows = (await db.prepare('SELECT * FROM audit_events WHERE sb = ? ORDER BY at DESC LIMIT 200').bind(S).all<any>()).results;
    const runs = (await db.prepare('SELECT * FROM agent_runs WHERE sb = ? ORDER BY at DESC LIMIT 50').bind(S).all<any>()).results;
    return ok({ events: rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })), agent_runs: runs.map((r) => ({ ...r, tools: JSON.parse(r.tools) })) });
  }
  if (p === '/api/export/cost.csv') {
    const l = url.searchParams.get('loc') || d.locations.find((x) => x.kind === 'branch' && sees(user, x.id))?.id || d.locations.find((x) => sees(user, x.id))?.id || '';
    if (!sees(user, l) || !loc(l)) return bad('This location is outside your access.', 403);
    const r = costRun(d, l);
    const head = ['item_id', 'item', 'unit', 'opening', 'receipts', 'transfers_in', 'production_out', 'transfers_out', 'returns', 'closing', 'actual_qty', 'theo_qty', 'waste_qty', 'unit_cost', 'actual_value', 'theo_value', 'variance_value', 'unexplained_value'];
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = r.lines.map((x) => [x.item_id, x.name_en, x.unit, x.opening, x.receipts, x.transfers_in, x.production_out, x.transfers_out, x.returns, x.closing, x.actual_qty, x.theo_qty, x.waste_qty, x.unit_cost, x.actual_value, x.theo_value, x.variance_value, x.unexplained_value].map(esc).join(','));
    const meta = `# ${name(l)} ${r.period_from}..${r.period_to}; engine ${r.engine_version}; valuation: ${r.method.label}; fictional demo data`;
    return new Response([meta, head.join(','), ...rows].join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="food-cost-${l}-${r.period_to}.csv"` } });
  }
  if (p === '/api/import/pos' && M === 'POST') {
    require(user, 'policy_edit');
    const b = await body(req), text = String(b.csv || '').slice(0, 200_000);
    const rows = text.split(/\r?\n/).filter((x) => x.trim() && !x.startsWith('#'));
    const head = rows.shift()?.split(',').map((x) => x.trim()) || [];
    const need = ['sale_date', 'location_id', 'menu_item_id', 'qty', 'gross', 'discount', 'vat', 'net', 'flag'];
    if (need.some((k) => !head.includes(k))) return bad(`The header must have: ${need.join(', ')}`);
    const errors: string[] = [], good: any[] = [], seen = new Set<string>();
    const e: string[] = [];
    rows.forEach((line, i) => {
      const c = line.split(','), o: any = Object.fromEntries(head.map((k, j) => [k, (c[j] || '').trim()]));
      const n = (k: string) => Number(o[k]);
      e.length = 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(o.sale_date)) e.push('date');
      if (!loc(o.location_id) || loc(o.location_id)!.kind !== 'branch') e.push('location');
      if (!d.menu.some((m) => m.id === o.menu_item_id)) e.push('menu item');
      if (['qty', 'gross', 'discount', 'vat', 'net'].some((k) => !isFinite(n(k)))) e.push('number');
      else if (Math.abs(n('gross') - n('discount') - n('vat') - n('net')) > 0.05) e.push('gross − discount − VAT ≠ net');
      if (!['normal', 'staff_meal', 'comp', 'refund'].includes(o.flag)) e.push('flag');
      const key = `${o.location_id}|${o.sale_date}|${o.menu_item_id}|${o.flag}`;
      if (seen.has(key) || d.sales.some((s) => `${s.location_id}|${s.sale_date}|${s.menu_item_id}|${s.flag}` === key)) e.push('duplicate row');
      seen.add(key);
      if (e.length) errors.push(`Row ${i + 2}: ${e.join(', ')}`); else good.push(o);
    });
    if (!b.commit || errors.length) return ok({ preview: true, valid: good.length, errors: errors.slice(0, 50), committed: false });
    const id = uid('IMP');
    await db.batch([db.prepare('INSERT INTO pos_imports (sb, id, source, period_from, period_to, rows, imported_by, imported_at) VALUES (?,?,?,?,?,?,?,?)').bind(S, id, 'csv', good.map((g) => g.sale_date).sort()[0], good.map((g) => g.sale_date).sort().pop(), good.length, user.id, at),
      ...good.map((g) => db.prepare('INSERT INTO sales_lines (sb, import_id, location_id, sale_date, menu_item_id, qty, gross, discount, vat, net, flag, gross_halalas, discount_halalas, vat_halalas, net_halalas) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(S, id, g.location_id, g.sale_date, g.menu_item_id, +g.qty, +g.gross, +g.discount, +g.vat, +g.net, g.flag, halalas(+g.gross), halalas(+g.discount), halalas(+g.vat), halalas(+g.net))),
      audit(db, S, user, 'pos_imported', 'pos_import', id, { rows: good.length })]);
    return ok({ committed: true, rows: good.length, id });
  }
  return null;
}
