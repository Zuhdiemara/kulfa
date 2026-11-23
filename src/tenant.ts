// Pilot data: the client's own master data, loaded from the CSV templates, instead of the fictional dataset.
// DATA_SOURCE=tenant switches the app to it. Imports are validated row by row first (dry run), then committed as one
// versioned snapshot per kind; nothing is half-imported. Transactions (sales, invoices, transfers, counts, waste,
// production) then build up through the normal screens and the integration hooks, exactly as in the demo.
import { addDays, at } from './dates.ts';
import { DEFAULT_POLICY } from './seed.ts';
import type { Count, Data, Item, Location, MenuItem, Movement, PricePoint, Recipe, Supplier, SupplierItem } from './types.ts';

export const IMPORT_KINDS = ['brands', 'locations', 'suppliers', 'items', 'supplier_items', 'menu', 'recipes', 'prices', 'opening_counts'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export type Master = Partial<Record<ImportKind, any[]>>;

export const TEMPLATES: Record<string, string> = {
  'brands.csv': 'brand_id,name_en,name_ar\nBR-1,Example brand,علامة مثال',
  'locations.csv': 'location_id,kind,name_en,name_ar,brand_id\nWH,warehouse,Central warehouse,المستودع المركزي\nCK,kitchen,Central kitchen,المطبخ المركزي\nB1,branch,Branch 1,الفرع 1',
  'suppliers.csv': 'supplier_id,name_en,name_ar,terms,lead_days,vat_registered\nS-DRY,Example dry goods,مواد غذائية مثال,credit,3,true',
  'items.csv': 'item_id,name_en,name_ar,category,base_unit,pack_size,moq,shelf_days,default_supplier\nI-NEW,Example item,صنف مثال,dry,kg,10,10,180,S-DRY',
  'supplier_items.csv': 'supplier_id,source_desc,unit,factor,item_id\nS-DRY,EXAMPLE 10KG BAG,bag,10,I-NEW',
  'menu.csv': 'menu_item_id,name_en,name_ar,price,category\nM-NEW,Example dish,طبق مثال,32,mains',
  'recipes.csv': 'menu_item_id,version,effective_from,item_id,qty_base,yield_pct\nM-NEW,1,2026-11-01,I-NEW,0.15,100',
  'prices.csv': 'supplier_id,item_id,price_base,effective\nS-DRY,I-NEW,3.2,2026-11-01',
  'opening_counts.csv': 'count_date,location_id,item_id,qty_base\n2026-11-01,B1,I-NEW,12.5',
  'pos_sales.csv': 'sale_date,location_id,menu_item_id,qty,gross,discount,vat,net,flag\n2026-11-21,B1,M-NEW,12,384,0,50.09,333.91,normal',
};

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF. Returns header + rows as objects. */
export function parseCsv(text: string): { header: string[]; rows: Record<string, string>[] } {
  const out: string[][] = []; let row: string[] = [], cell = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  const rows = out.filter((r) => r.some((x) => x.trim() !== ''));
  const header = (rows.shift() || []).map((h) => h.trim().toLowerCase());
  return { header, rows: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()]))) };
}

const REQUIRED: Record<ImportKind, string[]> = {
  brands: ['brand_id', 'name_en'],
  locations: ['location_id', 'kind', 'name_en'], suppliers: ['supplier_id', 'name_en'], items: ['item_id', 'name_en', 'category', 'base_unit'],
  supplier_items: ['supplier_id', 'source_desc', 'unit', 'factor', 'item_id'], menu: ['menu_item_id', 'name_en', 'price'],
  recipes: ['menu_item_id', 'version', 'effective_from', 'item_id', 'qty_base'], prices: ['supplier_id', 'item_id', 'price_base', 'effective'],
  opening_counts: ['count_date', 'location_id', 'item_id', 'qty_base'],
};
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const pos = (s: string) => s !== '' && isFinite(Number(s)) && Number(s) >= 0;
const ids = (m: Master, k: ImportKind, f: string) => new Set((m[k] || []).map((r: any) => r[f]));

