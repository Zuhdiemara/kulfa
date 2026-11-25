// The fictional demo dataset, generated deterministically from the sandbox's "today": four weeks of sales, deliveries,
// transfers, production, waste and counts for a fictional group (warehouse, central kitchen, two branches).
// Nothing here is client data. Planted situations the demo is built to find:
//  - Branch A over-portions mozzarella (+20%) and loses tomatoes it doesn't record (+12%);
//  - Branch B's mozzarella is stocked under a duplicate item code, which looks like a variance until the codes are merged;
//  - the poultry supplier raised chicken breast 15% six days ago;
//  - two event platters at Branch A have no recipe (uncovered sales);
//  - a kitchen-to-branch transfer was only partly received five days ago and is still open.
import { addDays, at, daysBetween, weekday } from './dates.ts';
import { effects as effectsLite } from './ledger.ts';
import type { Batch, Count, Data, PosEvent, Invoice, Item, Location, MenuItem, Movement, Policy, PricePoint, Recipe, Sale, Supplier, SupplierItem, Transfer, User, Waste } from './types.ts';

export const DAYS = 28;
export const LOCATIONS: Location[] = [
  { id: 'WH', kind: 'warehouse', name_en: 'Central warehouse', name_ar: 'المستودع المركزي' },
  { id: 'CK', kind: 'kitchen', name_en: 'Central kitchen', name_ar: 'المطبخ المركزي' },
  { id: 'B1', kind: 'branch', name_en: 'Branch A · Olaya', name_ar: 'الفرع أ · العليا', brand_id: 'BR-1' },
  { id: 'B2', kind: 'branch', name_en: 'Branch B · Al Malqa', name_ar: 'الفرع ب · الملقا', brand_id: 'BR-1' },
];
/** One fictional brand in the demo; a group with several brands imports them (brands.csv) and tags each branch. */
export const BRANDS = [{ id: 'BR-1', name_en: 'Kulfa Grill (fictional)', name_ar: 'كلفة جريل (وهمي)' }];
export const USERS: User[] = [
  { id: 'U-CEO', name: 'Executive', role: 'ceo', locations: ['*'] },
  { id: 'U-CC', name: 'Cost controller', role: 'cost_controller', locations: ['*'] },
  { id: 'U-PROC', name: 'Procurement manager', role: 'procurement', locations: ['*'] },
  { id: 'U-WH', name: 'Warehouse manager', role: 'warehouse', locations: ['WH'] },
  { id: 'U-BM1', name: 'Branch A manager', role: 'branch_manager', locations: ['B1'] },
  { id: 'U-BM2', name: 'Branch B manager', role: 'branch_manager', locations: ['B2'] },
  { id: 'U-RCV1', name: 'Branch A receiver', role: 'receiver', locations: ['B1'] },
  { id: 'U-DRV', name: 'Driver', role: 'driver', locations: ['WH', 'CK'] },
  { id: 'U-CK', name: 'Central kitchen manager', role: 'kitchen', locations: ['CK'] },
  { id: 'U-ADM', name: 'System administrator', role: 'admin', locations: ['*'] },
];
export const SUPPLIERS: Supplier[] = [
  { id: 'S-DAIRY', name_en: 'Wadi Dairy', name_ar: 'ألبان الوادي', terms: 'credit', lead_days: 2, vat_registered: true, active: true },
  { id: 'S-MEAT', name_en: 'Najd Meats', name_ar: 'لحوم نجد', terms: 'credit', lead_days: 1, vat_registered: true, active: true },
  { id: 'S-POULTRY', name_en: 'Sahra Poultry', name_ar: 'دواجن الصحراء', terms: 'credit', lead_days: 1, vat_registered: true, active: true },
  { id: 'S-DRY', name_en: 'Qasr Dry Goods', name_ar: 'مواد القصر الغذائية', terms: 'credit', lead_days: 3, vat_registered: true, active: true },
  { id: 'S-BAKE', name_en: 'Furn Bakery', name_ar: 'مخبز الفرن', terms: 'cash', lead_days: 1, vat_registered: true, active: true },
  { id: 'S-VEG', name_en: 'Bustan Fresh', name_ar: 'خضار البستان', terms: 'cash', lead_days: 0, vat_registered: false, active: true, direct: true },
  { id: 'S-POULTRY2', name_en: 'Rimal Poultry', name_ar: 'دواجن الرمال', terms: 'credit', lead_days: 1, vat_registered: true, active: true },
  { id: 'S-PACK', name_en: 'Sundooq Packaging', name_ar: 'صندوق للتغليف', terms: 'cash', lead_days: 3, vat_registered: true, active: true },
];

