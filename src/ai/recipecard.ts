// Idea 1 — Recipe card → draft recipe. A photo or text of a recipe card becomes ingredient lines mapped to items, with
// quantities per portion in base units. Nothing is saved: the cost controller reviews and saves it as a recipe version.
import { aiJson, firstJson, vision, type VisionEnv } from '../llm.ts';
import { matchLine, similarity } from '../matching.ts';
import type { Data } from '../types.ts';
import { numbers, toEnglishWords, unitFactor, UNIT_WORDS } from './lexicon.ts';

export interface DraftLine { text: string; item_id: string | null; name_en: string | null; qty: number | null; unit: string | null; qty_base: number | null; confidence: number; note: string | null; candidates: { item_id: string; name_en: string; score: number }[] }
export interface RecipeDraft { dish: string | null; menu_item_id: string | null; portions: number; lines: DraftLine[]; by: string; warnings: string[] }

export const RECIPE_SAMPLES: Record<string, { title: string; text: string }> = {
  platter: { title: 'Party platter card (Arabic)', text: 'صينية مناسبات (صينية واحدة)\n4 كيلو دجاج شاورما مطبوخ\n2 كيلو خس\n2 كيلو طماطم\n40 رغيف خبز صاج\n1 كيلو صوص ثوم\n3 كيلو رز' },
  wrap: { title: 'New dish card (English)', text: 'Chicken shawarma wrap XL — serves 4\n600 g cooked shawarma chicken\n4 saj bread\n120 g garlic sauce\n80 g pickles\n200 g potatoes' },
};

const r4 = (n: number) => Math.round(n * 10000) / 10000;
function mapLine(d: Data, text: string, qty: number | null, unit: string | null, portions: number, aiConf = 1): DraftLine {
  const words = text.replace(UNIT_WORDS, ' ').replace(/[\d٠-٩.,]+/g, ' ').replace(/\s+/g, ' ').trim();
  const m = matchLine({ ...d, items: d.items.filter((i) => i.status === 'active') }, null, toEnglishWords(words), unit, { includePrep: true });
  const item = d.items.find((i) => i.id === m.item_id);
  const f = item ? unitFactor(unit, item.base_unit) : null;
  const qty_base = qty != null && f != null ? r4((qty * f) / portions) : null;
  const notes = [!item ? 'No matching item: choose one' : null, item && f == null ? `Unknown unit “${unit ?? ''}” for ${item.base_unit}` : null, qty == null ? 'Quantity not found' : null].filter(Boolean);
  return { text, item_id: item?.id ?? null, name_en: item?.name_en ?? null, qty, unit, qty_base, confidence: Math.round(Math.min(aiConf, item ? m.score : 0, f != null ? 1 : 0.4, qty != null ? 1 : 0.3) * 100) / 100, note: notes.join('; ') || null, candidates: m.candidates.slice(0, 3) };
}

/** Rules-only reading of a typed or transcribed card: first line = dish, "serves N" / "يكفي N" = portions, other lines = ingredients. */
export function readCardRules(d: Data, text: string): RecipeDraft {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const head = lines[0] || '';
  const serves = head.match(/(?:serves|portions?|for|يكفي|تكفي|لـ?)\s*([\d٠-٩]+)/i);
  const portions = serves ? numbers(serves[0])[0]?.value || 1 : 1;
  const dish = head.replace(/[—–-]\s*(serves|يكفي|تكفي).*$/i, '').replace(/\(.*\)/, '').trim() || null;
  const out: DraftLine[] = [];
  for (const l of lines.slice(1)) {
    const n = numbers(l)[0];
    const unit = (l.match(UNIT_WORDS) || [null])[0];
    out.push(mapLine(d, l, n ? n.value : null, unit, portions));
  }
  return finish(d, { dish, menu_item_id: null, portions, lines: out, by: 'rules', warnings: [] });
}
function finish(d: Data, r: RecipeDraft): RecipeDraft {
  const name = r.dish ? r.dish.replace(/\(.*?\)/g, '').trim() : null; // notes in brackets are not part of the name
  const best = name ? d.menu.map((m) => ({ m, s: Math.max(similarity(toEnglishWords(name), m.name_en), similarity(name, m.name_ar)) })).sort((a, b) => b.s - a.s)[0] : null;
  r.menu_item_id = best && best.s >= 0.45 ? best.m.id : null;
  if (!r.menu_item_id) r.warnings.push('The dish is not on the menu yet: add the menu item in the POS first, or choose an existing one.');
  if (r.lines.some((l) => !l.item_id || l.qty_base == null)) r.warnings.push('Some lines need a person: an item or a quantity could not be read.');
  r.warnings.push('Draft only. Nothing is saved until the cost controller reviews it and saves a recipe version.');
  return r;
}

const SYSTEM = 'Read a restaurant recipe card. Return {"dish":string|null,"portions":number,"lines":[{"text":string,"ingredient":string,"qty":number|null,"unit":string|null,"confidence":0-1}]}. Copy what is written; never invent quantities.';
/** With a model: it structures the card (text or photo); the mapping to items and the unit maths stay in code. */
export async function readCard(env: VisionEnv & { AI_OFF?: boolean }, d: Data, input: { text?: string; image?: { mime: string; b64: string } }): Promise<RecipeDraft> {
  let raw: any = null, by = 'rules';
  if (!env.AI_OFF && input.image) { const v = await vision(env, SYSTEM, input.image.mime, input.image.b64).catch(() => null); raw = v ? firstJson(v.text) : null; by = v?.model || by; }
  else if (input.text) { const r = await aiJson(env, SYSTEM, input.text); raw = r?.data; by = r?.model || by; }
  if (raw && Array.isArray(raw.lines) && raw.lines.length) {
    const portions = Number(raw.portions) > 0 && Number(raw.portions) < 1000 ? Number(raw.portions) : 1;
    const lines = raw.lines.slice(0, 40).map((l: any) => {
      const qty = typeof l.qty === 'number' && isFinite(l.qty) && l.qty >= 0 ? l.qty : null;
      return mapLine(d, String(l.ingredient || l.text || '').slice(0, 120), qty, typeof l.unit === 'string' ? l.unit : null, portions, typeof l.confidence === 'number' ? Math.max(0, Math.min(1, l.confidence)) : 0.7);
    });
    const draft = finish(d, { dish: typeof raw.dish === 'string' ? raw.dish.slice(0, 120) : null, menu_item_id: null, portions, lines, by, warnings: [] });
    // Guardrail: when the model's dish name does not match the menu, the card's own first line is tried (typed cards).
    if (!draft.menu_item_id && input.text) { const rules = readCardRules(d, input.text); if (rules.menu_item_id) { draft.menu_item_id = rules.menu_item_id; draft.warnings = draft.warnings.filter((w) => !w.startsWith('The dish is not on the menu')); } }
    return draft;
  }
  if (input.text) return readCardRules(d, input.text);
  return { dish: null, menu_item_id: null, portions: 1, lines: [], by: 'none', warnings: ['No reader was available for the photo. Type the card instead.'] };
}
