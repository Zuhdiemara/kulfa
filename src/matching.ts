// Item matching and duplicate detection. Suggestions only: a person approves every mapping and every merge.
import { cosine, embed, type EmbedEnv } from './llm.ts';
import { toEnglishWords } from './ai/lexicon.ts';
import type { Data, Item, MergeProposal } from './types.ts';

const AR_NORM: [RegExp, string][] = [[/[إأآا]/g, 'ا'], [/ى/g, 'ي'], [/ة/g, 'ه'], [/[ًٌٍَُِّْـ]/g, '']];
export function norm(s: string) {
  let t = (s || '').toLowerCase();
  for (const [re, r] of AR_NORM) t = t.replace(re, r);
  return t.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\b(\d+)\s*(kg|g|l|ml|x|pcs|pc)\b/g, ' ').replace(/\s+/g, ' ').trim();
}
const STOP = new Set(['fresh', 'the', 'of', 'old', 'code', 'block', 'cheese', 'x', 'kg', 'l', 'pcs', 'pack', 'ctn', 'no', 'discontinued', 'طازج', 'طازجه', 'قالب', 'كود', 'قديم', 'جبن', 'جبنه']);
const tokens = (s: string) => new Set(norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)));
const trigrams = (s: string) => { const t = ` ${norm(s)} `, out = new Set<string>(); for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3)); return out; };
const jacc = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
/** Similarity 0..1 between two names: the better of word overlap and letter-trigram overlap. Stems ("tomato"/"tomatoes") count. */
export function similarity(a: string, b: string) {
  const stem = (w: string) => w.replace(/(es|s)$/, '');
  const ta = new Set([...tokens(a)].map(stem)), tb = new Set([...tokens(b)].map(stem));
  return Math.round(Math.max(jacc(ta, tb), jacc(trigrams(a), trigrams(b))) * 100) / 100;
}

export interface Match { item_id: string | null; factor: number | null; score: number; via: 'supplier_map' | 'suggested' | 'none'; candidates: { item_id: string; name_en: string; score: number }[] }
/** Match an invoice line to an item: first the supplier's own mapped description, then name similarity (a suggestion). */
export function matchLine(d: Pick<Data, 'items' | 'supplierItems'>, supplierId: string | null, desc: string | null, unit?: string | null, opts: { includePrep?: boolean } = {}): Match {
  if (!desc) return { item_id: null, factor: null, score: 0, via: 'none', candidates: [] };
  const n = norm(desc);
  const mapped = d.supplierItems.find((s) => s.item_id && (!supplierId || s.supplier_id === supplierId) && norm(s.source_desc) === n);
  if (mapped) return { item_id: mapped.item_id, factor: mapped.factor, score: 1, via: 'supplier_map', candidates: [] };
  const pool = d.items.filter((i) => i.status === 'active' && (i.kind === 'raw' || opts.includePrep));
  const names = (i: Item) => [i.name_en, i.name_ar, ...d.supplierItems.filter((s) => s.item_id === i.id).map((s) => s.source_desc)];
  // Arabic words are also compared through the bilingual kitchen vocabulary (طماطم → tomatoes).
  const en = toEnglishWords(desc);
  const candidates = pool.map((i) => ({ item_id: i.id, name_en: i.name_en, score: Math.max(...names(i).map((x) => Math.max(similarity(desc, x), en !== desc ? similarity(en, x) : 0))) }))
    .filter((c) => c.score >= 0.25).sort((a, b) => b.score - a.score).slice(0, 4);
  const best = candidates[0];
  const sameUnitFactor = best ? d.supplierItems.find((s) => s.item_id === best.item_id && unit && s.unit === unit)?.factor ?? (unit && ['kg', 'l', 'pcs', 'كجم', 'كيلو'].includes(unit.toLowerCase()) ? 1 : null) : null;
  return best ? { item_id: best.item_id, factor: sameUnitFactor, score: best.score, via: 'suggested', candidates } : { item_id: null, factor: null, score: 0, via: 'none', candidates };
}

/** Possible duplicate items: similar names in the same category and unit. Evidence is shown; nothing merges by itself. */
export function duplicateProposals(d: Pick<Data, 'items' | 'merges' | 'movements'>): MergeProposal[] {
  const act = new Map<string, number>();
  for (const m of d.movements) act.set(m.item_id, (act.get(m.item_id) || 0) + 1);
  const active = d.items.filter((i) => i.status === 'active' && i.kind === 'raw');
  const out: MergeProposal[] = [];
  for (let a = 0; a < active.length; a++) for (let b = a + 1; b < active.length; b++) {
    const x = active[a], y = active[b];
    if (x.category !== y.category || x.base_unit !== y.base_unit) continue;
    const s = Math.max(similarity(x.name_en, y.name_en), similarity(x.name_ar, y.name_ar));
    if (s < 0.5) continue;
    // Keep the code with more history; the other is proposed to merge into it.
    const [keep, drop] = (act.get(x.id) || 0) >= (act.get(y.id) || 0) ? [x, y] : [y, x];
    const id = `MP-${keep.id}-${drop.id}`;
    const decided = d.merges.find((m) => m.id === id);
    if (decided && decided.status !== 'reversed') continue;
    out.push({ id, keep_id: keep.id, drop_id: drop.id, score: s, status: 'open', evidence: [
      `Name similarity ${Math.round(s * 100)}%: “${keep.name_en}” / “${drop.name_en}”`, `Same category (${keep.category}) and unit (${keep.base_unit})`,
      `History: ${act.get(keep.id) || 0} movements on ${keep.id}, ${act.get(drop.id) || 0} on ${drop.id}`,
    ] });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Idea 5 — semantic matching: for lines the word rules could not map confidently, compare multilingual embeddings
 *  of the description with every active item (name in both languages and known supplier descriptions). Still a
 *  suggestion: the reviewer confirms it. Returns null when no embedding model is available. */
export async function semanticMatch(env: EmbedEnv, d: Pick<Data, 'items' | 'supplierItems'>, desc: string, opts: { includePrep?: boolean } = {}) {
  const pool = d.items.filter((i) => i.status === 'active' && (i.kind === 'raw' || opts.includePrep));
  const labels = pool.map((i) => [i.name_en, i.name_ar, ...d.supplierItems.filter((s) => s.item_id === i.id).map((s) => s.source_desc)].join(' / '));
  const vecs = await embed(env, [desc, ...labels]);
  if (!vecs || vecs.length !== labels.length + 1) return null;
  const ranked = pool.map((i, k) => ({ item_id: i.id, name_en: i.name_en, score: Math.round(cosine(vecs[0], vecs[k + 1]) * 100) / 100 })).sort((a, b) => b.score - a.score);
  return { best: ranked[0], margin: Math.round((ranked[0].score - (ranked[1]?.score ?? 0)) * 100) / 100, candidates: ranked.slice(0, 4) };
}
