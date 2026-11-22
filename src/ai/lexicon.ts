// Arabic and English kitchen vocabulary: numbers, units and item words. The rules-only path of every AI feature uses
// this, so each one still works (more narrowly) with no model at all.

const AR_DIGITS = /[٠-٩۰-۹]/g;
export const westernDigits = (s: string) => s.replace(AR_DIGITS, (c) => String((c.charCodeAt(0) - (c >= '۰' ? 0x6f0 : 0x660))));
const WORD_NUM: Record<string, number> = {
  'نص': 0.5, 'نصف': 0.5, 'ربع': 0.25, 'واحد': 1, 'واحدة': 1, 'اثنين': 2, 'اثنان': 2, 'ثنين': 2, 'ثلاث': 3, 'ثلاثة': 3, 'اربع': 4, 'أربع': 4, 'اربعة': 4, 'أربعة': 4,
  'خمس': 5, 'خمسة': 5, 'ست': 6, 'ستة': 6, 'سبع': 7, 'سبعة': 7, 'ثمان': 8, 'ثمانية': 8, 'تسع': 9, 'تسعة': 9, 'عشر': 10, 'عشرة': 10, 'عشرين': 20, 'ثلاثين': 30, 'اربعين': 40, 'أربعين': 40, 'خمسين': 50, 'مية': 100, 'مئة': 100,
  half: 0.5, quarter: 0.25, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
};
/** Numbers in text, in order: digits (Arabic or Western, decimals) and common number words. */
export function numbers(text: string): { value: number; index: number }[] {
  const t = westernDigits(text).replace(/٫/g, '.'), out: { value: number; index: number }[] = [];
  for (const m of t.matchAll(/\d+(?:[.,]\d+)?/g)) out.push({ value: Number(m[0].replace(',', '.')), index: m.index! });
  for (const m of t.matchAll(/[\p{L}]+/gu)) { const w = m[0].toLowerCase().replace(/^و/, ''); if (WORD_NUM[w] != null && !(w === 'نص' && /\d/.test(t.slice(Math.max(0, m.index! - 4), m.index)))) out.push({ value: WORD_NUM[w], index: m.index! }); }
  return out.sort((a, b) => a.index - b.index);
}

/** Units to the base unit used in the item master (kg, L, pcs) and the factor. */
export function unitFactor(unit: string | null | undefined, base: 'kg' | 'L' | 'pcs'): number | null {
  const u = (unit || '').toLowerCase().replace(/\.$/, '').trim();
  const kg: Record<string, number> = { kg: 1, kilo: 1, kilos: 1, 'كجم': 1, 'كيلو': 1, 'كغ': 1, g: 0.001, gr: 0.001, gram: 0.001, grams: 0.001, 'جم': 0.001, 'غرام': 0.001, 'جرام': 0.001 };
  const l: Record<string, number> = { l: 1, litre: 1, liter: 1, 'لتر': 1, ml: 0.001, 'مل': 0.001 };
  const pcs: Record<string, number> = { pcs: 1, pc: 1, piece: 1, pieces: 1, 'حبة': 1, 'حبات': 1, 'قطعة': 1, 'رغيف': 1 };
  if (!u) return base === 'pcs' ? 1 : null;
  if (base === 'kg') return kg[u] ?? null;
  if (base === 'L') return l[u] ?? null;
  return pcs[u] ?? null;
}
export const UNIT_WORDS = /\b(kg|kilo|kilos|g|gr|grams?|l|litre|liter|ml|pcs|pc|pieces?)\b|كجم|كيلو|كغ|جرام|غرام|جم|لتر|مل|حبة|حبات|قطعة|رغيف/gi;

/** Bilingual item words: each maps to English stems the item names contain. */
export const LEXICON: Record<string, string> = {
  'موزاريلا': 'mozzarella', 'موتزاريلا': 'mozzarella', 'جبن': 'cheese', 'جبنة': 'cheese', 'شيدر': 'cheddar', 'كريمة': 'cream', 'حليب': 'milk', 'زبادي': 'yogurt', 'لبن': 'yogurt',
  'لحم': 'beef', 'مفروم': 'minced', 'دجاج': 'chicken', 'صدور': 'breast', 'فيليه': 'fillet', 'دقيق': 'flour', 'طحين': 'flour', 'مكرونة': 'pasta', 'معكرونة': 'pasta', 'بيني': 'penne',
  'رز': 'rice', 'أرز': 'rice', 'ارز': 'rice', 'زيت': 'oil', 'زيتون': 'olive', 'قلي': 'frying', 'بهارات': 'spice', 'شاورما': 'shawarma', 'طحينة': 'tahini', 'مخلل': 'pickles', 'ملح': 'salt', 'سكر': 'sugar',
  'شوكولاتة': 'chocolate', 'شوكولا': 'chocolate', 'قهوة': 'coffee', 'خبز': 'bread', 'صاج': 'saj', 'برجر': 'burger', 'طماطم': 'tomatoes', 'بندورة': 'tomatoes', 'بصل': 'onions', 'خس': 'lettuce',
  'بطاطس': 'potatoes', 'بطاطا': 'potatoes', 'ثوم': 'garlic', 'ليمون': 'lemons', 'صلصة': 'sauce', 'صوص': 'sauce', 'مطبوخ': 'cooked', 'أكواب': 'cups', 'علب': 'boxes',
};
/** Translate Arabic item words to English stems so they compare with English item names. */
export function toEnglishWords(s: string): string {
  return s.split(/\s+/).map((w) => { const k = w.replace(/^ال/, '').replace(/[ًٌٍَُِّْ]/g, ''); return LEXICON[w] || LEXICON[k] || w; }).join(' ');
}