type I = [id: string, en: string, ar: string, cat: string, unit: 'kg' | 'L' | 'pcs', price: number, supplier: string, pack: number, moq: number, shelf: number | null, extra?: Partial<Item>];
const RAW: I[] = [
  ['I-MOZ', 'Mozzarella cheese', 'جبن موزاريلا', 'dairy', 'kg', 32, 'S-DAIRY', 12, 12, 30],
  ['I-CHED', 'Cheddar slices', 'شرائح شيدر', 'dairy', 'kg', 38, 'S-DAIRY', 1, 5, 45],
  ['I-CREAM', 'Cooking cream', 'كريمة طبخ', 'dairy', 'L', 16, 'S-DAIRY', 12, 12, 60],
  ['I-MILK', 'Fresh milk', 'حليب طازج', 'dairy', 'L', 6, 'S-DAIRY', 2, 20, 5],
  ['I-YOG', 'Yogurt', 'زبادي', 'dairy', 'kg', 9, 'S-DAIRY', 2, 10, 14],
  ['I-BEEF', 'Minced beef', 'لحم بقري مفروم', 'meat', 'kg', 42, 'S-MEAT', 1, 10, 3],
  ['I-CHK', 'Chicken breast', 'صدور دجاج', 'poultry', 'kg', 24, 'S-POULTRY', 1, 20, 3],
  ['I-FLOUR', 'Flour', 'دقيق', 'dry', 'kg', 3.2, 'S-DRY', 45, 45, 180],
  ['I-PASTA', 'Penne pasta', 'مكرونة بيني', 'dry', 'kg', 6, 'S-DRY', 5, 10, 365],
  ['I-RICE', 'Basmati rice', 'أرز بسمتي', 'dry', 'kg', 8.5, 'S-DRY', 40, 40, 365],
  ['I-OIL', 'Frying oil', 'زيت قلي', 'dry', 'L', 7.5, 'S-DRY', 18, 18, 180],
  ['I-OLV', 'Olive oil', 'زيت زيتون', 'dry', 'L', 28, 'S-DRY', 5, 5, 365],
  ['I-SPICE', 'Shawarma spice mix', 'بهارات شاورما', 'dry', 'kg', 45, 'S-DRY', 1, 2, 365],
  ['I-TAH', 'Tahini', 'طحينة', 'dry', 'kg', 22, 'S-DRY', 1, 5, 180],
  ['I-PICK', 'Pickles', 'مخلل', 'dry', 'kg', 7, 'S-DRY', 4, 8, 180],
  ['I-SALT', 'Salt', 'ملح', 'dry', 'kg', 1.5, 'S-DRY', 1, 10, 720],
  ['I-SUGAR', 'Sugar', 'سكر', 'dry', 'kg', 3.8, 'S-DRY', 10, 10, 720],
  ['I-CHOC', 'Chocolate sauce', 'صوص شوكولاتة', 'dry', 'kg', 30, 'S-DRY', 2, 4, 180],
  ['I-COFFEE', 'Coffee beans', 'حبوب قهوة', 'dry', 'kg', 85, 'S-DRY', 1, 5, 180],
  ['I-BUN', 'Burger buns', 'خبز برجر', 'bakery', 'pcs', 0.9, 'S-BAKE', 1, 100, 3],
  ['I-PITA', 'Saj bread', 'خبز صاج', 'bakery', 'pcs', 0.6, 'S-BAKE', 10, 200, 3],
  ['I-TOM', 'Tomatoes', 'طماطم', 'vegetables', 'kg', 4.5, 'S-VEG', 1, 0, 6],
  ['I-ONI', 'Onions', 'بصل', 'vegetables', 'kg', 2.8, 'S-VEG', 1, 0, 20],
  ['I-LET', 'Lettuce', 'خس', 'vegetables', 'kg', 9, 'S-VEG', 1, 0, 5],
  ['I-POT', 'Potatoes', 'بطاطس', 'vegetables', 'kg', 3.5, 'S-VEG', 1, 0, 20],
  ['I-GAR', 'Garlic', 'ثوم', 'vegetables', 'kg', 12, 'S-VEG', 1, 0, 30],
  ['I-LEM', 'Lemons', 'ليمون', 'vegetables', 'kg', 6, 'S-VEG', 1, 0, 14],
  ['I-CUP', 'Takeaway cups', 'أكواب سفري', 'packaging', 'pcs', 0.35, 'S-PACK', 1000, 1000, null, { food: false }],
  ['I-BOX', 'Burger boxes', 'علب برجر', 'packaging', 'pcs', 0.5, 'S-PACK', 500, 500, null, { food: false }],
  // Planted duplicates and a dead code (master-data clean-up is part of the demo).
  ['I-MOZ2', 'Mozzarella block 2 kg', 'موزاريلا قالب ٢ كجم', 'dairy', 'kg', 32, 'S-DAIRY', 12, 12, 30],
  ['I-MOZ3', 'MOZZARELLA CHEESE (old code)', 'جبنة موزاريلا (كود قديم)', 'dairy', 'kg', 31, 'S-DAIRY', 12, 12, 30],
  ['I-TOM2', 'Tomato fresh', 'طماطم طازجة', 'vegetables', 'kg', 4.5, 'S-VEG', 1, 0, 6],
  ['I-CHK2', 'Chicken breast fillet', 'فيليه صدور دجاج', 'poultry', 'kg', 24, 'S-POULTRY', 1, 20, 3],
  ['I-ICEB', 'Iceberg lettuce (discontinued)', 'خس آيسبرغ (متوقف)', 'vegetables', 'kg', 10, 'S-VEG', 1, 0, 5],
];
const PREP: [string, string, string, number][] = [
  ['P-TSAUCE', 'Tomato sauce (kitchen)', 'صلصة طماطم (المطبخ)', 4],
  ['P-GSAUCE', 'Garlic sauce (kitchen)', 'صوص ثوم (المطبخ)', 5],
  ['P-CHKCOOK', 'Cooked shawarma chicken (kitchen)', 'دجاج شاورما مطبوخ (المطبخ)', 3],
];
export const BASE_PRICE: Record<string, number> = Object.fromEntries(RAW.map((r) => [r[0], r[5]]));

