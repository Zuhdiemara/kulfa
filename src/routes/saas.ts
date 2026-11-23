// Running Kulfa as a service: the company's plan and metered usage (SaaS-1), and onboarding with restaurant
// business templates (SaaS-2).
import { can, Denied, require } from '../auth.ts';
import { appEnv, dataSource } from '../platform.ts';
import { overLimit, planOf, usageCsv, usageOf } from '../plans.ts';
import { authMode } from '../sso.ts';
import { audit, readMaster } from '../store.ts';
import { body } from '../shared.ts';
import { applyTemplate, BUSINESS_TYPES } from '../templates.ts';
import type { Ctx } from './ctx.ts';

export async function saasRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, ok, bad } = c;
  const viewer = () => { if (!can(user, 'view_group') && !can(user, 'policy_edit')) throw new Denied('Plan and onboarding are for executives, the cost controller and administrators.'); };
  if (p === '/api/platform/plan' && M === 'GET') {
    viewer();
    const plan = planOf(env as any), use = await usageOf(db, S, d);
    const metric = (k: 'locations' | 'users' | 'invoices' | 'ai_usd' | 'docs_gb', lim: number | null) => ({ used: use[k], limit: lim, pct: lim ? Math.round((use[k] / lim) * 100) : null });
    return ok({ plan, usage: use, metrics: { locations: metric('locations', plan.locations), users: metric('users', plan.users), invoices: metric('invoices', plan.invoices_month), ai_usd: metric('ai_usd', plan.ai_monthly_usd), docs_gb: metric('docs_gb', plan.docs_gb) },
      note: 'The plan is set by your provider. Prices are in your service agreement.' });
  }
  if (p === '/api/platform/usage.csv' && M === 'GET') {
    viewer();
    const month = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) return bad('Month as YYYY-MM');
    const csv = usageCsv(S, planOf(env as any), await usageOf(db, S, d, month));
    return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="kulfa-usage-${month}.csv"`, 'cache-control': 'no-store' } });
  }
  if (p === '/api/onboarding' && M === 'GET') {
    viewer();
    const master = dataSource(env as any) === 'tenant' ? await readMaster(db, S) : null;
    const has = (k: string) => (master ? (master[k] || []).length > 0 : true);
    const pol = d.policy, branches = d.locations.filter((l) => l.kind === 'branch');
    const lastSale = d.sales.map((s) => s.sale_date).sort().pop();
    const steps = [
      { id: 'type', en: 'Choose the business type', ar: 'اختر نوع النشاط', done: !!pol.business_type, view: 'platform' },
      { id: 'locations', en: 'Import brands and locations', ar: 'استيراد العلامات والمواقع', done: has('locations') && branches.length > 0, view: 'platform' },
      { id: 'suppliers', en: 'Import suppliers', ar: 'استيراد الموردين', done: has('suppliers'), view: 'platform' },
      { id: 'items', en: 'Import items and supplier wording', ar: 'استيراد الأصناف ومسمّيات الموردين', done: has('items') && has('supplier_items'), view: 'platform' },
      { id: 'menu', en: 'Import the menu and recipes', ar: 'استيراد القائمة والوصفات', done: has('menu') && has('recipes'), view: 'platform' },
      { id: 'counts', en: 'Opening counts', ar: 'جرد افتتاحي', done: has('opening_counts') || d.counts.some((k) => k.kind === 'opening'), view: 'platform' },
      { id: 'signin', en: 'Company sign-in (SSO) with MFA', ar: 'الدخول الموحد مع التحقق الثنائي', done: authMode(env) !== 'demo', view: 'platform' },
      { id: 'pos', en: 'POS sales arriving (last 2 days)', ar: 'وصول مبيعات نقاط البيع', done: !!lastSale && lastSale >= new Date(Date.parse(`${d.today}T00:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10), view: 'platform' },
      { id: 'finance', en: 'VAT rule, targets, fixed costs and GL codes confirmed', ar: 'تأكيد الضريبة والأهداف والتكاليف الثابتة ورموز الحسابات', done: pol.vat_confirmed && !!pol.gl && Object.keys(pol.gl).length >= 3 && branches.every((b) => pol.fixed_costs?.[b.id] != null), view: 'settings' },
      { id: 'scan', en: 'Upload scanning configured', ar: 'إعداد فحص الملفات', done: !!(env as any).MALWARE_SCAN_URL || appEnv(env as any) === 'demo', view: 'platform' },
      { id: 'first_invoice', en: 'First invoice approved', ar: 'اعتماد أول فاتورة', done: d.invoices.some((i) => i.status === 'approved' && i.adapter !== 'history'), view: 'invoices' },
      { id: 'first_close', en: 'First month-end close', ar: 'أول إقفال شهري', done: (d.closes || []).some((x) => x.status === 'closed'), view: 'close' },
    ];
    return ok({ business_types: BUSINESS_TYPES, current: pol.business_type || null, modules: pol.modules || null, steps, done: steps.filter((s) => s.done).length, total: steps.length, can_edit: can(user, 'policy_edit') });
  }
  if (p === '/api/onboarding/business-type' && M === 'POST') {
    require(user, 'policy_edit');
    const b = await body(req), next = applyTemplate(d, d.policy, String(b.id || ''));
    if (!next) return bad('Unknown business type');
    await db.batch([db.prepare('INSERT OR REPLACE INTO settings (sb, key, value) VALUES (?,?,?)').bind(S, 'policy', JSON.stringify(next)), audit(db, S, user, 'business_type_applied', 'settings', next.business_type!, { modules: next.modules, targets: next.targets })]);
    return ok({ policy: next });
  }
  return null;
}

/** Plan limit checks used by the metered actions. Null = allowed. */
export async function planCheck(c: Pick<Ctx, 'env' | 'db' | 'S' | 'd'>, what: 'invoices' | 'locations' | 'users', adding = 1) {
  return overLimit(planOf(c.env as any), await usageOf(c.db, c.S, c.d), what, adding);
}
