// Pilot-mode check (DATA_SOURCE=tenant): import a small company's master data, receive POS sales through the signed hook,
// and run the cost engine, inventory and autopilot on that data. No fictional data is involved.
// Usage: node eval/pilot.mjs http://127.0.0.1:8813 <HOOK_SECRET_POS>
import { createHmac } from 'node:crypto';
const BASE = process.argv[2] || 'http://127.0.0.1:8813', SECRET = process.argv[3] || 'local-test-secret-123';
let jar = {}, n = 0, failed = 0;
const RUN = Date.now().toString(36);
const cookies = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
async function call(path, body, expect = 200, extra = {}) {
  const res = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { cookie: cookies(), ...(body ? { 'content-type': 'application/json' } : {}), ...extra }, body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
  for (const c of res.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const [k, v] = kv.split('='); jar[k] = v; }
  const text = await res.text(); let j; try { j = JSON.parse(text); } catch { j = text; }
  if (res.status !== expect) throw new Error(`${path} → ${res.status} (expected ${expect}): ${text.slice(0, 300)}`);
  return j;
}
const step = async (name, fn) => { n++; try { await fn(); console.log(`✔ ${name}`); } catch (e) { failed++; console.log(`✖ ${name}\n   ${e.message}`); } };
const ok = (c, m) => { if (!c) throw new Error(m); };
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), day = (k) => new Date(Date.parse(today) - k * 864e5).toISOString().slice(0, 10);
const CSV = {
  locations: 'location_id,kind,name_en,name_ar\nWH,warehouse,Main store,المستودع\nR1,branch,Riyadh 1,الرياض 1\nR2,branch,Jeddah 1,جدة 1',
  suppliers: 'supplier_id,name_en,name_ar,terms,lead_days,vat_registered\nS1,Dairy Co,شركة الألبان,credit,2,true\nS2,Bakery Co,المخبز,cash,1,true',
  items: 'item_id,name_en,name_ar,category,base_unit,pack_size,moq,shelf_days,default_supplier\nI1,Cheese,جبن,dairy,kg,2,2,30,S1\nI2,Bun,خبز برجر,bakery,pcs,12,12,3,S2\nI3,Beef,لحم,meat,kg,1,5,4,S1',
  supplier_items: 'supplier_id,source_desc,unit,factor,item_id\nS1,CHEESE 2KG,ctn,2,I1\nS2,BUNS X12,pack,12,I2',
  menu: 'menu_item_id,name_en,name_ar,price,category\nM1,Cheese burger,برجر بالجبن,30,mains\nM2,Double burger,برجر مزدوج,42,mains',
  recipes: `menu_item_id,version,effective_from,item_id,qty_base,yield_pct\nM1,1,${day(60)},I1,0.04,100\nM1,1,${day(60)},I2,1,100\nM1,1,${day(60)},I3,0.12,100\nM2,1,${day(60)},I1,0.06,100\nM2,1,${day(60)},I2,1,100\nM2,1,${day(60)},I3,0.24,100`,
  prices: `supplier_id,item_id,price_base,effective\nS1,I1,30,${day(60)}\nS2,I2,1.1,${day(60)}\nS1,I3,40,${day(60)}`,
  opening_counts: `count_date,location_id,item_id,qty_base\n${day(28)},R1,I1,15\n${day(28)},R1,I2,400\n${day(28)},R1,I3,40\n${day(28)},R2,I1,10`,
};
await step('T-1. Pilot mode: no demo copies, no fictional data', async () => {
  await call('/api/sandbox/new', { user: 'U-CC' }, 403);
  const s = await call('/api/session'); ok(s.platform.data_source === 'tenant', 'tenant'); ok(s.all_locations.length === 0 || !s.all_locations.some((l) => l.id === 'B1'), 'no demo branches');
});
await step('T-2. Master data imports in dependency order; a broken file is refused whole', async () => {
  await call('/api/session', { user: 'U-CC' });
  const bad = await call('/api/import/master', { kind: 'items', csv: 'item_id,name_en,category,base_unit,default_supplier\nI1,Cheese,dairy,kg,S1\nI2,Bun,bakery,box,S9', commit: true });
  ok(!bad.committed && bad.errors.some((e) => e.row === 3 && /base_unit/.test(e.error)), `refused whole: ${JSON.stringify(bad.errors)}`);
  for (const [k, csv] of Object.entries(CSV)) { const r = await call('/api/import/master', { kind: k, csv, commit: true }); ok(r.committed && !r.errors.length, `${k}: ${JSON.stringify(r.errors)}`); }
  const p = await call('/api/platform'); ok(p.imports.gaps.length === 0, JSON.stringify(p.imports.gaps));
});
await step('T-3. POS sales arrive through the signed hook, repeats are ignored', async () => {
  const lines = [];
  for (let k = 1; k <= 20; k++) for (const [loc, m, q] of [['R1', 'M1', 30], ['R1', 'M2', 10], ['R2', 'M1', 12]]) lines.push({ external_id: `${RUN}-${loc}-${k}-${m}`, sale_date: day(k), location_id: loc, menu_item_id: m, qty: q, gross: q * 30, net: q * 26.09 });
  const raw = JSON.stringify({ lines }), t = Math.floor(Date.now() / 1000), sig = `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex')}`;
  const r = await call('/api/hooks/pos/sales', raw, 200, { 'x-kulfa-signature': sig, 'content-type': 'application/json' });
  ok(r.accepted === 60 && r.duplicates === 0, JSON.stringify(r));
  const again = await call('/api/hooks/pos/sales', raw, 200, { 'x-kulfa-signature': sig, 'content-type': 'application/json' });
  ok(again.accepted === 0 && again.duplicates === 60, 'replayed delivery changes nothing');
  await call('/api/hooks/pos/sales', raw, 401, { 'x-kulfa-signature': sig.replace(/.$/, '0'), 'content-type': 'application/json' });
});
await step('T-4. The cost engine, inventory and autopilot run on the company data', async () => {
  const v = await call('/api/cost?loc=R1'); ok(v.run.totals.theo_value > 0 && v.run.lines.some((l) => l.item_id === 'I3'), `theo ${v.run.totals.theo_value}`);
  const inv = await call('/api/inventory?loc=R1'); ok(inv.rows.find((r) => r.item_id === 'I1')?.on_hand === 15, 'opening count is on hand');
  const st = await call('/api/autopilot/status'); for (const stage of st.stages) await call('/api/autopilot/run', { stage });
  const tasks = await call('/api/tasks'); ok(Array.isArray(tasks.tasks), 'tasks');
  const o = await call('/api/overview'); ok(o.branches.length === 2, 'two branches');
});
console.log(`\n${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);