/** Validates one CSV against the master data already imported (references must exist). Nothing is stored here. */
export function validateImport(kind: ImportKind, csv: string, m: Master) {
  if (csv.length > 3_000_000) return { kind, rows: [] as any[], errors: [{ row: 0, error: 'File is larger than 3 MB: split it' }] };
  const { header, rows } = parseCsv(csv), errors: { row: number; error: string }[] = [];
  const missing = REQUIRED[kind].filter((c) => !header.includes(c));
  if (missing.length) return { kind, rows: [], errors: [{ row: 1, error: `Missing column(s): ${missing.join(', ')}` }] };
  if (!rows.length) return { kind, rows: [], errors: [{ row: 0, error: 'No data rows' }] };
  if (rows.length > 20000) return { kind, rows: [], errors: [{ row: 0, error: 'At most 20,000 rows per file' }] };
  const loc = ids(m, 'locations', 'location_id'), sup = ids(m, 'suppliers', 'supplier_id'), item = ids(m, 'items', 'item_id'), menu = ids(m, 'menu', 'menu_item_id');
  const seen = new Set<string>(), good: any[] = [];
  rows.forEach((r, i) => {
    const n = i + 2, e = (msg: string) => errors.push({ row: n, error: msg });
    for (const c of REQUIRED[kind]) if (r[c] === '') return e(`${c} is empty`);
    const key = kind === 'brands' ? r.brand_id : kind === 'locations' ? r.location_id : kind === 'suppliers' ? r.supplier_id : kind === 'items' ? r.item_id : kind === 'menu' ? r.menu_item_id
      : kind === 'supplier_items' ? `${r.supplier_id}|${r.source_desc}` : kind === 'recipes' ? `${r.menu_item_id}|${r.version}|${r.item_id}` : kind === 'prices' ? `${r.supplier_id}|${r.item_id}|${r.effective}` : `${r.count_date}|${r.location_id}|${r.item_id}`;
    if (seen.has(key)) return e(`Duplicate row (${key})`); seen.add(key);
    switch (kind) {
      case 'brands': if (!/^[A-Z0-9-]{1,16}$/.test(r.brand_id)) return e('brand_id: 1–16 capitals, digits or dashes'); break;
      case 'locations': if (!['warehouse', 'kitchen', 'branch'].includes(r.kind)) return e('kind must be warehouse, kitchen or branch'); if (r.brand_id && (m.brands || []).length && !ids(m, 'brands', 'brand_id').has(r.brand_id)) return e(`Unknown brand ${r.brand_id}: import brands.csv first`); if (!/^[A-Z0-9-]{1,12}$/.test(r.location_id)) return e('location_id: 1–12 capitals, digits or dashes'); break;
      case 'suppliers': if (r.terms && !['credit', 'cash'].includes(r.terms)) return e('terms must be credit or cash'); if (r.lead_days && !pos(r.lead_days)) return e('lead_days must be a number'); break;
      case 'items': if (!['kg', 'L', 'pcs'].includes(r.base_unit)) return e('base_unit must be kg, L or pcs'); if (r.default_supplier && !sup.has(r.default_supplier)) return e(`Unknown supplier ${r.default_supplier} (import suppliers first)`);
        for (const c of ['pack_size', 'moq', 'shelf_days']) if (r[c] && !pos(r[c])) return e(`${c} must be a number`); break;
      case 'supplier_items': if (!sup.has(r.supplier_id)) return e(`Unknown supplier ${r.supplier_id}`); if (!item.has(r.item_id)) return e(`Unknown item ${r.item_id}`); if (!pos(r.factor) || Number(r.factor) === 0) return e('factor must be a positive number'); break;
      case 'menu': if (!pos(r.price)) return e('price must be a number'); break;
      case 'recipes': if (!menu.has(r.menu_item_id)) return e(`Unknown menu item ${r.menu_item_id}`); if (!item.has(r.item_id)) return e(`Unknown item ${r.item_id}`); if (!isDate(r.effective_from)) return e('effective_from must be YYYY-MM-DD');
        if (!pos(r.qty_base) || !pos(r.version)) return e('qty_base and version must be numbers'); if (r.yield_pct && (!pos(r.yield_pct) || Number(r.yield_pct) > 100)) return e('yield_pct must be 1–100'); break;
      case 'prices': if (!sup.has(r.supplier_id)) return e(`Unknown supplier ${r.supplier_id}`); if (!item.has(r.item_id)) return e(`Unknown item ${r.item_id}`); if (!pos(r.price_base)) return e('price_base must be a number'); if (!isDate(r.effective)) return e('effective must be YYYY-MM-DD'); break;
      case 'opening_counts': if (!loc.has(r.location_id)) return e(`Unknown location ${r.location_id}`); if (!item.has(r.item_id)) return e(`Unknown item ${r.item_id}`); if (!pos(r.qty_base)) return e('qty_base must be a number ≥ 0'); if (!isDate(r.count_date)) return e('count_date must be YYYY-MM-DD'); break;
    }
    good.push(r);
  });
  return { kind, rows: errors.length ? [] : good, errors };
}

