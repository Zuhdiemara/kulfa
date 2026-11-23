// Plans and usage metering for running Kulfa as a service (assessment SaaS-1). The operator (neoCore) sets each
// company's plan in the deployment (TENANT_PLAN); a company cannot change its own plan. Limits protect cost and
// capacity; reaching one stops only the metered action (for example a new invoice upload) and says why.
// Prices per plan are a commercial decision and are not in the code.
import type { Data, Policy } from './types.ts';

export type PlanId = 'pilot' | 'standard' | 'enterprise';
export interface Plan { id: PlanId; en: string; ar: string; locations: number | null; users: number | null; invoices_month: number | null; ai_monthly_usd: number | null; docs_gb: number | null; support: string }
export const PLANS: Record<PlanId, Plan> = {
  pilot: { id: 'pilot', en: 'Pilot', ar: 'تجريبي', locations: 6, users: 40, invoices_month: 2_000, ai_monthly_usd: 50, docs_gb: 5, support: 'Business hours, best effort' },
  standard: { id: 'standard', en: 'Standard', ar: 'قياسي', locations: 25, users: 200, invoices_month: 12_000, ai_monthly_usd: 300, docs_gb: 50, support: 'Business hours, next-business-day response' },
  enterprise: { id: 'enterprise', en: 'Enterprise', ar: 'مؤسسي', locations: null, users: null, invoices_month: null, ai_monthly_usd: null, docs_gb: null, support: 'Agreed SLA (see the support model)' },
};
export const planOf = (env: { TENANT_PLAN?: string; APP_ENV?: string }): Plan => PLANS[(env.TENANT_PLAN as PlanId)] || (env.APP_ENV === 'demo' || !env.APP_ENV ? PLANS.pilot : PLANS.standard);

export interface Usage { month: string; locations: number; users: number; invoices: number; ai_usd: number; docs_gb: number }
/** This month's metered usage for one company. */
export async function usageOf(db: D1Database, sb: string, d: Pick<Data, 'locations' | 'users'>, month = new Date().toISOString().slice(0, 7)): Promise<Usage> {
  const from = `${month}-01`, to = `${month}-31T23:59:59`;
  const [u, inv, ai, docs] = (await db.batch([
    db.prepare('SELECT COUNT(*) AS n FROM user_access WHERE sb = ? AND active = 1 AND last_seen >= ? AND last_seen <= ?').bind(sb, from, to),
    db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE sb = ? AND created_at >= ? AND created_at <= ?').bind(sb, from, to),
    db.prepare('SELECT COALESCE(SUM(usd_micros), 0) AS n FROM ai_calls WHERE sb = ? AND day >= ? AND day <= ?').bind(sb, from, `${month}-31`),
    db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM documents WHERE sb = ?').bind(sb),
  ])).map((r) => Number((r.results[0] as any)?.n || 0));
  return { month, locations: d.locations.length, users: Math.max(u, 0) || d.users.length, invoices: inv, ai_usd: Math.round(ai / 1e4) / 100, docs_gb: Math.round(docs / 1e7) / 100 };
}

export type Metered = 'locations' | 'users' | 'invoices' | 'docs_gb';
/** Null when the action may go ahead; otherwise the reason (the plan limit and what to do). */
export function overLimit(plan: Plan, use: Usage, what: Metered, adding = 1): string | null {
  const key = what === 'invoices' ? 'invoices_month' : what;
  const lim = plan[key as keyof Plan] as number | null;
  const cur = what === 'invoices' ? use.invoices : (use as any)[what] as number;
  return lim != null && cur + adding > lim ? `The ${plan.en} plan allows ${lim.toLocaleString('en')} ${what === 'invoices' ? 'invoices a month' : what === 'docs_gb' ? 'GB of documents' : what}; this would make ${(cur + adding).toLocaleString('en')}. Ask your provider to change the plan.` : null;
}

/** AI budget from the plan unless the company set a lower one. */
export const planAiBudget = (plan: Plan, policy: Pick<Policy, 'ai_limits'>) => {
  const own = policy.ai_limits?.monthly_usd;
  return plan.ai_monthly_usd == null ? own ?? null : own == null ? plan.ai_monthly_usd : Math.min(own, plan.ai_monthly_usd);
};

/** A month's usage statement as CSV (for the operator's invoice to the company). */
export function usageCsv(company: string, plan: Plan, u: Usage) {
  const rows = [['company', 'month', 'plan', 'metric', 'used', 'limit'],
    ...([['locations', u.locations, plan.locations], ['active_users', u.users, plan.users], ['invoices', u.invoices, plan.invoices_month], ['ai_usd_estimated', u.ai_usd, plan.ai_monthly_usd], ['documents_gb', u.docs_gb, plan.docs_gb]] as const)
      .map(([m, used, lim]) => [company, u.month, plan.id, m, String(used), lim == null ? 'unlimited' : String(lim)])];
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}
