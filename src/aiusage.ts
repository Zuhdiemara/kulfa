// AI usage per company (assessment C-5, AI-4): every model call is metered (provider, model, tokens, latency, estimated
// cost) and checked against the company's own limits before it runs. The deployment-wide cap stays as a backstop for
// free tiers. When a limit is reached the rules answer instead; nothing else stops working.
import type { Capability, LlmEnv, MeterRecord } from './llm.ts';
import type { Policy } from './types.ts';
import { planAiBudget, planOf } from './plans.ts';

/** List prices per 1M tokens [input, output] in USD, the same figures as src/pricing.ts (checked 2026-11-22). */
const PRICES: [RegExp, number, number][] = [
  [/haiku/i, 0.1, 0.5], [/sonnet/i, 2, 10], [/opus/i, 4, 20], [/fable/i, 4, 20],
  [/gpt-5-mini|gpt5mini/i, 0.25, 2], [/gemini/i, 1.5, 7.5], [/gpt-oss-120b/i, 0.15, 0.6], [/gpt-oss-20b/i, 0.075, 0.3], [/scout/i, 0.11, 0.34],
  [/text-embedding-3-small/i, 0.02, 0], [/transcribe|whisper/i, 0, 0],
];
/** Speech is priced per audio minute (meter input = seconds). */
const SPEECH_PER_MIN: [RegExp, number][] = [[/gpt-4o-mini-transcribe/i, 0.003], [/whisper/i, 0.0007]];

export function estimateUsd(r: Pick<MeterRecord, 'capability' | 'model' | 'provider' | 'input' | 'output'>): number {
  if (r.provider === 'fake' || r.provider === 'workers-ai' && /free/i.test(r.model)) return 0;
  if (r.capability === 'speech') { const p = SPEECH_PER_MIN.find(([re]) => re.test(r.model)); return p ? (r.input / 60) * p[1] : 0; }
  const p = PRICES.find(([re]) => re.test(r.model));
  return p ? (r.input / 1e6) * p[1] + (r.output / 1e6) * p[2] : 0;
}

/** Attaches a meter to the request's environment; records are written after the response (waitUntil). */
export function withMeter<E extends LlmEnv>(env: E, db: D1Database, sb: string, waitUntil: (p: Promise<unknown>) => void): E {
  const e = Object.create(env) as E;
  e.METER = (r) => {
    const day = new Date().toISOString().slice(0, 10), usd = Math.round(estimateUsd(r) * 1e6);
    waitUntil(db.prepare(`INSERT INTO ai_calls (sb, day, capability, provider, model, calls, errors, tokens_in, tokens_out, usd_micros, ms_total, estimated)
      VALUES (?,?,?,?,?,1,?,?,?,?,?,?) ON CONFLICT (sb, day, capability, provider, model) DO UPDATE SET calls = calls + 1, errors = errors + excluded.errors,
      tokens_in = tokens_in + excluded.tokens_in, tokens_out = tokens_out + excluded.tokens_out, usd_micros = usd_micros + excluded.usd_micros,
      ms_total = ms_total + excluded.ms_total, estimated = MAX(estimated, excluded.estimated)`)
      .bind(sb, day, r.capability, r.provider, r.model || '', r.ok ? 0 : 1, r.input, r.output, usd, r.ms, r.estimated ? 1 : 0).run());
  };
  return e;
}

