// AI benchmark scenarios: fictional companies with problems planted at random, and the right answer for each.
// The same generator feeds the AI diagnosis and the rules investigator, so both are scored on identical cases.
import { BASE_PRICE, DEFAULT_SCENARIO, seed, type Scenario } from './seed.ts';
import type { Cause, Finding } from './ai/diagnose.ts';
import type { Data } from './types.ts';
import type { Hypothesis } from './ai/investigate.ts';

export interface Truth { cause: Cause; item_id: string | null }
export interface BenchCase { n: number; loc: 'B1' | 'B2'; scenario: Scenario; truth: Truth[] }

// A small deterministic random source per case, so case n is always the same.
const rand = (n: number) => { let s = (n + 1) * 2654435761 >>> 0; return () => { s = (s ^ (s << 13)) >>> 0; s = (s ^ (s >>> 17)) >>> 0; s = (s ^ (s << 5)) >>> 0; return s / 4294967296; }; };
const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];

const OVERUSE_ITEMS = ['I-MOZ', 'I-BEEF', 'I-TOM', 'I-CHED', 'I-LET', 'I-POT', 'P-CHKCOOK', 'I-CREAM', 'I-PITA', 'I-FLOUR', 'I-COFFEE', 'I-MILK'];
const PRICE_ITEMS = ['I-BEEF', 'I-CHK', 'I-CHED', 'I-CREAM', 'I-OIL', 'I-FLOUR', 'I-COFFEE', 'I-MILK'];
const SHORT_ITEMS = ['P-CHKCOOK', 'P-TSAUCE', 'P-GSAUCE'];
const ALL: Cause[] = ['local_overuse', 'recipe_wrong', 'price_rise', 'duplicate_code', 'missing_recipe', 'transfer_shortage', 'excess_voids'];

/** Case n: a target branch and two or three planted causes drawn at random. */
export function benchCase(n: number): BenchCase {
  const r = rand(n), loc: 'B1' | 'B2' = n % 2 ? 'B2' : 'B1', other = loc === 'B1' ? 'B2' : 'B1';
  const causes = new Set<Cause>();
  const k = 2 + (r() < 0.5 ? 1 : 0);
  while (causes.size < k) causes.add(pick(r, ALL));
  const sc: Scenario = { overuse: { B1: {}, B2: {} }, defaultOveruse: { B1: 1.01, B2: 1.01, CK: 1 }, duplicate: null, priceRise: null, oilCreep: false, events: null, short: null, voids: null, seedKey: `bench-${n}` };
  const truth: Truth[] = [];
  const used = new Set<string>();
  const freeItem = (xs: string[]) => { const c = xs.filter((x) => !used.has(x)); const it = pick(r, c); used.add(it); return it; };
  if (causes.has('duplicate_code')) { sc.duplicate = loc; used.add('I-MOZ'); truth.push({ cause: 'duplicate_code', item_id: 'I-MOZ' }); }
  if (causes.has('local_overuse')) {
    const it = freeItem(OVERUSE_ITEMS); sc.overuse[loc][it] = Math.round((1.15 + r() * 0.15) * 100) / 100; truth.push({ cause: 'local_overuse', item_id: it });
  }
  if (causes.has('recipe_wrong')) {
    const it = freeItem(OVERUSE_ITEMS), f = Math.round((1.15 + r() * 0.1) * 100) / 100; sc.overuse[loc][it] = f; sc.overuse[other][it] = f; truth.push({ cause: 'recipe_wrong', item_id: it });
  }
  if (causes.has('price_rise')) {
    const it = freeItem(PRICE_ITEMS), from = BASE_PRICE[it], to = Math.round(from * (1.1 + r() * 0.12) * 100) / 100;
    // Early enough that a delivery records it (some suppliers deliver weekly).
    sc.priceRise = { item: it, from, to, days: 8 + Math.floor(r() * 6) }; truth.push({ cause: 'price_rise', item_id: it });
  }
  if (causes.has('missing_recipe')) { sc.events = { loc, days: [6 + Math.floor(r() * 6), 15 + Math.floor(r() * 8)] }; truth.push({ cause: 'missing_recipe', item_id: null }); }
  if (causes.has('transfer_shortage')) { const it = pick(r, SHORT_ITEMS); sc.short = { loc, item: it, qty: Math.round((1.5 + r() * 2) * 2) / 2 }; truth.push({ cause: 'transfer_shortage', item_id: it }); }
  if (causes.has('excess_voids')) { sc.voids = { loc, cashier: pick(r, ['C1', 'C2', 'C3', 'C4']) }; truth.push({ cause: 'excess_voids', item_id: null }); }
  return { n, loc, scenario: sc, truth };
}
export const benchData = (c: BenchCase, today: string): Data => seed(today, c.scenario);
export const isDemo = (sc: Scenario) => sc === DEFAULT_SCENARIO;

/** The rules investigator's hypotheses in the same terms as the AI findings, so both are scored the same way. */
export function rulesFindings(hs: Hypothesis[]): Pick<Finding, 'cause' | 'item_id' | 'confidence'>[] {
  const conf = { strong: 0.85, moderate: 0.6, weak: 0.35 } as const;
  const out: Pick<Finding, 'cause' | 'item_id' | 'confidence'>[] = [];
  for (const h of hs) {
    const t = h.title, c = conf[h.strength], item = h.items[0] ?? null;
    if (/local handling or portioning/.test(t)) out.push({ cause: 'local_overuse', item_id: item, confidence: c });
    else if (/recipe standard may be wrong/.test(t)) out.push({ cause: 'recipe_wrong', item_id: item, confidence: c });
    else if (/without recipes/.test(t)) out.push({ cause: 'missing_recipe', item_id: null, confidence: c });
    else if (/^Deliveries/.test(t) && h.evidence.some((e) => /short/.test(e))) out.push({ cause: 'transfer_shortage', item_id: null, confidence: c });
    else if (/under-recorded/.test(t)) out.push({ cause: 'local_overuse', item_id: null, confidence: c });
    else if (/Duplicate item codes/.test(t)) out.push({ cause: 'duplicate_code', item_id: item, confidence: c });
    else if (/voided/.test(t)) out.push({ cause: 'excess_voids', item_id: null, confidence: c });
    else if (/price changes/.test(t)) out.push({ cause: 'price_rise', item_id: null, confidence: c });
  }
  return out;
}

/** Scores one answer: causes found, causes found with the right item, and causes claimed that were not planted. */
export function scoreCase(truth: Truth[], got: Pick<Finding, 'cause' | 'item_id'>[]) {
  const twins = (a: string | null, b: string | null) => a === b || (a && b && [a, b].every((x) => ['I-MOZ', 'I-MOZ2', 'I-MOZ3'].includes(x)));
  const causeHit = truth.filter((t) => got.some((g) => g.cause === t.cause)).length;
  const exactHit = truth.filter((t) => got.some((g) => g.cause === t.cause && (t.item_id === null || twins(g.item_id, t.item_id)))).length;
  const claimed = [...new Set(got.map((g) => g.cause))];
  const falseCauses = claimed.filter((c) => !truth.some((t) => t.cause === c)).length;
  const top1 = got.length ? truth.some((t) => t.cause === got[0].cause) : false;
  return { truth: truth.length, cause_hit: causeHit, exact_hit: exactHit, claimed: claimed.length, false_causes: falseCauses, top1 };
}
