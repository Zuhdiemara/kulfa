// Idea 13 — POS pattern alerts (sensitive). Voids and refunds per pseudonymous cashier code and shift, compared with
// peers on the same shift at the same branch by an exact Poisson test. OFF until the client confirms an HR policy;
// shown only to the executive, the cost controller and that branch's manager; worded as a pattern to review, never
// as a finding about a person.
import type { Data, User } from '../types.ts';

const ROLES = new Set(['ceo', 'cost_controller', 'branch_manager']);
/** P(X ≥ k) for X ~ Poisson(mu). */
export function poissonTail(k: number, mu: number) {
  if (k <= 0) return 1;
  let term = Math.exp(-mu), cdf = term;
  for (let i = 1; i < k; i++) { term *= mu / i; cdf += term; }
  return Math.max(0, 1 - cdf);
}

export function posPatterns(d: Data, user: User) {
  if (!d.policy.pos_patterns_enabled) return { enabled: false as const, reason: 'Off until the client confirms an HR policy for reviewing POS patterns (who sees them, how staff are told, how they are reviewed).' };
  if (!ROLES.has(user.role)) return { enabled: true as const, patterns: [], reason: 'Your role does not see POS patterns.' };
  const out: any[] = [];
  for (const loc of d.locations.filter((l) => l.kind === 'branch' && (user.locations.includes('*') || user.locations.includes(l.id)))) {
    for (const kind of ['void', 'refund'] as const) for (const shift of ['day', 'evening'] as const) {
      const ev = d.posEvents.filter((e) => e.location_id === loc.id && e.kind === kind && e.shift === shift);
      const cashiers = [...new Set(d.posEvents.filter((e) => e.location_id === loc.id && e.shift === shift).map((e) => e.cashier))];
      if (cashiers.length < 2) continue;
      const days = new Set(d.posEvents.filter((e) => e.location_id === loc.id).map((e) => e.date)).size || 1;
      for (const c of cashiers) {
        const k = ev.filter((e) => e.cashier === c).reduce((s, e) => s + e.qty, 0);
        const peers = ev.filter((e) => e.cashier !== c).reduce((s, e) => s + e.qty, 0) / (cashiers.length - 1);
        const mu = Math.max(0.5, peers), p = poissonTail(k, mu);
        if (k >= 10 && k >= 2 * mu && p < 0.01) out.push({ location_id: loc.id, shift, kind, code: c, count: k, peer_average: Math.round(mu * 10) / 10, days, p_value: Number(p.toExponential(2)),
          value: Math.round(ev.filter((e) => e.cashier === c).reduce((s, e) => s + e.value, 0)), wording: `Code ${c} recorded ${k} ${kind}s on the ${shift} shift vs a peer average of ${Math.round(mu * 10) / 10}. A pattern to review with the void reasons, not a finding about anyone.` });
      }
    }
  }
  return { enabled: true as const, patterns: out, rule: 'At least 10 events, at least twice the peer average, Poisson p < 0.01, same branch and shift.' };
}
