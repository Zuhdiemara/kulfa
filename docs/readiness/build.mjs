// Builds the readiness page from src/pricing.ts so its numbers match the app and the docs exactly.
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
const { COMPONENTS, WORKLOADS } = await import(`${root}/src/pricing.ts`);
const data = { workloads: WORKLOADS, components: COMPONENTS.map((c) => ({ id: c.id, name: c.name, what: c.what, pick: c.pick,
  options: c.options.map((o) => ({ id: o.id, name: o.name, price: o.price, residency: o.residency, basis: o.basis, source: o.source, note: o.note, cost: { pilot: o.cost(WORKLOADS.pilot), production: o.cost(WORKLOADS.production), growth: o.cost(WORKLOADS.growth), enterprise: o.cost(WORKLOADS.enterprise) } })) })) };
const dir = new URL('.', import.meta.url);
const html = readFileSync(new URL('template.html', dir), 'utf8').replace('/*DATA*/', JSON.stringify(data).replace(/</g, '\\u003c'));
writeFileSync(new URL('index.html', dir), html);
console.log('index.html', html.length, 'bytes');