const MENU: [string, string, string, number, string][] = [
  ['M-BURG', 'Classic burger', 'برجر كلاسيك', 32, 'burgers'],
  ['M-CHB', 'Double cheeseburger', 'دبل تشيز برجر', 42, 'burgers'],
  ['M-PIZ', 'Margherita pizza', 'بيتزا مارغريتا', 38, 'pizza'],
  ['M-CPZ', 'Chicken pizza', 'بيتزا دجاج', 45, 'pizza'],
  ['M-PAS', 'Creamy chicken penne', 'بيني دجاج بالكريمة', 39, 'pasta'],
  ['M-SHW', 'Chicken shawarma saj', 'شاورما دجاج صاج', 18, 'shawarma'],
  ['M-SHP', 'Shawarma plate', 'صحن شاورما', 36, 'shawarma'],
  ['M-FRY', 'Fries', 'بطاطس مقلية', 12, 'sides'],
  ['M-SAL', 'Fattoush salad', 'سلطة فتوش', 22, 'sides'],
  ['M-LAT', 'Latte', 'لاتيه', 16, 'drinks'],
  ['M-CAKE', 'Chocolate cake', 'كيكة شوكولاتة', 24, 'desserts'],
  ['M-EVT', 'Event platter (party menu)', 'صينية مناسبات (قائمة حفلات)', 450, 'events'],
];
type L = Record<string, number>;
const MENU_RECIPES: Record<string, L> = {
  'M-BURG': { 'I-BEEF': 0.15, 'I-BUN': 1, 'I-CHED': 0.03, 'I-LET': 0.02, 'I-TOM': 0.03, 'I-ONI': 0.02, 'I-PICK': 0.01, 'I-BOX': 1 },
  'M-CHB': { 'I-BEEF': 0.3, 'I-BUN': 1, 'I-CHED': 0.06, 'I-LET': 0.02, 'I-TOM': 0.03, 'I-ONI': 0.02, 'I-PICK': 0.01, 'I-BOX': 1 },
  'M-PIZ': { 'I-FLOUR': 0.22, 'I-MOZ': 0.16, 'P-TSAUCE': 0.1, 'I-OLV': 0.01 },
  'M-CPZ': { 'I-FLOUR': 0.22, 'I-MOZ': 0.16, 'P-TSAUCE': 0.08, 'P-CHKCOOK': 0.1 },
  'M-PAS': { 'I-PASTA': 0.14, 'I-CREAM': 0.1, 'P-CHKCOOK': 0.09, 'I-MOZ': 0.03, 'I-GAR': 0.005 },
  'M-SHW': { 'I-PITA': 1, 'P-CHKCOOK': 0.12, 'P-GSAUCE': 0.03, 'I-PICK': 0.02, 'I-POT': 0.04 },
  'M-SHP': { 'P-CHKCOOK': 0.22, 'I-RICE': 0.12, 'P-GSAUCE': 0.05, 'I-PICK': 0.03, 'I-POT': 0.1, 'I-LET': 0.03 },
  'M-FRY': { 'I-POT': 0.22, 'I-OIL': 0.03, 'I-SALT': 0.003 },
  'M-SAL': { 'I-LET': 0.1, 'I-TOM': 0.08, 'I-ONI': 0.03, 'I-LEM': 0.02, 'I-OLV': 0.015, 'I-PITA': 0.5 },
  'M-LAT': { 'I-COFFEE': 0.018, 'I-MILK': 0.2, 'I-SUGAR': 0.005, 'I-CUP': 1 },
  'M-CAKE': { 'I-FLOUR': 0.06, 'I-SUGAR': 0.05, 'I-CHOC': 0.04, 'I-CREAM': 0.04, 'I-MILK': 0.05 },
};
// Kitchen recipes: lines produce output_qty of the output item.
const PREP_RECIPES: Record<string, { out: string; qty: number; yield: number; lines: L }> = {
  'R-TS': { out: 'P-TSAUCE', qty: 10, yield: 100, lines: { 'I-TOM': 12, 'I-OLV': 0.3, 'I-GAR': 0.2, 'I-SALT': 0.1, 'I-SUGAR': 0.1 } },
  'R-GS': { out: 'P-GSAUCE', qty: 5, yield: 100, lines: { 'I-GAR': 1.2, 'I-OIL': 3, 'I-LEM': 0.6, 'I-SALT': 0.05 } },
  'R-CC': { out: 'P-CHKCOOK', qty: 10, yield: 71, lines: { 'I-CHK': 14, 'I-SPICE': 0.3, 'I-YOG': 1, 'I-OIL': 0.3, 'I-LEM': 0.3 } },
};
const BASE_QTY: Record<string, number> = { 'M-BURG': 60, 'M-CHB': 35, 'M-PIZ': 40, 'M-CPZ': 30, 'M-PAS': 25, 'M-SHW': 120, 'M-SHP': 40, 'M-FRY': 110, 'M-SAL': 30, 'M-LAT': 70, 'M-CAKE': 20 };
const BRANCH_SCALE: Record<string, number> = { B1: 1, B2: 0.7 };
const DAY_FACTOR = [1.05, 0.9, 0.9, 0.95, 1.2, 1.3, 1.1]; // Sun..Sat (Thursday and Friday evenings are busiest)
// Planted sales habits for the profit analytics: Branch B sells fewer fries and lattes per main; Branch A fewer desserts.
const MIX: Record<string, Record<string, number>> = { B1: { 'M-CAKE': 0.65 }, B2: { 'M-FRY': 0.72, 'M-LAT': 0.78 } };
// Hidden reality (what the analysis should uncover): actual usage factors per branch and item.
const OVERUSE: Record<string, L> = { B1: { 'I-MOZ': 1.28, 'P-CHKCOOK': 1.14, 'I-BEEF': 1.09, 'I-TOM': 1.25, 'I-CHED': 1.12, 'I-LET': 1.18, 'I-POT': 1.1, 'I-OIL': 1.2 }, B2: { 'I-MOZ': 1.03 } };
const DEFAULT_OVERUSE: Record<string, number> = { B1: 1.02, B2: 1.012, CK: 1.0 };
const CK_OVERUSE: L = { 'I-CHK': 1.04 };
const EVENT_HIDDEN: L = { 'P-CHKCOOK': 4, 'I-LET': 2, 'I-TOM': 2, 'I-PITA': 40, 'P-GSAUCE': 1, 'I-RICE': 3 };
const VEG = new Set(['I-TOM', 'I-ONI', 'I-LET', 'I-POT', 'I-GAR', 'I-LEM']);

/**
 * Which problems are planted. The default reproduces the demo exactly; the AI benchmark (eval/ai-bench) generates
 * other scenarios with known answers, so a method can be scored on cases it was not written for.
 */
export interface Scenario {
  overuse: Record<string, L>; defaultOveruse: Record<string, number>;
  /** The branch that stocks mozzarella under the duplicate code I-MOZ2, or none. */
  duplicate: 'B1' | 'B2' | null;
  priceRise: { item: string; from: number; to: number; days: number } | null;
  oilCreep: boolean;
  events: { loc: 'B1' | 'B2'; days: number[] } | null;
  /** A kitchen-to-branch delivery that arrives short (a kitchen item). */
  short: { loc: 'B1' | 'B2'; item: string; qty: number } | null;
  voids: { loc: 'B1' | 'B2'; cashier: string } | null;
  seedKey?: string;
}
export const DEFAULT_SCENARIO: Scenario = {
  overuse: OVERUSE, defaultOveruse: DEFAULT_OVERUSE, duplicate: 'B2', priceRise: { item: 'I-CHK', from: 24, to: 27.6, days: 6 }, oilCreep: true,
  events: { loc: 'B1', days: [8, 19] }, short: { loc: 'B2', item: 'P-CHKCOOK', qty: 1.5 }, voids: { loc: 'B1', cashier: 'C3' },
};

