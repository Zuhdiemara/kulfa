// Idea 2 — Arabic or English voice logging. A spoken (or typed) sentence becomes a DRAFT waste entry or a draft
// receipt line for an open transfer; the person confirms it with one tap, and the normal checked route posts it.
//   «رميت ٢ كيلو طماطم خربانة»            → waste: tomatoes 2 kg, spoilage
//   «وصل ٤٠ كيلو دجاج، ناقص ٢»             → receipt on the open transfer that carries chicken: 40 received, 2 short
import { aiJson, type LlmEnv } from '../llm.ts';
import { matchLine } from '../matching.ts';
import type { Data, User } from '../types.ts';
import { numbers, toEnglishWords, unitFactor, UNIT_WORDS } from './lexicon.ts';

export interface VoiceDraft {
  kind: 'waste' | 'receipt' | 'unknown'; text: string; item_id: string | null; name_en: string | null; qty: number | null; unit: string | null; qty_base: number | null;
  reason?: 'spoilage' | 'preparation' | 'over_production' | 'returned' | 'other'; transfer_id?: string | null; transfer_code?: string | null; received?: number | null; short?: number | null; damaged?: number | null;
  location: string; confidence: number; missing: string[]; by: string;
}
const WASTE = /رميت|رمينا|تالف|تلف|خرب|خربان|منتهي|انتهى|هدر|محروق|احترق|زيادة|فائض|spoil|threw|thrown|waste|expired|burn|leftover|over.?produc/i;
const RECEIVE = /وصل|وصلت|وصلنا|استلمنا|استلمت|استلام|received|arrived|delivered|got/i;
const SHORT = /(?:ناقص|ناقصة|نقص|short|missing)\s*([\d٠-٩.,]+|\p{L}+)/iu;
const DAMAGED_RX = /(?:تالف|مكسور|damaged|broken)\s*([\d٠-٩.,]+)/i;
const STOP = new Set(['رميت', 'رمينا', 'تالف', 'تالفة', 'تلف', 'خربان', 'خربانة', 'خرب', 'خربت', 'منتهي', 'منتهية', 'انتهى', 'هدر', 'محروق', 'محروقة', 'احترق', 'زيادة', 'فائض', 'وصل', 'وصلت', 'وصلنا', 'استلمنا', 'استلمت', 'استلام', 'ناقص', 'ناقصة', 'نقص', 'من', 'في', 'كيس', 'علبة', 'اليوم', 'امس',
  'we', 'i', 'threw', 'thrown', 'away', 'out', 'spoiled', 'spoilt', 'expired', 'burnt', 'burned', 'received', 'arrived', 'delivered', 'got', 'short', 'missing', 'damaged', 'of', 'the', 'some', 'kilo', 'kilos', 'today', 'and', 'a', 'an',
  'واحد', 'اثنين', 'ثلاث', 'اربع', 'خمس', 'نص', 'نصف', 'ربع', 'one', 'two', 'three', 'four', 'five', 'half', 'quarter']);
/** Item words: drop numbers, units and intent words token by token (never inside a word). A leading «و» (and) is dropped. */
const itemWords = (s: string) => s.replace(UNIT_WORDS, ' ').replace(/[\d٠-٩.,،]+/g, ' ').split(/\s+/).map((w) => w.toLowerCase()).filter((w) => w && !STOP.has(w) && !STOP.has(w.replace(/^و/, ''))).join(' ');

function reasonOf(t: string): VoiceDraft['reason'] {
  if (/خرب|تالف|تلف|منتهي|انتهى|spoil|expired|rotten/i.test(t)) return 'spoilage';
  if (/محروق|احترق|burn|تحضير|prep/i.test(t)) return 'preparation';
  if (/زيادة|فائض|over.?produc|leftover/i.test(t)) return 'over_production';
  if (/رجع|مرتجع|return/i.test(t)) return 'returned';
  return 'other';
}

