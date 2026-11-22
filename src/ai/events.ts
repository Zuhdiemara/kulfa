// Idea 9 — Event and party menu costing. A booking written in plain Arabic or English ("80 guests, shawarma plates and
// fattoush, Thursday") becomes a draft: dishes, portions, ingredients, cost and a quote at the target food cost.
// Saved, it becomes a planned event that the purchase recommendations include. A person saves it; nothing is ordered.
import { canonical, versionOn } from '../cost.ts';
import { addDays, weekday } from '../dates.ts';
import { aiJson, type LlmEnv } from '../llm.ts';
import { similarity } from '../matching.ts';
import type { Data } from '../types.ts';
import { numbers, toEnglishWords } from './lexicon.ts';
import { dishCosts } from './menu.ts';

const DAYS: [RegExp, number][] = [[/sunday|الأحد|الاحد/i, 0], [/monday|الاثنين|الإثنين/i, 1], [/tuesday|الثلاثاء/i, 2], [/wednesday|الأربعاء|الاربعاء/i, 3], [/thursday|الخميس/i, 4], [/friday|الجمعة/i, 5], [/saturday|السبت/i, 6]];
const MAINS = new Set(['burgers', 'pizza', 'pasta', 'shawarma']);
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface EventDraft { title: string; guests: number | null; date: string | null; location: string; dishes: { menu_item_id: string; name_en: string; portions: number; cost_per_portion: number }[]; unmatched: string[]; lines: { item_id: string; name_en: string; unit: string; qty_base: number }[]; cost: number; quote_net: number; target_pct: number; by: string; warnings: string[] }

export function resolveDate(today: string, text: string): string | null {
  const iso = text.match(/\b(20\d\d-\d\d-\d\d)\b/); if (iso) return iso[1];
  if (/tomorrow|بكرة|بكره|غدا|غدًا/i.test(text)) return addDays(today, 1);
  for (const [re, wd] of DAYS) if (re.test(text)) { let k = 1; while (weekday(addDays(today, k)) !== wd) k++; return addDays(today, k); }
  return null;
}

function build(d: Data, title: string, guests: number | null, date: string | null, location: string, names: string[], by: string): EventDraft {
  const warnings: string[] = [], dishes: EventDraft['dishes'] = [], unmatched: string[] = [];
  const costs = dishCosts(d);
  const found: { m: Data['menu'][0]; s: number }[] = [];
  for (const n of names) {
    const best = d.menu.filter((m) => m.category !== 'events').map((m) => ({ m, s: Math.max(similarity(toEnglishWords(n), m.name_en), similarity(n, m.name_ar)) })).sort((a, b) => b.s - a.s)[0];
    if (best && best.s >= 0.35 && !found.some((f) => f.m.id === best.m.id)) found.push(best); else if (!best || best.s < 0.35) unmatched.push(n);
  }
  const mains = found.filter((f) => MAINS.has(f.m.category)), g = guests || 0;
  for (const f of found) {
    const portions = MAINS.has(f.m.category) ? Math.ceil(g / Math.max(1, mains.length)) : g;
    const r = d.recipes.find((x) => x.menu_item_id === f.m.id && x.kind !== 'prep'), v = r ? versionOn(r, date || d.today) : null;
    const cpp = v ? v.lines.reduce((s, l) => s + l.qty_base * (costs[canonical(d, l.item_id)] || 0), 0) : 0;
    dishes.push({ menu_item_id: f.m.id, name_en: f.m.name_en, portions, cost_per_portion: r2(cpp) });
  }
  const need: Record<string, number> = {};
  for (const x of dishes) { const r = d.recipes.find((y) => y.menu_item_id === x.menu_item_id && y.kind !== 'prep'), v = r ? versionOn(r, date || d.today) : null; for (const l of v?.lines || []) need[canonical(d, l.item_id)] = (need[canonical(d, l.item_id)] || 0) + l.qty_base * x.portions; }
  const cost = r2(dishes.reduce((s, x) => s + x.cost_per_portion * x.portions, 0)), target = d.policy.event_food_cost_pct;
  if (!guests) warnings.push('How many guests?');
  if (!date) warnings.push('Which date?');
  if (!dishes.length) warnings.push('No menu dish recognised');
  if (unmatched.length) warnings.push(`Not on the menu: ${unmatched.join(', ')} — needs a recipe before it can be costed`);
  if (date && date <= d.today) warnings.push('The date is not in the future');
  return { title, guests, date, location, dishes, unmatched, lines: Object.entries(need).map(([id, q]) => { const it = d.items.find((i) => i.id === id)!; return { item_id: id, name_en: it?.name_en || id, unit: it?.base_unit || '', qty_base: r2(q) }; }),
    cost, quote_net: cost ? Math.ceil(cost / (target / 100) / 10) * 10 : 0, target_pct: target, by, warnings };
}

export function parseBookingRules(d: Data, text: string, location: string): EventDraft {
  const t = text.slice(0, 600);
  const gm = t.match(/([\d٠-٩]+)\s*(?:guests?|people|persons?|pax|ضيف|ضيوف|شخص|أشخاص|اشخاص|نفر)/i) || t.match(/(?:for|لـ|ل)\s*([\d٠-٩]+)/i);
  const guests = gm ? numbers(gm[0])[0]?.value ?? null : null;
  const body = t.replace(/[\d٠-٩]+\s*(?:guests?|people|persons?|pax|ضيف|ضيوف|شخص|أشخاص|اشخاص|نفر)/gi, ' ').replace(/\b(on|for|next|this|the|with|and a|a)\b/gi, ' ');
  const parts = body.split(/,|،|\band\b|\s+و(?=\S)|\+|\n/).map((x) => x.replace(/(sunday|monday|tuesday|wednesday|thursday|friday|saturday|tomorrow|الأحد|الاحد|الاثنين|الثلاثاء|الأربعاء|الاربعاء|الخميس|الجمعة|السبت|بكرة|غدا|يوم|حفلة|party|event|booking)/gi, '').trim()).filter((x) => x.length > 2);
  return build(d, t.split(/[,،\n]/)[0].slice(0, 80), guests, resolveDate(d.today, t), location, parts, 'rules');
}

export async function parseBooking(env: LlmEnv & { AI_OFF?: boolean }, d: Data, text: string, location: string): Promise<EventDraft> {
  const rules = parseBookingRules(d, text, location);
  if (!rules.warnings.some((w) => /guests|date|dish|menu/i.test(w))) return rules;
  const r = await aiJson(env, `Read an event booking for a restaurant. Today is ${d.today}. Return {"title":string,"guests":number|null,"date":"YYYY-MM-DD"|null,"dishes":[string]} with dish names in English as the customer wrote them.`, text);
  const j = r?.data;
  if (!j || !Array.isArray(j.dishes)) return rules;
  const guests = Number(j.guests) > 0 && Number(j.guests) < 5000 ? Math.round(Number(j.guests)) : rules.guests;
  const date = typeof j.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.date) ? j.date : rules.date;
  const ai = build(d, String(j.title || rules.title).slice(0, 80), guests, date, location, j.dishes.slice(0, 12).map((x: any) => String(x).slice(0, 60)), r!.model);
  return ai.warnings.length <= rules.warnings.length ? ai : rules;
}