export const SUPPLIER_ITEMS: SupplierItem[] = [
  ['S-DAIRY', 'I-MOZ', 'MOZZ BLOCK 2KG X6', 'ctn', 12], ['S-DAIRY', 'I-MOZ2', 'MOZZARELLA 2KG BLOCK', 'ctn', 12],
  ['S-DAIRY', 'I-CHED', 'CHEDDAR SLICES 1KG', 'kg', 1], ['S-DAIRY', 'I-CREAM', 'COOKING CREAM 1L X12', 'ctn', 12],
  ['S-DAIRY', 'I-MILK', 'FRESH MILK 2L', 'btl', 2], ['S-DAIRY', 'I-YOG', 'YOGHURT 2KG', 'tub', 2],
  ['S-MEAT', 'I-BEEF', 'MINCED BEEF 80/20', 'kg', 1], ['S-POULTRY', 'I-CHK', 'CHICKEN BREAST FILLET', 'kg', 1],
  ['S-DRY', 'I-FLOUR', 'FLOUR NO.1 45KG', 'bag', 45], ['S-DRY', 'I-PASTA', 'PENNE 5KG', 'bag', 5], ['S-DRY', 'I-RICE', 'BASMATI RICE 40KG', 'bag', 40],
  ['S-DRY', 'I-OIL', 'SUNFLOWER OIL 18L', 'tin', 18], ['S-DRY', 'I-OLV', 'OLIVE OIL 5L', 'tin', 5], ['S-DRY', 'I-SPICE', 'SHAWARMA SPICE 1KG', 'kg', 1],
  ['S-DRY', 'I-TAH', 'TAHINI 1KG', 'kg', 1], ['S-DRY', 'I-PICK', 'PICKLES 4KG', 'jar', 4], ['S-DRY', 'I-SALT', 'SALT 1KG', 'kg', 1],
  ['S-DRY', 'I-SUGAR', 'SUGAR 10KG', 'bag', 10], ['S-DRY', 'I-CHOC', 'CHOC SAUCE 2KG', 'btl', 2], ['S-DRY', 'I-COFFEE', 'COFFEE BEANS 1KG', 'kg', 1],
  ['S-BAKE', 'I-BUN', 'BURGER BUN', 'pcs', 1], ['S-BAKE', 'I-PITA', 'SAJ BREAD 10PCS', 'pack', 10],
  ['S-VEG', 'I-TOM', 'طماطم', 'kg', 1], ['S-VEG', 'I-ONI', 'بصل', 'kg', 1], ['S-VEG', 'I-LET', 'خس', 'kg', 1],
  ['S-VEG', 'I-POT', 'بطاطس', 'kg', 1], ['S-VEG', 'I-GAR', 'ثوم', 'kg', 1], ['S-VEG', 'I-LEM', 'ليمون', 'kg', 1],
  ['S-PACK', 'I-CUP', 'TAKEAWAY CUP 12OZ X1000', 'ctn', 1000], ['S-PACK', 'I-BOX', 'BURGER BOX X500', 'ctn', 500],
].map(([s, i, d, u, f], n) => ({ id: `SI-${String(n + 1).padStart(3, '0')}`, supplier_id: s as string, item_id: i as string, source_desc: d as string, unit: u as string, factor: f as number, mapped_by: 'U-CC', mapped_at: '2026-01-01T09:00:00' }));

export const DEFAULT_POLICY: Policy = {
  valuation: 'weighted_average', vat_rate: null, vat_confirmed: false, staff_meals: 'consumption_only', refunds: 'consumption_kept',
  packaging_in_food_cost: false, price_alert_pct: 5, variance_alert_pts: 2, transfer_sla_hours: 24, cash_cap_daily: 600,
  review_days: 2, service_z: 1.28, auto_accept_confidence: 0.9, targets: { B1: 27, B2: 27 },
  fixed_costs: { B1: null, B2: null }, other_variable_pct: { B1: null, B2: null }, pos_patterns_enabled: false, event_food_cost_pct: 30,
};

/** Deterministic pseudo-random numbers, so the same day always produces the same dataset. */
function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const up = (n: number, step: number) => Math.ceil(n / step - 1e-9) * step;

export function buildRecipes(): Recipe[] {
  const out: Recipe[] = [];
  for (const [m, lines] of Object.entries(MENU_RECIPES)) {
    const id = `R-${m.slice(2)}`;
    out.push({ id, kind: 'menu', menu_item_id: m, name_en: MENU.find((x) => x[0] === m)![1], versions: [
      { id: `${id}-v1`, recipe_id: id, version: 1, effective_from: '2026-01-01', effective_to: null, yield_pct: 100, output_qty: 1, approved_by: 'U-CC', lines: Object.entries(lines).map(([item_id, qty_base]) => ({ item_id, qty_base })) }] });
  }
  for (const [id, r] of Object.entries(PREP_RECIPES))
    out.push({ id, kind: 'prep', output_item_id: r.out, name_en: PREP.find((p) => p[0] === r.out)![1], versions: [
      { id: `${id}-v1`, recipe_id: id, version: 1, effective_from: '2026-01-01', effective_to: null, yield_pct: r.yield, output_qty: r.qty, approved_by: 'U-CC', lines: Object.entries(r.lines).map(([item_id, qty_base]) => ({ item_id, qty_base })) }] });
  return out;
}