/** Builds the app's dataset from imported master data for a given day. Transactions come from the overlay as in the demo. */
export function tenantBase(m: Master, today: string): Data {
  const locations: Location[] = (m.locations || []).map((r) => ({ id: r.location_id, kind: r.kind, name_en: r.name_en, name_ar: r.name_ar || r.name_en, brand_id: r.brand_id || null }));
  const brands = (m.brands || []).map((r) => ({ id: r.brand_id, name_en: r.name_en, name_ar: r.name_ar || r.name_en }));
  const suppliers: Supplier[] = (m.suppliers || []).map((r) => ({ id: r.supplier_id, name_en: r.name_en, name_ar: r.name_ar || r.name_en, terms: r.terms === 'cash' ? 'cash' : 'credit', lead_days: Number(r.lead_days || 1), vat_registered: r.vat_registered !== 'false', active: true }));
  const items: Item[] = (m.items || []).map((r) => ({ id: r.item_id, name_en: r.name_en, name_ar: r.name_ar || r.name_en, category: r.category, base_unit: r.base_unit, kind: 'raw', status: 'active', merged_into: null,
    pack_size: Number(r.pack_size || 1), moq: Number(r.moq || 0), shelf_days: r.shelf_days ? Number(r.shelf_days) : null, default_supplier: r.default_supplier || null, food: r.category !== 'packaging' }));
  const supplierItems: SupplierItem[] = (m.supplier_items || []).map((r, i) => ({ id: `SI-T${i + 1}`, supplier_id: r.supplier_id, item_id: r.item_id, source_desc: r.source_desc, unit: r.unit, factor: Number(r.factor), mapped_by: 'import' }));
  const menu: MenuItem[] = (m.menu || []).map((r) => ({ id: r.menu_item_id, name_en: r.name_en, name_ar: r.name_ar || r.name_en, price: Number(r.price), category: r.category || 'other' }));
  const recipes: Recipe[] = [];
  for (const r of m.recipes || []) {
    let rec = recipes.find((x) => x.menu_item_id === r.menu_item_id);
    if (!rec) recipes.push(rec = { id: `R-${r.menu_item_id}`, kind: 'menu', menu_item_id: r.menu_item_id, output_item_id: null, name_en: menu.find((x) => x.id === r.menu_item_id)?.name_en || r.menu_item_id, versions: [] });
    let v = rec.versions.find((x) => x.version === Number(r.version));
    if (!v) rec.versions.push(v = { id: `${rec.id}-v${r.version}`, recipe_id: rec.id, version: Number(r.version), effective_from: r.effective_from, effective_to: null, yield_pct: Number(r.yield_pct || 100), output_qty: 1, approved_by: 'import', lines: [] });
    v.lines.push({ item_id: r.item_id, qty_base: Number(r.qty_base) });
  }
  for (const rec of recipes) { rec.versions.sort((a, b) => a.version - b.version); rec.versions.forEach((v, i) => { v.effective_to = rec.versions[i + 1]?.effective_from ?? null; }); }
  const prices: PricePoint[] = (m.prices || []).map((r, i) => ({ id: `P-T${i + 1}`, item_id: r.item_id, supplier_id: r.supplier_id, price_base: Number(r.price_base), qty_base: 1, effective: r.effective, invoice_id: null }));
  const priceOf = (item: string) => prices.filter((p) => p.item_id === item).sort((a, b) => b.effective.localeCompare(a.effective))[0]?.price_base ?? null;
  // Opening counts become approved opening counts and the ledger's starting positions.
  const counts: Count[] = [], movements: Movement[] = [];
  const byLocDate = new Map<string, any[]>();
  for (const r of m.opening_counts || []) { const k = `${r.location_id}|${r.count_date}`; byLocDate.set(k, [...(byLocDate.get(k) || []), r]); }
  for (const [k, rows] of byLocDate) {
    const [location_id, count_date] = k.split('|'), id = `CNT-OPEN-${location_id}-${count_date}`;
    counts.push({ id, location_id, count_date, kind: 'opening', status: 'approved', counted_by: 'import', approved_by: 'import', lines: Object.fromEntries(rows.map((r) => [r.item_id, Number(r.qty_base)])) });
    for (const r of rows) movements.push({ id: `MV-OPEN-${location_id}-${r.item_id}-${count_date}`, type: 'count_adjustment', item_id: r.item_id, qty_base: Number(r.qty_base), from_loc: location_id, to_loc: null, unit_cost: priceOf(r.item_id),
      event_at: at(count_date, '00:00'), recorded_at: at(count_date, '00:00'), ref_type: 'opening_count', ref_id: id, actor: 'import', approved_by: 'import', idem_key: `open:${id}:${r.item_id}` });
  }
  const branches = locations.filter((l) => l.kind === 'branch').map((l) => l.id);
  const policy = structuredClone(DEFAULT_POLICY);
  policy.targets = Object.fromEntries(branches.map((b) => [b, 30])); policy.fixed_costs = Object.fromEntries(branches.map((b) => [b, null])); policy.other_variable_pct = Object.fromEntries(branches.map((b) => [b, null]));
  return { today, period_from: addDays(today, -28), period_to: addDays(today, -1), locations, brands, users: [], suppliers, items, supplierItems, merges: [], prices, menu, recipes, movements, transfers: [], sales: [],
    counts, waste: [], batches: [], invoices: [], orders: [], policy, quotes: [], posEvents: [], plannedEvents: [], portionChecks: [] };
}

/** What is still missing before the pilot data is usable (shown on the Platform screen). */
export function masterGaps(m: Master): string[] {
  const g: string[] = [];
  // Brands are optional (a single-brand company has none).
  for (const k of IMPORT_KINDS) if (k !== 'brands' && !(m[k] || []).length) g.push(`${k}.csv not imported`);
  const locs = m.locations || [];
  if (locs.length && !locs.some((l: any) => l.kind === 'branch')) g.push('No branch in locations.csv');
  const menu = new Set((m.menu || []).map((r: any) => r.menu_item_id)), withRecipe = new Set((m.recipes || []).map((r: any) => r.menu_item_id));
  const uncovered = [...menu].filter((x) => !withRecipe.has(x));
  if (menu.size && uncovered.length) g.push(`${uncovered.length} menu item(s) without a recipe`);
  return g;
}
