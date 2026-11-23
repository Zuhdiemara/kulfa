// Load and volume test (assessment S-6, B-1). Two parts:
//   --volume   (company mode only) import a 15-branch company and one year of POS sales (15 × 40 dishes × 365 days ≈ 219,000
//              lines) through the signed hook, the way a POS relay would.
//   latency    N virtual users for S seconds: overview, branch brief, cost, inventory, and a POS delivery every few seconds.
// Usage: node eval/load.mjs <base-url> [--volume --secret <HOOK_SECRET_POS>] [--users 20] [--seconds 30]
// The numbers are for this machine and database; run it against the pilot environment for the real figures.
import { createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:8813';
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const VOLUME = process.argv.includes('--volume'), SECRET = arg('secret', 'local-test-secret-123');
const USERS = Number(arg('users', 20)), SECONDS = Number(arg('seconds', 30)), BRANCHES = Number(arg('branches', 15)), DISHES = 40, DAYS = Number(arg('days', 365));
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), day = (k) => new Date(Date.parse(today) - k * 864e5).toISOString().slice(0, 10);

function client() {
  const jar = {};
  return async (path, body, headers = {}) => {
    const t = performance.now();
    const res = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
    for (const c of res.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const text = await res.text();
    return { status: res.status, ms: performance.now() - t, cache: res.headers.get('x-cache'), json: (() => { try { return JSON.parse(text); } catch { return text; } })() };
  };
}
const sign = (raw) => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex')}`; };
const pos = async (call, lines) => { const raw = JSON.stringify({ lines }); return call('/api/hooks/pos/sales', raw, { 'x-kulfa-signature': sign(raw) }); };
const report = { at: new Date().toISOString(), base: BASE, volume: null, latency: null };

const admin = client();
const session = await admin('/api/session');
const tenant = session.json?.platform?.data_source === 'tenant';
if (!tenant) await admin('/api/sandbox/new', { user: 'U-CC' });
await admin('/api/session', { user: 'U-CC' });

if (VOLUME) {
  if (!tenant) throw new Error('--volume needs company mode (DATA_SOURCE=tenant).');
  const B = Array.from({ length: BRANCHES }, (_, i) => `R${String(i + 1).padStart(2, '0')}`);
  const items = Array.from({ length: 30 }, (_, i) => `I${String(i + 1).padStart(2, '0')}`), dishes = Array.from({ length: DISHES }, (_, i) => `M${String(i + 1).padStart(2, '0')}`);
  const CSV = {
    locations: ['location_id,kind,name_en,name_ar', 'WH,warehouse,Main store,المستودع', 'CK,kitchen,Kitchen,المطبخ', ...B.map((b) => `${b},branch,Branch ${b},فرع ${b}`)].join('\n'),
    suppliers: 'supplier_id,name_en,name_ar,terms,lead_days,vat_registered\nS1,Supplier one,المورد,credit,2,true',
    items: ['item_id,name_en,name_ar,category,base_unit,pack_size,moq,shelf_days,default_supplier', ...items.map((i) => `${i},Item ${i},صنف ${i},dry,kg,1,1,30,S1`)].join('\n'),
    supplier_items: ['supplier_id,source_desc,unit,factor,item_id', ...items.map((i) => `S1,ITEM ${i},kg,1,${i}`)].join('\n'),
    menu: ['menu_item_id,name_en,name_ar,price,category', ...dishes.map((m, k) => `${m},Dish ${m},طبق ${m},${20 + (k % 15)},mains`)].join('\n'),
    recipes: ['menu_item_id,version,effective_from,item_id,qty_base,yield_pct', ...dishes.flatMap((m, k) => [0, 1, 2].map((j) => `${m},1,${day(DAYS + 5)},${items[(k + j * 7) % items.length]},${(0.05 + j * 0.03).toFixed(2)},100`))].join('\n'),
    prices: ['supplier_id,item_id,price_base,effective', ...items.map((i, k) => `S1,${i},${10 + k},${day(DAYS + 5)}`)].join('\n'),
    opening_counts: ['count_date,location_id,item_id,qty_base', ...B.flatMap((b) => items.slice(0, 5).map((i) => `${day(28)},${b},${i},50`))].join('\n'),
  };
  const t0 = performance.now();
  for (const [kind, csv] of Object.entries(CSV)) { const r = await admin('/api/import/master', { kind, csv, commit: true }); if (!r.json.committed) throw new Error(`${kind}: ${JSON.stringify(r.json).slice(0, 300)}`); }
  const RUN = Date.now().toString(36), all = [];
  for (let k = DAYS; k >= 1; k--) for (const b of B) for (const m of dishes) { const q = 1 + ((k * 7 + m.charCodeAt(2)) % 9); all.push({ external_id: `L-${RUN}-${k}-${b}-${m}`, sale_date: day(k), location_id: b, menu_item_id: m, qty: q, gross: q * 30, discount: 0, vat: Math.round(q * 30 * 0.15 / 1.15 * 100) / 100, net: Math.round(q * 30 / 1.15 * 100) / 100, flag: 'normal' }); }
  let calls = 0, accepted = 0; const hook = client();
  for (let i = 0; i < all.length; i += 5000) { const r = await pos(hook, all.slice(i, i + 5000)); calls++; if (r.status !== 200) throw new Error(`hook ${r.status}: ${JSON.stringify(r.json).slice(0, 200)}`); accepted += r.json.accepted; }
  report.volume = { branches: BRANCHES, dishes: DISHES, days: DAYS, lines: all.length, accepted, hook_calls: calls, seconds: Math.round((performance.now() - t0) / 100) / 10 };
  console.log(`Volume: ${accepted.toLocaleString('en')} POS lines in ${calls} signed calls, ${report.volume.seconds} s`);
  // First (uncached) and second (cached) read of the heaviest screen.
  const cold = await admin('/api/overview?nocache=1'), warm1 = await admin('/api/overview'), warm2 = await admin('/api/overview');
  report.volume.overview_ms = { uncached: Math.round(cold.ms), first: Math.round(warm1.ms), cached: Math.round(warm2.ms), cache: warm2.cache, status: cold.status };
  console.log(`Overview on one year of data: uncached ${Math.round(cold.ms)} ms, cached ${Math.round(warm2.ms)} ms (${warm2.cache})`);
}

// Latency under concurrent use.
const branches = (await admin('/api/session')).json.locations.filter((l) => l.kind === 'branch').map((l) => l.id);
const ops = [
  ['overview', 0.4, (c) => c('/api/overview')], ['brief', 0.2, (c) => c(`/api/brief?loc=${branches[Math.floor(Math.random() * branches.length)]}`)],
  ['cost', 0.15, (c) => c(`/api/cost?loc=${branches[Math.floor(Math.random() * branches.length)]}`)], ['inventory', 0.15, (c) => c(`/api/inventory?loc=${branches[0]}`)],
  ['pos_hook', tenant ? Number(arg('writes', 0.1)) : 0, (c) => pos(c, Array.from({ length: 50 }, (_, i) => ({ external_id: `LT-${Date.now()}-${Math.random().toString(36).slice(2)}-${i}`, sale_date: today, location_id: branches[i % branches.length], menu_item_id: tenant ? `M${String((i % DISHES) + 1).padStart(2, '0')}` : 'M-BURG', qty: 1, gross: 30, discount: 0, vat: 3.91, net: 26.09, flag: 'normal' })))],
].filter((o) => o[1] > 0);
const total = ops.reduce((a, o) => a + o[1], 0), pick = () => { let r = Math.random() * total; for (const o of ops) { r -= o[1]; if (r <= 0) return o; } return ops[0]; };
const samples = Object.fromEntries(ops.map((o) => [o[0], []])), errors = {}, hits = { hit: 0, miss: 0 };
const end = Date.now() + SECONDS * 1000;
const sharedJar = admin; // every virtual user is the cost controller of the same company (the worst case for one tenant)
await Promise.all(Array.from({ length: USERS }, async () => {
  const c = tenant || true ? sharedJar : client();
  while (Date.now() < end) { const [name, , fn] = pick(); const r = await fn(c).catch((e) => ({ status: 0, ms: 0, err: String(e) })); samples[name].push(r.ms); if (r.status !== 200) errors[name] = (errors[name] || 0) + 1; if (r.cache) hits[r.cache] = (hits[r.cache] || 0) + 1; }
}));
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]) : null; };
report.latency = { users: USERS, seconds: SECONDS, requests: Object.values(samples).reduce((a, s) => a + s.length, 0), rps: Math.round(Object.values(samples).reduce((a, s) => a + s.length, 0) / SECONDS * 10) / 10, cache: hits, errors,
  routes: Object.fromEntries(Object.entries(samples).map(([k, s]) => [k, { n: s.length, p50: pct(s, 50), p95: pct(s, 95), p99: pct(s, 99) }])) };
console.log(`Latency: ${USERS} users × ${SECONDS} s → ${report.latency.requests} requests (${report.latency.rps}/s), cache hits ${hits.hit || 0}, misses ${hits.miss || 0}, errors ${JSON.stringify(errors)}`);
for (const [k, v] of Object.entries(report.latency.routes)) console.log(`  ${k.padEnd(10)} n=${String(v.n).padStart(5)}  p50 ${v.p50} ms  p95 ${v.p95} ms  p99 ${v.p99} ms`);
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL(`./results/load-${report.at.slice(0, 19).replace(/:/g, '')}.json`, import.meta.url), JSON.stringify(report, null, 2));
process.exit(Object.keys(errors).length ? 1 : 0);