export function seed(today: string, sc: Scenario = DEFAULT_SCENARIO): Data {
  const rand = rng(sc.seedKey ? `kulfa:${today}:${sc.seedKey}` : `kulfa:${today}`);
  const from = addDays(today, -DAYS), to = addDays(today, -1);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const items: Item[] = [
    ...RAW.map(([id, en, ar, cat, unit, , sup, pack, moq, shelf, extra]) => ({ id, name_en: en, name_ar: ar, category: cat, base_unit: unit, kind: 'raw' as const, status: id === 'I-ICEB' ? 'discontinued' as const : 'active' as const, merged_into: null, pack_size: pack, moq, shelf_days: shelf, default_supplier: sup, effective_to: id === 'I-ICEB' ? '2026-06-30' : null, food: true, ...extra })),
    ...PREP.map(([id, en, ar, shelf]) => ({ id, name_en: en, name_ar: ar, category: 'kitchen', base_unit: 'kg' as const, kind: 'prep' as const, status: 'active' as const, merged_into: null, pack_size: 1, moq: 0, shelf_days: shelf, default_supplier: null, food: true })),
  ];
  const menu: MenuItem[] = MENU.map(([id, en, ar, price, category]) => ({ id, name_en: en, name_ar: ar, price, category }));
  const recipes = buildRecipes();
  const movements: Movement[] = [], transfers: Transfer[] = [], sales: Sale[] = [], waste: Waste[] = [], batches: Batch[] = [], prices: PricePoint[] = [], invoices: Invoice[] = [];
  const stock: Record<string, Record<string, number>> = { WH: {}, CK: {}, B1: {}, B2: {} };
  const add = (loc: string, item: string, q: number) => { stock[loc][item] = r2((stock[loc][item] || 0) + q); };
  // Branch B's mozzarella moves under the duplicate code I-MOZ2 (the warehouse picks it under the old code).
  const code = (loc: string, item: string) => (loc === sc.duplicate && item === 'I-MOZ' ? 'I-MOZ2' : item);
  let mid = 0;
  const mv = (m: Omit<Movement, 'id' | 'recorded_at' | 'actor' | 'idem_key'> & { recorded_at?: string; actor?: string }) => {
    const id = `MV-${String(++mid).padStart(5, '0')}`;
    movements.push({ id, recorded_at: m.recorded_at || m.event_at, actor: m.actor || 'seed', idem_key: `seed:${id}`, ...m } as Movement);
  };

  // 1. Sales and the true daily usage per location (the hidden reality).
  const usage: Record<string, Record<string, number>[]> = { B1: [], B2: [], CK: [] };
  const theoPrep: Record<string, number>[] = []; // prep items the branches need each day
  days.forEach((d, di) => {
    const prepNeed: Record<string, number> = {};
    for (const b of ['B1', 'B2']) {
      const u: Record<string, number> = {};
      const use = (item: string, q: number) => { const k = code(b, item); u[k] = (u[k] || 0) + q; if (item.startsWith('P-')) prepNeed[item] = (prepNeed[item] || 0) + q; };
      for (const [m, base] of Object.entries(BASE_QTY)) {
        const qty = Math.max(0, Math.round(base * BRANCH_SCALE[b] * (MIX[b]?.[m] ?? 1) * DAY_FACTOR[weekday(d)] * (0.85 + rand() * 0.3)));
        const price = MENU.find((x) => x[0] === m)![3], gross = r2(qty * price), net = r2(gross / 1.15);
        sales.push({ location_id: b, sale_date: d, menu_item_id: m, qty, gross, discount: 0, vat: r2(gross - net), net, flag: 'normal' });
        for (const [it, q] of Object.entries(MENU_RECIPES[m])) use(it, q * qty * (sc.overuse[b]?.[it] ?? sc.defaultOveruse[b]));
      }
      const staff = b === 'B1' ? 6 : 4, comp = 1;
      sales.push({ location_id: b, sale_date: d, menu_item_id: 'M-SHW', qty: staff, gross: 0, discount: 0, vat: 0, net: 0, flag: 'staff_meal' });
      sales.push({ location_id: b, sale_date: d, menu_item_id: 'M-BURG', qty: comp, gross: 0, discount: 0, vat: 0, net: 0, flag: 'comp' });
      for (const [it, q] of Object.entries(MENU_RECIPES['M-SHW'])) use(it, q * staff);
      for (const [it, q] of Object.entries(MENU_RECIPES['M-BURG'])) use(it, q * comp);
      if (sc.events && b === sc.events.loc && sc.events.days.includes(di)) {
        sales.push({ location_id: b, sale_date: d, menu_item_id: 'M-EVT', qty: 1, gross: 450, discount: 0, vat: r2(450 - 450 / 1.15), net: r2(450 / 1.15), flag: 'normal' });
        for (const [it, q] of Object.entries(EVENT_HIDDEN)) use(it, q);
      }
      usage[b].push(u);
    }
    theoPrep.push(prepNeed);
  });

  // 2. Opening stock: three days of usage at branches and the kitchen, a week at the warehouse.
  const avg = (loc: 'B1' | 'B2', item: string) => usage[loc].slice(0, 7).reduce((s, u) => s + (u[item] || 0), 0) / 7;
  for (const b of ['B1', 'B2'] as const) for (const it of new Set(usage[b].flatMap((u) => Object.keys(u)))) add(b, it, r2(avg(b, it) * (it.startsWith('P-') ? 1 : 3)));
  // Kitchen production plan: every second day, enough prep for the next two days (+3%).
  const ckUse: Record<string, number>[] = days.map(() => ({}));
  const plan: { di: number; recipe: string; out: number }[] = [];
  for (let di = 0; di < DAYS; di += 2) {
    for (const [rid, r] of Object.entries(PREP_RECIPES)) {
      const need = (theoPrep[di][r.out] || 0) + (theoPrep[di + 1]?.[r.out] || 0);
      const out = up(need * 1.03, 0.5);
      plan.push({ di, recipe: rid, out });
      for (const [it, q] of Object.entries(r.lines)) ckUse[di][it] = (ckUse[di][it] || 0) + (q * out / r.qty) * (CK_OVERUSE[it] ?? 1);
    }
  }
  for (const it of new Set(ckUse.flatMap((u) => Object.keys(u)))) add('CK', it, r2(ckUse.slice(0, 6).reduce((s, u) => s + (u[it] || 0), 0) / 2));
  for (const p of PREP) add('CK', p[0], 0);
  // Warehouse opening: a week of what it supplies (everything except vegetables and prep).
  const whDaily: Record<string, number> = {};
  for (const loc of ['B1', 'B2'] as const) for (const u of usage[loc].slice(0, 7)) for (const [it, q] of Object.entries(u)) if (!VEG.has(it) && !it.startsWith('P-')) whDaily[it] = (whDaily[it] || 0) + q / 7;
  for (const u of ckUse.slice(0, 7)) for (const [it, q] of Object.entries(u)) if (!VEG.has(it)) whDaily[it] = (whDaily[it] || 0) + q / 7;
  for (const [it, q] of Object.entries(whDaily)) add('WH', it, up(q * 7, 0.5));
  add('WH', 'I-MOZ3', 6); add('WH', 'I-CHK2', 0); add('WH', 'I-TOM2', 0);

  const counts: Count[] = [];
  const snapshot = (loc: string, d: string, kind: 'opening' | 'closing') => counts.push({ id: `CNT-${loc}-${kind}`, location_id: loc, count_date: d, kind, status: 'approved', counted_by: 'seed', approved_by: 'U-CC', lines: Object.fromEntries(Object.entries(stock[loc]).map(([k, v]) => [k, r2(Math.max(0, v))])) });
  for (const loc of ['WH', 'CK', 'B1', 'B2']) snapshot(loc, from, 'opening');
  // The ledger starts from the approved opening count (one opening-balance movement per line).
  for (const c of counts) for (const [item, q] of Object.entries(c.lines)) if (q) mv({ type: 'count_adjustment', item_id: item, qty_base: q, from_loc: c.location_id, event_at: at(from, '00:00'), recorded_at: at(from, '06:00'), ref_type: 'opening_count', ref_id: c.id, actor: 'U-CC', approved_by: 'U-CC' });

  // Prices known before the period (the opening valuation uses them).
  let pid = 0;
  const price = (item: string, sup: string, p: number, q: number, d: string, inv: string | null) => prices.push({ id: `PH-${String(++pid).padStart(4, '0')}`, item_id: item, supplier_id: sup, price_base: r2(p), qty_base: q, effective: d, invoice_id: inv });
  for (const [id, , , , , p, sup] of RAW) price(id, sup, p, 0, addDays(from, -3), null);

  // 3. Purchases into the warehouse: each supplier delivers on its own rhythm, covering the coming days.
  let ino = 0;
  const invoice = (sup: string, loc: string, d: string, lines: { item: string; qty: number; price: number }[]) => {
    ino++;
    const id = `INV-S${String(ino).padStart(4, '0')}`, no = `${sup.slice(2, 5)}-${String(41200 + ino * 7)}`;
    const si = (item: string) => SUPPLIER_ITEMS.find((s) => s.supplier_id === sup && s.item_id === item)!;
    const ls = lines.map((l, n) => { const s = si(l.item); const q = r2(l.qty / s.factor); return { line_no: n + 1, source_desc: s.source_desc, qty: q, unit: s.unit, unit_price: r2(l.price * s.factor), line_total: r2(q * l.price * s.factor), item_id: l.item, factor: s.factor, confidence: 1, match_score: 1, flags: [] }; });
    const subtotal = r2(ls.reduce((s, l) => s + l.line_total, 0)), vatReg = SUPPLIERS.find((s) => s.id === sup)!.vat_registered;
    const vat = vatReg ? r2(subtotal * 0.15) : 0;
    invoices.push({ id, supplier_id: sup, supplier_raw: SUPPLIERS.find((s) => s.id === sup)!.name_en, invoice_no: no, invoice_date: d, location_id: loc, subtotal, vat, total: r2(subtotal + vat), status: 'approved', confidence: 1, flags: [], adapter: 'history', created_by: 'U-WH', created_at: at(d, '10:00'), approved_by: 'U-CC', approved_at: at(d, '15:00'), lines: ls });
    for (const l of ls) {
      const q = r2(l.qty * l.factor);
      mv({ type: 'purchase_receipt', item_id: l.item_id!, qty_base: q, to_loc: loc, unit_cost: r2(l.unit_price / l.factor), event_at: at(d, '08:30'), recorded_at: at(d, '15:00'), ref_type: 'invoice', ref_id: id, actor: 'U-CC', approved_by: 'U-CC' });
      add(loc, l.item_id!, q);
      price(l.item_id!, sup, l.unit_price / l.factor, q, d, id);
    }
  };
  const priceOn = (item: string, d: string) => {
    let p = BASE_PRICE[item] * (0.98 + rand() * 0.04);
    const R = sc.priceRise;
    if (R && item === R.item) p = d >= addDays(today, -R.days) ? R.to : R.from;
    // Frying oil creeps up about 1% a week: small steps nobody notices on one invoice.
    if (sc.oilCreep && item === 'I-OIL') p = r2(BASE_PRICE['I-OIL'] * (1 + 0.0015 * daysBetween(from, d)));
    return r2(p);
  };

  // 4. Day by day: purchases, direct vegetables, kitchen production, transfers, usage and waste.
  let tno = 0;
  const transfer = (fromLoc: string, toLoc: string, d: string, lines: Record<string, number>, opts: { short?: Record<string, number>; lateConfirm?: number } = {}) => {
    const ls = Object.entries(lines).filter(([, q]) => q > 0);
    if (!ls.length) return;
    const id = `TR-${String(++tno).padStart(4, '0')}`, dispatched = at(d, '07:00'), received = at(d, '09:00');
    // Branches confirm late (the brief: usually about three days): the goods arrive at 09:00, the confirmation comes later.
    const confirm = opts.lateConfirm ? at(addDays(d, opts.lateConfirm), '10:30') : at(d, '09:05');
    const partial = !!opts.short;
    transfers.push({ id, code: `K${String(4000 + tno)}`, from_loc: fromLoc, to_loc: toLoc, status: partial ? 'partially_received' : 'received', requested_by: toLoc === 'CK' ? 'U-CK' : toLoc === 'B1' ? 'U-BM1' : 'U-BM2', approved_by: 'U-WH', allocated_by: 'U-WH', dispatched_by: 'U-DRV', received_by: toLoc === 'B1' ? 'U-RCV1' : toLoc === 'B2' ? 'U-BM2' : 'U-CK', created_at: at(addDays(d, -1), '21:30'), dispatched_at: dispatched, received_at: confirm, sla_due: at(addDays(d, 1), '07:00'), urgent: rand() < 0.4,
      lines: ls.map(([item, q]) => { const s = opts.short?.[item] || 0; return { item_id: item, qty_requested: q, qty_allocated: q, qty_dispatched: q, qty_received: r2(q - s), qty_damaged: 0, note: s ? 'Short on arrival' : null }; }) });
    for (const [item, q] of ls) {
      const s = opts.short?.[item] || 0;
      mv({ type: 'transfer_dispatch', item_id: item, qty_base: q, from_loc: fromLoc, to_loc: toLoc, event_at: dispatched, recorded_at: dispatched, ref_type: 'transfer', ref_id: id, actor: 'U-DRV' });
      add(fromLoc, item, -q);
      mv({ type: 'transfer_receipt', item_id: item, qty_base: r2(q - s), from_loc: fromLoc, to_loc: toLoc, event_at: received, recorded_at: confirm, ref_type: 'transfer', ref_id: id, actor: toLoc === 'B1' ? 'U-RCV1' : toLoc === 'B2' ? 'U-BM2' : 'U-CK' });
      add(toLoc, item, r2(q - s));
    }
  };
  const supplierDays: Record<string, number> = { 'S-DAIRY': 3, 'S-MEAT': 2, 'S-POULTRY': 2, 'S-DRY': 7, 'S-BAKE': 2, 'S-PACK': 7 };
  const need = (fromDi: number, n: number, locs: ('B1' | 'B2' | 'CK')[], pred: (it: string) => boolean) => {
    const out: Record<string, number> = {};
    // Past the end of the period, assume the same weekday as last week (so stock on the last day isn't run down).
    for (let k = fromDi; k < fromDi + n; k++) { const kk = k < DAYS ? k : k - 7; for (const loc of locs) for (const [it, q] of Object.entries(loc === 'CK' ? ckUse[kk] : usage[loc][kk])) if (pred(it)) out[it] = (out[it] || 0) + q; }
    return out;
  };
  days.forEach((d, di) => {
    // Supplier deliveries into the warehouse.
    for (const [sup, every] of Object.entries(supplierDays)) {
      if (di % every !== 0) continue;
      // Short-shelf-life suppliers deliver only what is needed until the next delivery (plus 8%); others a little more.
      const shortLife = RAW.some((r) => r[6] === sup && (r[9] ?? 99) <= 5);
      const want = need(di, every + (shortLife ? 0 : 2), ['B1', 'B2', 'CK'], (it) => (RAW.find((r) => r[0] === it)?.[6] === sup) || (it === 'I-MOZ2' && sup === 'S-DAIRY'));
      const lines = Object.entries(want).map(([item, q]) => {
        const onHand = stock.WH[item] || 0, gap = q * 1.08 - onHand;
        const s = SUPPLIER_ITEMS.find((x) => x.supplier_id === sup && x.item_id === item)!;
        return { item, qty: gap > 0 ? up(gap, s.factor) : 0, price: priceOn(item === 'I-MOZ2' ? 'I-MOZ' : item, d) };
      }).filter((l) => l.qty > 0);
      if (lines.length) invoice(sup, 'WH', d, lines);
    }
    // Direct vegetables to each branch and the kitchen, every second day, paid in cash.
    if (di === DAYS - 4) invoice('S-VEG', 'B2', d, [{ item: 'I-LET', qty: 25, price: priceOn('I-LET', d) }]); // over-ordered lettuce
    if (di % 2 === 0) for (const loc of ['B1', 'B2', 'CK'] as const) {
      const want = need(di, 2, [loc], (it) => VEG.has(it));
      const lines = Object.entries(want).map(([item, q]) => ({ item, qty: up(Math.max(0, q * 1.06 - (stock[loc][item] || 0)), 0.5), price: priceOn(item, d) })).filter((l) => l.qty > 0);
      if (lines.length) invoice('S-VEG', loc, d, lines);
    }
    // Warehouse to kitchen and branches every second day (raw items), kitchen to branches (prep).
    if (di % 2 === 0) {
      for (const loc of ['CK', 'B1', 'B2'] as const) {
        const want = need(di, 2, [loc], (it) => !VEG.has(it) && !it.startsWith('P-'));
        const lines = Object.fromEntries(Object.entries(want).map(([it, q]) => [it, up(Math.max(0, q * 1.05 - (stock[loc][it] || 0)), 0.5)]));
        transfer('WH', loc, d, lines, { lateConfirm: loc !== 'CK' && rand() < 0.6 ? 1 + Math.floor(rand() * 3) : 0 });
      }
    }
    // Kitchen production (consumes raw, outputs prep) before the kitchen dispatch.
    for (const p of plan.filter((x) => x.di === di)) {
      const r = PREP_RECIPES[p.recipe], bid = `BT-${String(batches.length + 1).padStart(4, '0')}`;
      batches.push({ id: bid, recipe_id: p.recipe, location_id: 'CK', batch_date: d, planned_qty: p.out, output_qty: p.out, status: 'recorded', recorded_by: 'U-CK' });
      for (const [it, q] of Object.entries(r.lines)) {
        const used = r2(q * p.out / r.qty * (CK_OVERUSE[it] ?? 1));
        mv({ type: 'production_consumption', item_id: it, qty_base: r2(q * p.out / r.qty), from_loc: 'CK', event_at: at(d, '05:30'), ref_type: 'batch', ref_id: bid, actor: 'U-CK' });
        add('CK', it, -used);
      }
      mv({ type: 'production_output', item_id: r.out, qty_base: p.out, to_loc: 'CK', event_at: at(d, '06:30'), ref_type: 'batch', ref_id: bid, actor: 'U-CK' });
      add('CK', r.out, p.out);
    }
    if (di % 2 === 0) for (const b of ['B1', 'B2'] as const) {
      // Each branch gets its own two-day need of each kitchen item, plus a small buffer, less what it still has.
      const lines: Record<string, number> = {};
      for (const p of PREP) lines[p[0]] = up(Math.max(0, need(di, 2, [b], (it) => it === p[0])[p[0]] * 1.04 - (stock[b][p[0]] || 0)), 0.5);
      const short = sc.short && b === sc.short.loc && di === DAYS - 6 ? { [sc.short.item]: sc.short.qty } : undefined;
      transfer('CK', b, d, lines, { short, lateConfirm: rand() < 0.5 ? 1 + Math.floor(rand() * 3) : 0 });
    }
    // Usage (counts later reveal it) and recorded waste.
    for (const b of ['B1', 'B2'] as const) for (const [it, q] of Object.entries(usage[b][di])) add(b, it, -r2(q));
    const w = (loc: string, item: string, q: number, reason: Waste['reason']) => {
      const id = `WS-${String(waste.length + 1).padStart(4, '0')}`;
      waste.push({ id, location_id: loc, item_id: item, qty_base: q, reason, at: at(d, '22:00'), recorded_by: loc === 'CK' ? 'U-CK' : loc === 'B1' ? 'U-BM1' : 'U-BM2' });
      mv({ type: 'waste', item_id: item, qty_base: q, from_loc: loc, event_at: at(d, '22:00'), ref_type: 'waste', ref_id: id, actor: loc === 'CK' ? 'U-CK' : loc === 'B1' ? 'U-BM1' : 'U-BM2' });
      add(loc, item, -q);
    };
    if (di % 3 === 1) { w('B1', 'I-TOM', 0.6, 'spoilage'); w('B1', 'I-LET', 0.4, 'spoilage'); }
    if (di % 4 === 2) { w('B2', 'I-LET', 0.3, 'spoilage'); w('B2', 'P-TSAUCE', 0.5, 'over_production'); }
    if (di % 7 === 5) w('CK', 'P-CHKCOOK', 0.8, 'over_production');
  });
  for (const loc of ['WH', 'CK', 'B1', 'B2']) snapshot(loc, to, 'closing');
  // After the closing count the book is set to what was counted: the adjustment is usage the ledger can't see
  // (branch sales are not booked item by item) plus anything unexplained.
  for (const c of counts.filter((k) => k.kind === 'closing')) {
    const ledger: Record<string, number> = {};
    for (const m of movements) for (const [b, l, q] of effectsLite(m)) if (b === 'on_hand' && l === c.location_id) ledger[m.item_id] = (ledger[m.item_id] || 0) + q;
    for (const item of new Set([...Object.keys(ledger), ...Object.keys(c.lines)])) {
      const diff = r2((c.lines[item] || 0) - (ledger[item] || 0));
      if (Math.abs(diff) > 0.001) mv({ type: 'count_adjustment', item_id: item, qty_base: diff, from_loc: c.location_id, event_at: at(to, '23:30'), recorded_at: at(today, '08:00'), ref_type: 'closing_count', ref_id: c.id, actor: 'U-CC', approved_by: 'U-CC' });
    }
  }

  // 5. Today's open work (after the period): one transfer in transit to Branch A, one allocated for the kitchen, one request waiting.
  // Today's open transfers never ask for more than half of what the warehouse counted last night.
  const whClose = counts.find((k) => k.location_id === 'WH' && k.kind === 'closing')!.lines;
  const whNeed = (loc: 'B1' | 'CK') => Object.fromEntries(Object.entries(loc === 'CK' ? ckUse[DAYS - 2] : usage[loc][DAYS - 1]).filter(([it]) => !VEG.has(it) && !it.startsWith('P-'))
    .map(([it, q]) => [it, Math.min(up(q * 2, 0.5), Math.floor((whClose[it] || 0) / 2 * 2) / 2)] as [string, number]).filter(([, q]) => q > 0).slice(0, 6));
  const open = (status: Transfer['status'], fromLoc: string, toLoc: string, lines: Record<string, number>, requested_by: string) => {
    if (!Object.keys(lines).length) return;
    const id = `TR-${String(++tno).padStart(4, '0')}`;
    const ls = Object.entries(lines).map(([item_id, q]) => ({ item_id, qty_requested: q, qty_allocated: ['allocated', 'dispatched'].includes(status) ? q : 0, qty_dispatched: status === 'dispatched' ? q : 0, qty_received: 0, qty_damaged: 0 }));
    transfers.push({ id, code: `K${String(4000 + tno)}`, from_loc: fromLoc, to_loc: toLoc, status, requested_by, approved_by: status === 'submitted' ? null : 'U-WH', allocated_by: ['allocated', 'dispatched'].includes(status) ? 'U-WH' : null, dispatched_by: status === 'dispatched' ? 'U-DRV' : null, created_at: at(addDays(today, -1), '21:40'), dispatched_at: status === 'dispatched' ? at(today, '07:10') : null, sla_due: at(addDays(today, 1), '07:00'), urgent: true, lines: ls });
    if (status === 'dispatched') for (const l of ls) mv({ type: 'transfer_dispatch', item_id: l.item_id, qty_base: l.qty_dispatched, from_loc: fromLoc, to_loc: toLoc, event_at: at(today, '07:10'), ref_type: 'transfer', ref_id: id, actor: 'U-DRV' });
  };
  open('dispatched', 'WH', 'B1', whNeed('B1'), 'U-BM1');
  open('allocated', 'WH', 'CK', whNeed('CK'), 'U-CK');
  open('submitted', 'WH', 'B2', Object.fromEntries(Object.entries({ 'I-FLOUR': 10, 'I-CHED': 3, 'I-BUN': 120, 'I-CUP': 150 }).map(([k, q]) => [k, Math.min(q, Math.floor((whClose[k] || 0) / 4))] as [string, number]).filter(([, q]) => q > 0)), 'U-BM2');

  // Quotes from a second poultry supplier (price lists, not purchases).
  const quotes: Data['quotes'] = [0, 10, 20].map((k, i) => ({ id: `QT-${i + 1}`, item_id: 'I-CHK', supplier_id: 'S-POULTRY2', price_base: k < 20 ? 25.2 : 26.4, qty_base: 0, effective: addDays(from, k), invoice_id: null }));
  // POS adjustments by shift and pseudonymous cashier code. Planted: one evening cashier at Branch A voids far more than peers.
  const posEvents: PosEvent[] = [];
  for (const d of days) for (const b of ['B1', 'B2'] as const) for (const [shift, cashiers] of [['day', ['C1', 'C2']], ['evening', ['C3', 'C4']]] as const) for (const c of cashiers) {
    const rate = sc.voids && b === sc.voids.loc && c === sc.voids.cashier ? 6 : 1.6;
    const voids = Math.floor(rate * (0.6 + rand() * 0.8)), refunds = rand() < 0.25 ? 1 : 0;
    if (voids) posEvents.push({ location_id: b, date: d, shift, cashier: `${b}-${c}`, kind: 'void', qty: voids, value: r2(voids * (25 + rand() * 15)) });
    if (refunds) posEvents.push({ location_id: b, date: d, shift, cashier: `${b}-${c}`, kind: 'refund', qty: 1, value: r2(20 + rand() * 30) });
  }

  return {
    quotes, posEvents, plannedEvents: [],
    // Portion checks weighed at the pass (Branch A's pizza cheese is heavy, as its variance suggests).
    portionChecks: sc !== DEFAULT_SCENARIO ? [] : [196, 208, 189, 214, 201, 199, 163, 158, 166].map((g, i) => ({ id: `PC-${i + 1}`, location_id: i < 6 ? 'B1' : 'B2', menu_item_id: 'M-PIZ', item_id: i < 6 ? 'I-MOZ' : 'I-MOZ2', standard_g: 160, measured_g: g, method: 'scale' as const, confidence: 1, at: at(addDays(today, -1 - (i % 5)), '13:30'), by: i < 6 ? 'U-BM1' : 'U-BM2', note: null })),
    today, period_from: from, period_to: to, locations: LOCATIONS, brands: BRANDS, users: USERS, suppliers: SUPPLIERS, items, supplierItems: SUPPLIER_ITEMS, merges: [],
    prices, menu, recipes, movements, transfers, sales, counts, waste, batches, invoices, orders: [], policy: demoPolicy(today),
  };
}

