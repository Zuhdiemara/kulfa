// Production hooks: switchable AI providers, company sign-in, signed integration hooks, ZATCA e-invoices, the accounting
// journal, error reporting and pilot data import. Every external service is replaced by a fetch stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capabilityReport, chain, complete, embed, transcribe, vision, voiceAvailable } from '../src/llm.ts';
import { b64u, sign, unsign, userFromClaims, verifyJwt, authProblems } from '../src/sso.ts';
import { emit, journal, parseUbl, reportError, signBody, validatePos, verifyBody } from '../src/integrations.ts';
import { parseCsv, tenantBase, validateImport, masterGaps } from '../src/tenant.ts';
import { withOverrides } from '../src/platform.ts';
import { costRun } from '../src/cost.ts';
import { runStage, STAGES } from '../src/ai/autopilot.ts';
import { opportunities } from '../src/ai/profit.ts';
import { buildInvoice, validate } from '../src/invoice.ts';
import { uploadMime } from '../src/worker.ts';
import { data } from './helpers.ts';

type Call = { url: string; init: any; body: any };
/** A fetch stand-in that records calls and answers by URL. */
function fakeFetch(answer: (url: string, body: any) => { status?: number; json?: any }) {
  const calls: Call[] = [];
  const f = (async (url: any, init: any = {}) => {
    const u = String(url instanceof Request ? url.url : url), raw = init.body ?? (url instanceof Request ? await url.text() : undefined);
    const body = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return raw; } })() : raw;
    calls.push({ url: u, init, body });
    const a = answer(u, body);
    return new Response(JSON.stringify(a.json ?? {}), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { f, calls };
}

// --- AI providers ------------------------------------------------------------------------------------------------------------
test('Provider chains: defaults, explicit order, unknown names dropped, none = rules only', () => {
  assert.deepEqual(chain({}, 'llm'), ['groq', 'workers-ai']);
  assert.deepEqual(chain({ LLM_CHAIN: 'anthropic, openai, made-up' }, 'llm'), ['anthropic', 'openai']);
  assert.deepEqual(chain({ LLM_CHAIN: 'none' }, 'llm'), []);
  assert.deepEqual(chain({ LLM_CHAIN: 'none' }, 'embed'), [], 'embeddings follow rules-only unless set');
  assert.deepEqual(chain({ EMBED_CHAIN: 'anthropic,openai' } as any, 'embed'), ['openai'], 'a provider that cannot embed is dropped');
});

test('Capability report says what is configured, the model and where data is processed, never the keys', () => {
  const r = capabilityReport({ LLM_CHAIN: 'compat,anthropic', COMPAT_BASE_URL: 'https://llm.example.sa/v1', COMPAT_MODEL: 'allam-13b', COMPAT_IN_KINGDOM: 'true', ANTHROPIC_API_KEY: 'sk-secret' }, 'llm');
  assert.equal(r.active, 'compat');
  const compat = r.providers.find((p) => p.id === 'compat')!;
  assert.equal(compat.residency, 'Saudi Arabia'); assert.equal(compat.model, 'allam-13b'); assert.equal(compat.position, 1);
  assert.equal(r.providers.find((p) => p.id === 'anthropic')!.model, 'claude-opus-5-5');
  assert.ok(!JSON.stringify(r).includes('sk-secret'));
});

test('OpenAI-compatible adapters: the chain falls through a failing provider to the next one', async () => {
  const { f, calls } = fakeFetch((url) => url.includes('openai.com') ? { status: 500 } : { json: { choices: [{ message: { content: '{"ok":true}' } }] } });
  const out = await complete({ LLM_CHAIN: 'openai,compat', OPENAI_API_KEY: 'k1', COMPAT_BASE_URL: 'https://llm.example.sa/v1/', COMPAT_MODEL: 'local', FETCH: f })([{ role: 'user', content: 'hi' }], true);
  assert.equal(out?.provider, 'compat'); assert.equal(out?.model, 'local');
  assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(calls[1].url, 'https://llm.example.sa/v1/chat/completions');
  assert.deepEqual(calls[1].body.response_format, { type: 'json_object' });
});