function finish(d: Data, user: User, location: string, text: string, kind: VoiceDraft['kind'], itemWords: string, qty: number | null, unit: string | null, extra: Partial<VoiceDraft>, by: string, conf = 1): VoiceDraft {
  const m = matchLine({ ...d, items: d.items.filter((i) => i.status === 'active') }, null, toEnglishWords(itemWords.trim()), unit, { includePrep: true });
  const item = d.items.find((i) => i.id === m.item_id && m.score >= 0.34);
  const f = item ? unitFactor(unit, item.base_unit) ?? (unit ? null : 1) : null;
  const draft: VoiceDraft = { kind, text, item_id: item?.id ?? null, name_en: item?.name_en ?? null, qty, unit, qty_base: qty != null && f != null ? Math.round(qty * f * 1000) / 1000 : null, location, confidence: 0, missing: [], by, ...extra };
  if (kind === 'receipt' && item) {
    const t = d.transfers.find((x) => x.to_loc === location && ['dispatched', 'partially_received'].includes(x.status) && x.lines.some((l) => l.item_id === item.id && l.qty_dispatched - l.qty_received - l.qty_damaged > 0));
    const line = t?.lines.find((l) => l.item_id === item.id);
    draft.transfer_id = t?.id ?? null; draft.transfer_code = t?.code ?? null;
    if (line) {
      const open = Math.round((line.qty_dispatched - line.qty_received - line.qty_damaged) * 1000) / 1000;
      const said = draft.qty_base ?? null, short = extra.short != null && f != null ? extra.short * f : extra.short ?? null;
      draft.received = said != null ? Math.min(open, short != null && said >= open ? open - short : said) : short != null ? open - short : null;
      draft.short = draft.received != null ? Math.round((open - draft.received - (draft.damaged || 0)) * 1000) / 1000 : null;
    }
    if (!t) draft.missing.push(`No open delivery to this location carries ${item.name_en}`);
  }
  if (kind === 'unknown') draft.missing.push('Say whether it was wasted or received');
  if (!item) draft.missing.push('Which item?');
  if (draft.qty_base == null && kind === 'waste') draft.missing.push('How much?');
  if (kind === 'receipt' && draft.received == null && item && draft.transfer_id) draft.missing.push('How much arrived?');
  if (!d.users.find((u) => u.id === user.id)) draft.missing.push('Unknown user');
  draft.confidence = Math.round(Math.max(0, Math.min(conf, item ? m.score : 0) - draft.missing.length * 0.25) * 100) / 100;
  return draft;
}

/** Rules-only reading of one sentence. */
export function parseRules(d: Data, user: User, location: string, text: string): VoiceDraft {
  const t = text.trim().slice(0, 300);
  const kind: VoiceDraft['kind'] = RECEIVE.test(t) ? 'receipt' : WASTE.test(t) ? 'waste' : 'unknown';
  const shortM = t.match(SHORT), shortN = shortM ? numbers(shortM[0])[0]?.value ?? null : null;
  const damM = kind === 'receipt' ? t.match(DAMAGED_RX) : null, damN = damM ? numbers(damM[0])[0]?.value ?? null : null;
  let rest = t;
  for (const m of [shortM?.[0], damM?.[0]]) if (m) rest = rest.replace(m, ' ');
  const nums = numbers(rest), unit = (rest.match(UNIT_WORDS) || [null])[0];
  const words = itemWords(rest);
  return finish(d, user, location, t, kind, words, nums[0]?.value ?? null, unit, { reason: kind === 'waste' ? reasonOf(t) : undefined, short: shortN, damaged: damN }, 'rules');
}

/** With a model: it structures the sentence; item matching, units and the transfer lookup stay in code. */
export async function parseVoice(env: LlmEnv & { AI_OFF?: boolean }, d: Data, user: User, location: string, text: string): Promise<VoiceDraft> {
  const rules = parseRules(d, user, location, text);
  if (rules.missing.length === 0) return rules;
  const r = await aiJson(env, 'A restaurant worker logs waste or a delivery receipt. Return {"intent":"waste"|"receipt"|"unknown","item":string,"qty":number|null,"unit":string|null,"reason":"spoilage"|"preparation"|"over_production"|"returned"|"other"|null,"short":number|null,"damaged":number|null}. Use the words said; translate the item to English.', text);
  const j = r?.data;
  if (!j || !['waste', 'receipt', 'unknown'].includes(j.intent) || typeof j.item !== 'string') return rules;
  const num = (x: any) => (typeof x === 'number' && isFinite(x) && x >= 0 && x < 100000 ? x : null);
  const reason = ['spoilage', 'preparation', 'over_production', 'returned', 'other'].includes(j.reason) ? j.reason : 'other';
  const ai = finish(d, user, location, text, j.intent, j.item.slice(0, 80), num(j.qty), typeof j.unit === 'string' ? j.unit : null, { reason: j.intent === 'waste' ? reason : undefined, short: num(j.short), damaged: num(j.damaged) }, r!.model, 0.85);
  return ai.missing.length <= rules.missing.length ? ai : rules;
}
