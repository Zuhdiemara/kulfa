// Regenerates the component and cost tables in docs/INFRASTRUCTURE_AND_PRICING.md from src/pricing.ts, so the document,
// the Platform screen's calculator and the readiness page always show the same numbers. Usage: node scripts/pricing-doc.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { COMPONENTS, estimate, picks, TOKENS, WORKLOADS } from '../src/pricing.ts';

const usd = (c) => (c == null ? 'quote' : Array.isArray(c) ? (c[0] === c[1] ? `$${c[0]}` : `$${c[0]}–${c[1]}`) : `$${Number.isInteger(c) ? c : c.toFixed(2)}`);
const BASIS = { official: 'vendor page', 'third-party': 'third-party, verify', estimate: 'our estimate', quote: 'quote needed' };
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const out = [];
out.push('## Assumed volumes', '', '| | Pilot | Production | Growth (service) | Enterprise (service) |', '|---|---|---|---|---|');
for (const [k, label] of [['locations', 'Locations (branches + kitchen + warehouse)'], ['users', 'Users'], ['invoices', 'Supplier invoices read per month'], ['assistant_calls', 'AI answers and messages per month'], ['speech_hours', 'Voice logging, hours per month'], ['notifications', 'Notifications per month'], ['new_docs_gb', 'New invoice files, GB per month']])
  out.push(`| ${label} | ${WORKLOADS.pilot[k]} | ${WORKLOADS.production[k]} | ${WORKLOADS.growth[k]} | ${WORKLOADS.enterprise[k]} |`);
out.push('', `Tokens per call: invoice read ${TOKENS.invoice_in} in / ${TOKENS.invoice_out} out; answer ${TOKENS.answer_in} in / ${TOKENS.answer_out} out. Prompt caching (Claude, OpenAI) would lower the input share further; it is not counted.`, '');
out.push('## Recommended sets and monthly totals', '', '| Set | Monthly (USD) | ≈ SAR | Components processed in KSA | Needs a quote |', '|---|---|---|---|---|');
for (const [s, label, w] of [['pilot', 'Pilot on Cloudflare', WORKLOADS.pilot], ['production', 'Production on Cloudflare', WORKLOADS.production], ['ksa', 'Production hosted in the Kingdom', WORKLOADS.production],
  ['production', 'Growth (75 branches) on Cloudflare', WORKLOADS.growth], ['ksa', 'Growth (75 branches) in the Kingdom', WORKLOADS.growth], ['production', 'Enterprise (400 branches) on Cloudflare', WORKLOADS.enterprise], ['ksa', 'Enterprise (400 branches) in the Kingdom', WORKLOADS.enterprise]]) {
  const e = estimate(picks(s), w), inKsa = COMPONENTS.filter((c) => c.options.find((o) => o.id === c.pick[s])?.residency === 'Saudi Arabia').length;
  out.push(`| ${label} | ${usd([Math.round(e.low), Math.round(e.high)])} | ${Math.round(e.low * 3.75).toLocaleString('en')}–${Math.round(e.high * 3.75).toLocaleString('en')} | ${inKsa} of ${COMPONENTS.length} | ${e.quotes.map(cell).join('; ') || '—'} |`);
}
out.push('', 'Growth and enterprise volumes are planning profiles for running Kulfa as a service across many companies (scaled per branch from the production profile), not a client\'s numbers. In-Kingdom hosting is sized in tiers by locations and is an estimate until the provider\'s calculator is run; in-Kingdom AI needs a quote and is not in the totals.', '', 'One-off costs are not in these totals: setting up the first in-Kingdom environment (about 1–2 weeks; the container and PostgreSQL path is built and tested), the POS relay, the penetration test, and onboarding.', '');
out.push('## Every component and every option', '', 'Legend: ★ recommended for the pilot / production / in-Kingdom set. "Data in" is where that component processes or stores data.', '');
for (const c of COMPONENTS) {
  out.push(`### ${c.name}`, '', c.what, '', '| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |', '|---|---|---|---|---|---|---|---|');
  for (const o of c.options) {
    const stars = ['pilot', 'production', 'ksa'].filter((s) => c.pick[s] === o.id).map((s) => ({ pilot: 'pilot', production: 'production', ksa: 'KSA' }[s]));
    out.push(`| ${cell(o.name)}${stars.length ? ` ★ ${stars.join(', ')}` : ''} | ${cell(o.price)} | ${usd(o.cost(WORKLOADS.pilot))} | ${usd(o.cost(WORKLOADS.production))} | ${o.residency} | ${o.source ? `[${BASIS[o.basis]}](${o.source})` : BASIS[o.basis]} | ${o.config ? `\`${cell(o.config)}\`` : '—'} | ${cell(o.note)} |`);
  }
  out.push('');
}
const path = new URL('../docs/INFRASTRUCTURE_AND_PRICING.md', import.meta.url), doc = readFileSync(path, 'utf8');
const [a, b] = ['<!-- pricing:start -->', '<!-- pricing:end -->'];
if (!doc.includes(a) || !doc.includes(b)) throw new Error('markers missing');
writeFileSync(path, doc.slice(0, doc.indexOf(a) + a.length) + '\n' + out.join('\n') + '\n' + doc.slice(doc.indexOf(b)));
console.log('docs/INFRASTRUCTURE_AND_PRICING.md updated');