test('Azure OpenAI uses the deployment URL, api-version and api-key header', async () => {
  const { f, calls } = fakeFetch(() => ({ json: { choices: [{ message: { content: 'hello' } }] } }));
  const out = await complete({ LLM_CHAIN: 'azure-openai', AZURE_OPENAI_ENDPOINT: 'https://x.openai.azure.com/', AZURE_OPENAI_API_KEY: 'az', AZURE_OPENAI_DEPLOYMENT: 'gpt-mini', FETCH: f })([{ role: 'user', content: 'hi' }]);
  assert.equal(out?.text, 'hello');
  assert.match(calls[0].url, /^https:\/\/x\.openai\.azure\.com\/openai\/deployments\/gpt-mini\/chat\/completions\?api-version=/);
  assert.equal(calls[0].init.headers['api-key'], 'az');
});

test('Claude adapter (official SDK): system prompt, image block, effort, fallbacks; a refusal moves to the next provider', async () => {
  let n = 0;
  const { f, calls } = fakeFetch((url) => {
    if (url.includes('api.anthropic.com')) { n++; return { json: n === 1 ? { id: 'm1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: '{"supplier_name":"A"}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }
      : { id: 'm2', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: null }, usage: { input_tokens: 1, output_tokens: 0 } } }; }
    return { json: { choices: [{ message: { content: 'from groq' } }] } };
  });
  const env = { VISION_CHAIN: 'anthropic', LLM_CHAIN: 'anthropic,groq', ANTHROPIC_API_KEY: 'ak', GROQ_API_KEY: 'gk', FETCH: f } as any;
  const v = await vision(env, 'Read this invoice', 'image/png', 'AAAA');
  assert.equal(v?.provider, 'anthropic'); assert.equal(v?.text, '{"supplier_name":"A"}');
  const req = calls[0].body;
  assert.equal(req.model, 'claude-opus-5-5'); assert.equal(req.output_config.effort, 'low'); assert.equal(req.fallbacks, 'default');
  assert.equal(req.messages[0].content[0].type, 'image'); assert.equal(req.messages[0].content[0].source.media_type, 'image/png');
  assert.match(String(calls[0].init.headers?.['anthropic-beta'] ?? new Headers(calls[0].init.headers).get('anthropic-beta')), /server-side-fallback-2026-07-01/);
  const t = await complete(env)([{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'hi' }]);
  assert.equal(calls[1].body.system, 'Be brief.');
  assert.equal(t?.provider, 'groq', 'refusal → next provider');
});