/** The demo company's policy: the defaults plus fictional finance inputs (fixed costs for break-even) and six months of
 *  fictional target vs actual history, the kind of baseline the client shares for the diagnostic. */
function demoPolicy(today: string) {
  const p = structuredClone(DEFAULT_POLICY);
  p.fixed_costs = { B1: 96000, B2: 71000 }; p.other_variable_pct = { B1: 12, B2: 12 };
  const month = (k: number) => { const [y, m] = today.slice(0, 7).split('-').map(Number), t = y * 12 + (m - 1) - k; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
  const actual: Record<string, number[]> = { B1: [36.8, 37.4, 35.9, 36.2, 34.8, 33.9], B2: [30.1, 29.6, 30.4, 29.2, 28.9, 28.6] };
  p.history = [6, 5, 4, 3, 2, 1].flatMap((k, i) => ['B1', 'B2'].map((loc) => ({ month: month(k), location_id: loc, target_pct: 27, actual_pct: actual[loc][i] })));
  return p;
}

const cache = new Map<string, Data>();
/** The base dataset for a day, built once per isolate (it is pure, so every sandbox of that day shares it). */
export function base(today: string): Data {
  if (!cache.has(today)) { if (cache.size > 3) cache.clear(); cache.set(today, seed(today)); }
  // Every list is a new array, and every record a route may change in place (items, suppliers, invoices, transfers,
  // counts, recipes, the policy) is a deep copy: a change in one company's copy must never reach another's.
  // Append-only records (movements, prices, sales, waste, batches) are shared read-only.
  const b = cache.get(today)!;
  return { ...b, locations: structuredClone(b.locations), brands: structuredClone(b.brands || []), users: structuredClone(b.users), suppliers: structuredClone(b.suppliers), items: structuredClone(b.items),
    supplierItems: structuredClone(b.supplierItems), merges: [], prices: [...b.prices], menu: structuredClone(b.menu), recipes: structuredClone(b.recipes),
    movements: [...b.movements], transfers: structuredClone(b.transfers), sales: [...b.sales], counts: structuredClone(b.counts), waste: [...b.waste], batches: [...b.batches],
    invoices: structuredClone(b.invoices), orders: [], policy: structuredClone(b.policy), quotes: [...b.quotes], posEvents: [...b.posEvents], plannedEvents: [], portionChecks: [...b.portionChecks] };
}