export interface Limits { daily_calls: number; monthly_usd: number | null }
type LimitEnv = { AI_DAILY_CAP?: string; AI_TENANT_DAILY_CAP?: string; AI_TENANT_MONTHLY_USD?: string; TENANT_PLAN?: string; APP_ENV?: string };
/** The company's limits: its own setting (or the deployment default), never above its plan's AI budget. */
export const limitsFor = (env: LimitEnv, policy?: Pick<Policy, 'ai_limits'>): Limits => {
  const own = ownLimits(env, policy);
  return { ...own, monthly_usd: planAiBudget(planOf(env), { ai_limits: { monthly_usd: own.monthly_usd } }) };
};
const ownLimits = (env: LimitEnv, policy?: Pick<Policy, 'ai_limits'>): Limits => ({
  daily_calls: policy?.ai_limits?.daily_calls ?? Number(env.AI_TENANT_DAILY_CAP || env.AI_DAILY_CAP || 150),
  // An explicit null in the company policy means "no monthly budget" and wins over the deployment default.
  monthly_usd: policy?.ai_limits && 'monthly_usd' in policy.ai_limits ? policy.ai_limits.monthly_usd ?? null : (env.AI_TENANT_MONTHLY_USD ? Number(env.AI_TENANT_MONTHLY_USD) : null),
});

/** May this company make another model call now? Checks its daily calls and monthly spend, then the deployment backstop. */
export async function aiAllowed(db: D1Database, env: LimitEnv, sb: string, policy?: Pick<Policy, 'ai_limits'>): Promise<boolean> {
  const lim = limitsFor(env, policy), day = new Date().toISOString().slice(0, 10), month = day.slice(0, 7);
  const r = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN day = ? THEN calls END), 0) AS today, COALESCE(SUM(usd_micros), 0) AS usd FROM ai_calls WHERE sb = ? AND day >= ?`)
    .bind(day, sb, `${month}-01`).first<{ today: number; usd: number }>();
  if ((r?.today ?? 0) >= lim.daily_calls) return false;
  if (lim.monthly_usd != null && (r?.usd ?? 0) / 1e6 >= lim.monthly_usd) return false;
  // Deployment-wide backstop (protects free tiers across all companies and demo visitors).
  const g = await db.prepare('INSERT INTO ai_usage (day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1 RETURNING calls').bind(day).first<{ calls: number }>();
  return (g?.calls ?? 0) <= Number((env as any).AI_GLOBAL_DAILY_CAP || env.AI_DAILY_CAP || 150);
}

/** This month's usage for the Platform screen: by capability, provider and model, with totals and the limits. */
export async function usageReport(db: D1Database, env: Parameters<typeof limitsFor>[0], sb: string, policy?: Pick<Policy, 'ai_limits'>) {
  const day = new Date().toISOString().slice(0, 10), from = `${day.slice(0, 7)}-01`;
  const rows = (await db.prepare('SELECT capability, provider, model, SUM(calls) AS calls, SUM(errors) AS errors, SUM(tokens_in) AS tokens_in, SUM(tokens_out) AS tokens_out, SUM(usd_micros) AS usd_micros, SUM(ms_total) AS ms_total, MAX(estimated) AS estimated FROM ai_calls WHERE sb = ? AND day >= ? GROUP BY capability, provider, model ORDER BY usd_micros DESC')
    .bind(sb, from).all<any>()).results;
  const today = (await db.prepare('SELECT COALESCE(SUM(calls), 0) AS n FROM ai_calls WHERE sb = ? AND day = ?').bind(sb, day).first<{ n: number }>())?.n ?? 0;
  const lines = rows.map((r) => ({ capability: r.capability as Capability, provider: r.provider, model: r.model, calls: r.calls, errors: r.errors, tokens_in: r.tokens_in, tokens_out: r.tokens_out,
    usd: Math.round(r.usd_micros) / 1e6, avg_ms: r.calls ? Math.round(r.ms_total / r.calls) : 0, estimated: !!r.estimated }));
  const usd = lines.reduce((a, l) => a + l.usd, 0);
  return { month: day.slice(0, 7), lines, totals: { calls: lines.reduce((a, l) => a + l.calls, 0), usd: Math.round(usd * 1e4) / 1e4, today_calls: today }, limits: limitsFor(env, policy),
    note: 'Cost is estimated from list prices and the provider’s token counts (or about 4 characters a token when a provider gives none). The provider’s invoice is the authority.' };
}