test('Speech and embeddings switch providers too', async () => {
  const { f, calls } = fakeFetch((url) => url.endsWith('/audio/transcriptions') ? { json: { text: 'استلمت خمسة كيلو' } } : { json: { data: [{ embedding: [1, 0] }, { embedding: [0.9, 0.1] }] } });
  const env = { SPEECH_CHAIN: 'openai', EMBED_CHAIN: 'gemini', OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g', FETCH: f } as any;
  assert.ok(voiceAvailable(env));
  const s = await transcribe(env, new Blob([new Uint8Array([1, 2, 3])]));
  assert.equal(s?.text, 'استلمت خمسة كيلو'); assert.equal(s?.provider, 'openai');
  const e = await embed(env, ['a', 'b']);
  assert.deepEqual(e, [[1, 0], [0.9, 0.1]]);
  assert.equal(calls[1].url, 'https://generativelanguage.googleapis.com/v1beta/openai/embeddings');
});

test('Per-tenant provider override layers over the deployment config without copying secrets', () => {
  const base = { LLM_CHAIN: 'groq', GROQ_API_KEY: 'g' };
  const o: any = withOverrides(base, { llm: 'workers-ai,groq', speech: 'none' });
  assert.equal(o.LLM_CHAIN, 'workers-ai,groq'); assert.equal(o.GROQ_API_KEY, 'g'); assert.equal(o.SPEECH_CHAIN, 'none');
  assert.equal(base.LLM_CHAIN, 'groq', 'the deployment config is untouched');
});

// --- Sign-in ------------------------------------------------------------------------------------------------------------------
test('Session cookies: signed, tamper-proof, expire', async () => {
  const secret = 'x'.repeat(40);
  const tok = await sign(secret, { u: { id: 'SSO-1' }, exp: Math.floor(Date.now() / 1000) + 60 });
  assert.equal((await unsign(secret, tok))?.u.id, 'SSO-1');
  assert.equal(await unsign('y'.repeat(40), tok), null, 'other secret');
  assert.equal(await unsign(secret, tok.replace(/^./, (c) => (c === 'e' ? 'f' : 'e'))), null, 'tampered body');
  assert.equal(await unsign(secret, await sign(secret, { exp: 1 })), null, 'expired');
});

test('OIDC id_token: verified against the provider keys (issuer, audience, expiry, nonce)', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1', alg: 'RS256' };
  const mk = async (claims: object) => {
    const h = b64u(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', kid: 'k1' }))), p = b64u(new TextEncoder().encode(JSON.stringify(claims)));
    return `${h}.${p}.${b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`)))}`;
  };
  const { f } = fakeFetch(() => ({ json: { keys: [jwk] } }));
  const now = Math.floor(Date.now() / 1000), ok = { iss: 'https://login.example.com/t/v2.0', aud: 'kulfa', exp: now + 300, nonce: 'n1', sub: 'abc', email: 'cc@client.sa', groups: ['KULFA-COST'] };
  const opts = { iss: ok.iss, aud: 'kulfa', nonce: 'n1', f };
  assert.equal((await verifyJwt(await mk(ok), 'https://login.example.com/keys', opts)).sub, 'abc');
  await assert.rejects(verifyJwt(await mk({ ...ok, aud: 'other' }), 'https://login.example.com/keys', opts), /audience/);
  await assert.rejects(verifyJwt(await mk({ ...ok, exp: now - 600 }), 'https://login.example.com/keys', opts), /Expired/);
  await assert.rejects(verifyJwt(await mk({ ...ok, nonce: 'other' }), 'https://login.example.com/keys', opts), /nonce/);
  const forged = (await mk(ok)).replace(/\.[^.]+$/, '.' + b64u(new Uint8Array(256)));
  await assert.rejects(verifyJwt(forged, 'https://login.example.com/keys', opts), /signature/);
});

test('Roles come from identity-provider groups; no mapping = no access', () => {
  const env = { ROLE_MAP: JSON.stringify({ 'KULFA-COST': { role: 'cost_controller' }, 'KULFA-B1': { role: 'branch_manager', locations: ['B1'] } }) };
  const cc = userFromClaims(env, { sub: 'a1', email: 'x@client.sa', groups: ['Everyone', 'KULFA-COST'] })!;
  assert.equal(cc.role, 'cost_controller'); assert.deepEqual(cc.locations, ['*']); assert.match(cc.id, /^SSO-/);
  assert.deepEqual(userFromClaims(env, { sub: 'b', groups: ['KULFA-B1'] })!.locations, ['B1']);
  assert.equal(userFromClaims(env, { sub: 'c', groups: ['Sales'] }), null);
  assert.ok(authProblems({ AUTH_MODE: 'oidc', ROLE_MAP: '{"G":{"role":"pirate"}}' }).some((p) => /ROLE_MAP|SESSION_SECRET|OIDC_ISSUER/.test(p)));
  assert.deepEqual(authProblems({}), [], 'demo mode needs nothing');
});

// --- Hooks --------------------------------------------------------------------------------------------------------------------
test('Hook signatures: valid passes; wrong secret, tampered body, old timestamp and missing header fail', async () => {
  const raw = JSON.stringify({ lines: [] }), sig = await signBody('s3cret', raw);
  assert.equal(await verifyBody('s3cret', raw, sig), null);
  assert.match(String(await verifyBody('other', raw, sig)), /Bad signature/);
  assert.match(String(await verifyBody('s3cret', raw + ' ', sig)), /Bad signature/);
  assert.match(String(await verifyBody('s3cret', raw, await signBody('s3cret', raw, Math.floor(Date.now() / 1000) - 3600))), /too old/);
  assert.match(String(await verifyBody('s3cret', raw, null)), /Missing/);
  assert.match(String(await verifyBody(undefined, raw, sig)), /not configured/);
});

test('POS lines are validated against real branches and menu items, row by row', () => {
  const known = { locations: new Set(['B1']), menu: new Set(['M-BURG']) };
  const good = { external_id: 'o1', sale_date: '2026-11-21', location_id: 'B1', menu_item_id: 'M-BURG', qty: 2, gross: 64, net: 55.65 };
  assert.equal(validatePos([good], known).ok.length, 1);
  const bad = validatePos([good, { ...good, external_id: '' }, { ...good, location_id: 'WH' }, { ...good, menu_item_id: 'M-X' }, { ...good, qty: '2' }], known);
  assert.equal(bad.errors.length, 4); assert.deepEqual(bad.errors.map((e) => e.row), [2, 3, 4, 5]);
});

const UBL = `<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="x" xmlns:cbc="y">
<cbc:ID>INV-778</cbc:ID><cbc:IssueDate>2026-11-20</cbc:IssueDate>
<cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Wadi Dairy</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">57.60</cbc:TaxAmount></cac:TaxTotal>
<cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="SAR">384.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="SAR">441.60</cbc:TaxInclusiveAmount></cac:LegalMonetaryTotal>
<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="KGM">10</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="SAR">384.00</cbc:LineExtensionAmount><cac:Item><cbc:Name>CHEDDAR SLICES 1KG</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="SAR">38.40</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;
test('ZATCA UBL 2.1 e-invoices are read without AI and go through the same checks as any invoice', () => {
  const ex = parseUbl(UBL)!;
  assert.equal(ex.adapter, 'zatca'); assert.equal(ex.invoice_no.value, 'INV-778'); assert.equal(ex.supplier_name.value, 'Wadi Dairy');
  assert.equal(ex.total.value, 441.6); assert.equal(ex.vat.value, 57.6); assert.equal(ex.lines[0].qty.value, 10); assert.equal(ex.lines[0].unit_price.value, 38.4);
  const d = data(), inv = buildInvoice(d, ex, { id: 'INV-T1', location: 'WH', by: 'SYS-INVOICES', at: `${d.today}T09:00:00` });
  assert.equal(inv.supplier_id, 'S-DAIRY'); assert.ok(inv.lines[0].item_id, 'line mapped to an item');
  assert.ok(Array.isArray(validate(d, inv)));
  assert.equal(parseUbl('<!DOCTYPE x [<!ENTITY a "b">]><Invoice/>'), null, 'entity declarations are refused');
  assert.equal(parseUbl('<NotAnInvoice/>'), null);
});

test('Document uploads are identified by magic bytes, not the browser MIME claim', () => {
  assert.equal(uploadMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(uploadMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(uploadMime(new TextEncoder().encode('%PDF-1.7\n')), 'application/pdf');
  assert.equal(uploadMime(new TextEncoder().encode('<script>alert(1)</script>')), null);
});

test('Outbound events: signed webhook and WhatsApp template; failures are reported, never thrown', async () => {
  const { f, calls } = fakeFetch((url) => url.includes('graph.facebook.com') ? { status: 400 } : { json: {} });
  const env = { EVENTS_WEBHOOK_URL: 'https://erp.example.sa/hooks/kulfa', EVENTS_WEBHOOK_SECRET: 'w', WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_ID: '123', WHATSAPP_TEMPLATE: 'kulfa_alert', WHATSAPP_RECIPIENTS: JSON.stringify({ 'invoice.approved': ['966500000000', 'bad number'] }), FETCH: f };
  const r = await emit(env, 'invoice.approved', { invoice_id: 'INV-1', summary_ar: 'اعتُمدت' });
  assert.deepEqual(r.map((x) => [x.channel, x.ok]), [['webhook', true], ['whatsapp', false]]);
  const sig = calls[0].init.headers['x-kulfa-signature'];
  assert.equal(await verifyBody('w', calls[0].init.body, sig), null, 'the receiver can verify our signature');
  assert.equal(calls[1].body.template.name, 'kulfa_alert'); assert.equal(calls[1].body.to, '966500000000');
  assert.equal(calls.length, 2, 'the malformed number is skipped');
  assert.deepEqual(await emit({ ...env, EVENTS: 'alert.created' }, 'invoice.approved', {}), [], 'EVENTS filters what is sent');
});

test('Accounting journal balances per location and uses the mapped GL codes', () => {
  const rows = journal([{ location: 'B1', period_to: '2026-11-21', theo: 1000, waste: 50, unexplained: -20, engine: 'v1' }], { cogs_food: '5101' });
  const dr = rows.reduce((s, r) => s + r.debit, 0), cr = rows.reduce((s, r) => s + r.credit, 0);
  assert.equal(Math.round(dr * 100), Math.round(cr * 100));
  assert.ok(rows.some((r) => r.account === '5101' && r.debit === 1000));
  assert.ok(rows.some((r) => r.account.includes('VARIANCE') && r.credit === 20), 'a gain is credited to variance');
});

test('Error reports go to Sentry as an envelope with route and request id, without request data', async () => {
  const { f, calls } = fakeFetch(() => ({ json: {} }));
  assert.equal(await reportError({ SENTRY_DSN: 'https://pub@o1.ingest.sentry.io/42', FETCH: f }, new Error('boom'), { route: 'POST /api/x', request_id: 'r1' }), true);
  assert.equal(calls[0].url, 'https://o1.ingest.sentry.io/api/42/envelope/');
  assert.match(calls[0].init.body, /"route":"POST \/api\/x"/);
  assert.equal(await reportError({}, new Error('x'), { route: 'r', request_id: 'i' }), false);
});

// --- Pilot data ---------------------------------------------------------------------------------------------------------------
test('CSV parser handles quotes, commas, Arabic and Windows line endings', () => {
  const { header, rows } = parseCsv('﻿item_id,name_en,name_ar\r\nI-1,"Cheese, sliced","جبن ""شيدر"""\r\n\r\n');
  assert.deepEqual(header, ['item_id', 'name_en', 'name_ar']);
  assert.deepEqual(rows, [{ item_id: 'I-1', name_en: 'Cheese, sliced', name_ar: 'جبن "شيدر"' }]);
});

const MASTER_CSV = {
  locations: 'location_id,kind,name_en,name_ar\nWH,warehouse,Warehouse,المستودع\nR1,branch,Riyadh 1,الرياض 1',
  suppliers: 'supplier_id,name_en,name_ar,terms,lead_days,vat_registered\nS1,Dairy Co,شركة الألبان,credit,2,true',
  items: 'item_id,name_en,name_ar,category,base_unit,pack_size,moq,shelf_days,default_supplier\nI1,Cheese,جبن,dairy,kg,2,2,30,S1\nI2,Bun,خبز,bakery,pcs,12,12,3,S1',
  supplier_items: 'supplier_id,source_desc,unit,factor,item_id\nS1,CHEESE 2KG,ctn,2,I1',
  menu: 'menu_item_id,name_en,name_ar,price,category\nM1,Cheese burger,برجر بالجبن,30,mains\nM2,Fries,بطاطس,10,sides',
  recipes: 'menu_item_id,version,effective_from,item_id,qty_base,yield_pct\nM1,1,2026-10-01,I1,0.05,100\nM1,1,2026-10-01,I2,1,100',
  prices: 'supplier_id,item_id,price_base,effective\nS1,I1,30,2026-10-01\nS1,I2,1.2,2026-10-01',
  opening_counts: 'count_date,location_id,item_id,qty_base\n2026-10-25,R1,I1,20\n2026-10-25,R1,I2,300',
};
test('Pilot import: dry-run validation catches bad rows and broken references', () => {
  let m: any = {};
  for (const [k, csv] of Object.entries(MASTER_CSV)) { const v = validateImport(k as any, csv, m); assert.deepEqual(v.errors, [], k); m[k] = v.rows; }
  const bad = validateImport('recipes', 'menu_item_id,version,effective_from,item_id,qty_base\nM1,2,2026-13-01,I1,0.05\nM9,1,2026-10-01,I1,1\nM1,1,2026-10-01,I9,1', m);
  assert.equal(bad.rows.length, 0, 'nothing is half-imported');
  assert.deepEqual(bad.errors.map((e) => e.row), [2, 3, 4]);
  assert.match(validateImport('items', 'item_id,name_en\nI3,X', m).errors[0].error, /Missing column/);
  assert.deepEqual(masterGaps(m), ['1 menu item(s) without a recipe']);
});

test('Pilot data runs through the whole engine: cost, autopilot and profit plan work on imported data', () => {
  const m: any = {};
  for (const [k, csv] of Object.entries(MASTER_CSV)) m[k] = validateImport(k as any, csv, m).rows;
  const d = tenantBase(m, '2026-11-22');
  assert.equal(d.locations.length, 2); assert.equal(d.recipes[0].versions[0].lines.length, 2);
  d.sales.push({ location_id: 'R1', sale_date: '2026-11-10', menu_item_id: 'M1', qty: 100, gross: 3000, discount: 0, vat: 391.3, net: 2608.7, flag: 'normal' });
  const r = costRun(d, 'R1');
  assert.ok(r.totals.theo_value > 0, 'theoretical cost from recipes × sales');
  assert.equal(r.lines.find((l) => l.item_id === 'I1')?.opening, 20, 'opening count is the starting position');
  for (const s of STAGES) assert.doesNotThrow(() => runStage(d, s), s);
  assert.doesNotThrow(() => opportunities(d));
});

// --- Pricing catalogue ----------------------------------------------------------------------------------------------------------
import { COMPONENTS, estimate, picks, WORKLOADS } from '../src/pricing.ts';
test('Pricing catalogue: every recommended pick exists, sources are https, quotes are never guessed', () => {
  for (const c of COMPONENTS) {
    for (const s of ['pilot', 'production', 'ksa'] as const) assert.ok(c.options.some((o) => o.id === c.pick[s]), `${c.id}.${s}`);
    for (const o of c.options) {
      if (o.source) assert.match(o.source, /^https:\/\//, `${c.id}.${o.id}`);
      if (o.basis === 'quote') assert.equal(o.cost(WORKLOADS.production), null, `${c.id}.${o.id} is quote-only`);
    }
  }
  const prod = estimate(picks('production'), WORKLOADS.production), pilot = estimate(picks('pilot'), WORKLOADS.pilot);
  assert.ok(pilot.high < prod.high, 'pilot costs less than production');
  assert.ok(prod.low > 0 && prod.high < 1000, `production on Cloudflare stays in the low hundreds (${prod.low}–${prod.high})`);
  const ksa = estimate(picks('ksa'), WORKLOADS.production);
  assert.ok(ksa.quotes.length >= 1 && ksa.low > prod.low, 'in-Kingdom hosting costs more and needs quotes for the AI');
  // Token arithmetic: 9,000 invoices × (2,500 in, 800 out) on Sonnet 5.5 ($2/$10) = $45 + $72.
  assert.equal(COMPONENTS.find((c) => c.id === 'vision')!.options.find((o) => o.id === 'claude-sonnet')!.cost(WORKLOADS.production), 117);
});
