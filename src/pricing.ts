// Infrastructure components, the options for each, and what each would cost per month at pilot and production volume.
// One source of truth for the Platform screen's cost calculator and docs/INFRASTRUCTURE_AND_PRICING.md.
// Prices are list prices in USD checked on 2026-11-22. "official" = vendor page; "third-party" = aggregator or press,
// verify before procurement; "estimate" = our sizing, not a quote; "quote" = vendor or reseller quote needed (null cost).
// Volumes are assumptions until the client confirms them (docs/INFRASTRUCTURE_AND_PRICING.md → Decision record).

export interface Workload { label: string; locations: number; users: number; invoices: number; assistant_calls: number; speech_hours: number; notifications: number; new_docs_gb: number }
export type WorkloadId = 'pilot' | 'production' | 'growth' | 'enterprise';
export const WORKLOADS: Record<WorkloadId, Workload> = {
  pilot: { label: 'Pilot: 2 branches, central kitchen, warehouse, 25 users', locations: 4, users: 25, invoices: 1500, assistant_calls: 3000, speech_hours: 8, notifications: 300, new_docs_gb: 0.75 },
  production: { label: 'Production: 15 branches, central kitchen, warehouse, 120 users', locations: 17, users: 120, invoices: 9000, assistant_calls: 18000, speech_hours: 40, notifications: 2000, new_docs_gb: 4.5 },
  // Scaled from the production profile per branch (600 invoices, 1,200 answers, 2.7 voice hours, 133 notifications, 8 users),
  // with a warehouse and a kitchen for every 15 branches. Planning volumes for a multi-company service, not a client's numbers.
  growth: { label: 'Growth: 75 branches across companies, 600 users', locations: 85, users: 600, invoices: 45000, assistant_calls: 90000, speech_hours: 200, notifications: 10000, new_docs_gb: 22.5 },
  enterprise: { label: 'Enterprise: 400 branches across companies, 3,200 users', locations: 454, users: 3200, invoices: 240000, assistant_calls: 480000, speech_hours: 1067, notifications: 53333, new_docs_gb: 120 },
};
/** Tokens per call (prompt + image for invoice reads; prompt + engine facts for answers). Output is short and structured. */
export const TOKENS = { invoice_in: 2500, invoice_out: 800, answer_in: 3000, answer_out: 500 };

export type Basis = 'official' | 'third-party' | 'estimate' | 'quote';
export type Cost = number | [number, number] | null;
export interface Option { id: string; name: string; cost: (w: Workload) => Cost; price: string; residency: 'Saudi Arabia' | 'Outside KSA' | 'Depends'; basis: Basis; source: string; note: string; config?: string }
export interface Component { id: string; name: string; what: string; options: Option[]; pick: { pilot: string; production: string; ksa: string } }

const tok = (w: Workload, cap: 'invoice' | 'answer', inPer1M: number, outPer1M: number) => {
  const n = cap === 'invoice' ? w.invoices : w.assistant_calls, i = cap === 'invoice' ? TOKENS.invoice_in : TOKENS.answer_in, o = cap === 'invoice' ? TOKENS.invoice_out : TOKENS.answer_out;
  return round((n * i / 1e6) * inPer1M + (n * o / 1e6) * outPer1M);
};
const round = (n: number) => Math.round(n * 100) / 100;
export const SAR_PER_USD = 3.75;
/** Cloudflare Workers Paid at a workload: ~400 requests per user a day at ~20 ms CPU, D1 at ~50 MB per location, R2 holding 6 months of documents. */
const cloudflare = (w: Workload) => {
  const req = w.users * 400 * 30, cpu = req * 20, d1gb = w.locations * 0.05, r2gb = w.new_docs_gb * 6;
  return round(5 + Math.max(0, req - 10e6) / 1e6 * 0.3 + Math.max(0, cpu - 30e6) / 1e6 * 0.02 + Math.max(0, d1gb - 5) * 0.75 + Math.max(0, r2gb - 10) * 0.015);
};
/** In-Kingdom containers + managed PostgreSQL (HA) + object storage, sized in tiers by locations (planning estimate; confirm in the provider's calculator). */
const ksaTier = (w: Workload): [number, number] => (w.locations <= 25 ? [350, 700] : w.locations <= 120 ? [800, 1500] : [2500, 5000]);
const CLAUDE = 'https://claude.com/pricing', GROQ = 'https://groq.com/pricing', OPENAI = 'https://openai.com/api/pricing', CF = 'https://developers.cloudflare.com/workers/platform/pricing/';

export const COMPONENTS: Component[] = [
  { id: 'hosting', name: 'Application hosting, database and files', what: 'Runs the API and screens, stores the ledger and master data, keeps invoice files.', pick: { pilot: 'cloudflare', production: 'cloudflare', ksa: 'gcp-dammam' }, options: [
    { id: 'cloudflare', name: 'Cloudflare Workers Paid + D1 + R2', cost: cloudflare, price: '$5/month base (10M requests, 30M CPU-ms included), then $0.30 per million requests and $0.02 per million CPU-ms; D1 storage $0.75/GB-month beyond 5 GB; R2 $0.015/GB-month, no egress fees', residency: 'Outside KSA', basis: 'official', source: CF, note: 'What the demo runs on today; lowest operating effort. D1 and R2 have no Saudi region, so it fits only if the client’s PDPL assessment allows processing outside the Kingdom. One D1 database holds up to 10 GB: a very large company moves to the PostgreSQL path.', config: 'wrangler.jsonc → env.pilot / env.production' },
    { id: 'gcp-dammam', name: 'Google Cloud Dammam (me-central2): Cloud Run + Cloud SQL PostgreSQL (HA) + Cloud Storage', cost: ksaTier, price: 'Bought through CNTXT for KSA billing addresses; Cloud Run ≈ $0.000018/vCPU-s and Cloud SQL priced per region (calculator); sized in tiers by locations', residency: 'Saudi Arabia', basis: 'estimate', source: 'https://docs.cloud.google.com/docs/dammam-region-access', note: 'In-Kingdom data. The container and PostgreSQL path is built and tested (server/node.ts, the same test suites pass); remaining work is provisioning, secrets and the deployment pipeline (about 1–2 weeks). Gemini is not offered in Dammam, so pair with an in-Kingdom model endpoint.' },
    { id: 'oci-ksa', name: 'Oracle Cloud Riyadh or Jeddah: containers + Autonomous/PostgreSQL + Object Storage', cost: ksaTier, price: 'Oracle states global pricing in its Saudi regions; sized in the same tiers as Google Cloud until the OCI cost estimator is run', residency: 'Saudi Arabia', basis: 'estimate', source: 'https://www.oracle.com/sa/cloud/cloud-regions/riyadh/', note: 'In-Kingdom data, and OCI Generative AI is available in Riyadh (since Aug 2025), so hosting and AI can stay in one KSA provider. Runs the same container (server/node.ts) with OCI Database with PostgreSQL and Object Storage (S3-compatible).' },
    { id: 'azure-ksa', name: 'Microsoft Azure Saudi Arabia East', cost: () => null, price: 'Not generally available when checked; Microsoft targets Q4 2026', residency: 'Saudi Arabia', basis: 'quote', source: 'https://news.microsoft.com/source/emea/2026/02/microsoft-confirms-saudi-arabia-datacenter-region-available-for-customers-to-run-cloud-workloads-from-q4-2026/', note: 'Attractive if the client is on Microsoft 365 and Entra ID; confirm which services (and Azure OpenAI) are live in the region before choosing it.' },
    { id: 'aws-ksa', name: 'AWS Saudi Arabia region', cost: () => null, price: 'Announced for December 2026; Bedrock (including ALLaM) planned', residency: 'Saudi Arabia', basis: 'quote', source: 'https://www.spa.gov.sa/en/N2665748', note: 'Not launched when checked. Revisit at decision time.' },
  ] },
  { id: 'signin', name: 'Company sign-in (SSO) and MFA', what: 'Who can sign in, with which role and locations; MFA is enforced here.', pick: { pilot: 'entra-existing', production: 'entra-existing', ksa: 'entra-existing' }, options: [
    { id: 'entra-existing', name: 'Microsoft Entra ID the client already licenses (Microsoft 365)', cost: () => 0, price: 'Included in Microsoft 365 plans the client may already pay for', residency: 'Depends', basis: 'estimate', source: 'https://www.microsoft.com/en-us/security/business/microsoft-entra-pricing', note: 'Usually the cheapest path: one app registration, groups map to Kulfa roles.', config: 'AUTH_MODE=oidc, OIDC_*, ROLE_MAP' },
    { id: 'entra-p1', name: 'Microsoft Entra ID P1 (conditional access)', cost: (w) => 7 * w.users, price: '≈ $7 per user per month', residency: 'Depends', basis: 'third-party', source: 'https://www.microsoft.com/en-us/security/business/microsoft-entra-pricing', note: 'Needed only if conditional-access policies are required and not already licensed.', config: 'AUTH_MODE=oidc' },
    { id: 'okta', name: 'Okta Workforce Identity (Starter)', cost: (w) => Math.max(6 * w.users, 125), price: '≈ $6 per user per month, $1,500 yearly minimum', residency: 'Outside KSA', basis: 'third-party', source: 'https://www.okta.com/pricing/', note: 'If the client standardises on Okta.', config: 'AUTH_MODE=oidc' },
    { id: 'keycloak', name: 'Keycloak (open source, self-hosted)', cost: () => [20, 60], price: 'No licence; hosting of a small container and database', residency: 'Depends', basis: 'estimate', source: 'https://www.keycloak.org/', note: 'Can be hosted in the Kingdom next to the app; the team operates it.', config: 'AUTH_MODE=oidc' },
    { id: 'cf-access', name: 'Cloudflare Access (Zero Trust) in front of the app', cost: (w) => (w.users <= 50 ? 0 : 7 * w.users), price: 'Free up to 50 users, then ≈ $7 per user per month (verify)', residency: 'Outside KSA', basis: 'third-party', source: 'https://www.cloudflare.com/plans/zero-trust-services/', note: 'Fastest to switch on for a Cloudflare pilot; federates to Entra ID or Okta.', config: 'AUTH_MODE=cf-access' },
  ] },
  { id: 'llm', name: 'AI: text and reasoning', what: 'Assistant answers, morning messages, variance investigator, recipe drafts. Never computes numbers.', pick: { pilot: 'claude-haiku', production: 'claude-haiku', ksa: 'compat-ksa' }, options: [
    { id: 'rules', name: 'Rules only (no model)', cost: () => 0, price: '$0', residency: 'Saudi Arabia', basis: 'official', source: '', note: 'Every feature still works; wording is plainer.', config: 'LLM_CHAIN=none' },
    { id: 'groq', name: 'Groq: gpt-oss-120b', cost: (w) => tok(w, 'answer', 0.15, 0.6), price: '$0.15 input / $0.60 output per 1M tokens', residency: 'Outside KSA', basis: 'third-party', source: GROQ, note: 'Very cheap and fast; used in the demo.', config: 'LLM_CHAIN=groq' },
    { id: 'claude-haiku', name: 'Anthropic Claude Haiku 5.5', cost: (w) => tok(w, 'answer', 0.1, 0.5), price: '$0.10 input / $0.50 output per 1M tokens (prompts up to 100K)', residency: 'Outside KSA', basis: 'official', source: CLAUDE, note: 'Low cost with good Arabic; the recommended default for answers.', config: 'LLM_CHAIN=anthropic, ANTHROPIC_MODEL=claude-haiku-5-5' },
    { id: 'claude-sonnet', name: 'Anthropic Claude Sonnet 5.5', cost: (w) => tok(w, 'answer', 2, 10), price: '$2 input / $10 output per 1M tokens', residency: 'Outside KSA', basis: 'official', source: CLAUDE, note: 'Stronger reasoning for the investigator and advisor.', config: 'ANTHROPIC_MODEL=claude-sonnet-5-5' },
    { id: 'claude-opus', name: 'Anthropic Claude Opus 5.5', cost: (w) => tok(w, 'answer', 4, 20), price: '$4 input / $20 output per 1M tokens', residency: 'Outside KSA', basis: 'official', source: CLAUDE, note: 'Most capable; more than this workload needs.', config: 'ANTHROPIC_MODEL=claude-opus-5-5' },
    { id: 'gpt5mini', name: 'OpenAI GPT-5 mini', cost: (w) => tok(w, 'answer', 0.25, 2), price: '$0.25 input / $2 output per 1M tokens', residency: 'Outside KSA', basis: 'third-party', source: OPENAI, note: 'Also available inside the client’s Azure tenant (Azure OpenAI).', config: 'LLM_CHAIN=openai' },
    { id: 'gemini', name: 'Google Gemini Flash (Vertex AI)', cost: (w) => tok(w, 'answer', 1.5, 7.5), price: '$1.50 input / $7.50 output per 1M tokens from 2027 ($0.75 / $3.75 introductory to Dec 31, 2026)', residency: 'Outside KSA', basis: 'third-party', source: 'https://cloud.google.com/vertex-ai/generative-ai/pricing', note: 'Not offered in the Dammam region when checked.', config: 'LLM_CHAIN=gemini' },
    { id: 'compat-ksa', name: 'Model hosted in the Kingdom (OCI Generative AI Riyadh, or an open model on a KSA GPU server)', cost: () => null, price: 'Per-token (OCI) or a GPU server per month: quote', residency: 'Saudi Arabia', basis: 'quote', source: 'https://docs.oracle.com/iaas/releasenotes/generative-ai/new-region-riyadh.htm', note: 'For strict in-Kingdom processing. Connects through the OpenAI-compatible adapter; no code change.', config: 'LLM_CHAIN=compat, COMPAT_*, COMPAT_IN_KINGDOM=true' },
  ] },
  { id: 'vision', name: 'AI: reading invoice photos and documents', what: 'Supplier invoice photos, recipe cards, plate photos. A person reviews every field before approval.', pick: { pilot: 'claude-sonnet', production: 'claude-sonnet', ksa: 'compat-ksa' }, options: [
    { id: 'manual', name: 'Manual entry and ZATCA XML only (no model)', cost: () => 0, price: '$0', residency: 'Saudi Arabia', basis: 'official', source: '', note: 'E-invoices (UBL XML) are read without AI; photos are typed in.', config: 'VISION_CHAIN=none' },
    { id: 'groq-scout', name: 'Groq: Llama 4 Scout', cost: (w) => tok(w, 'invoice', 0.11, 0.34), price: '$0.11 input / $0.34 output per 1M tokens', residency: 'Outside KSA', basis: 'third-party', source: GROQ, note: 'Cheapest; weaker on handwriting and faint Arabic print.', config: 'VISION_CHAIN=groq' },
    { id: 'claude-haiku', name: 'Anthropic Claude Haiku 5.5', cost: (w) => tok(w, 'invoice', 0.1, 0.5), price: '$0.10 / $0.50 per 1M tokens', residency: 'Outside KSA', basis: 'official', source: CLAUDE, note: 'Good for clean printed invoices.', config: 'VISION_CHAIN=anthropic, ANTHROPIC_VISION_MODEL=claude-haiku-5-5' },
    { id: 'claude-sonnet', name: 'Anthropic Claude Sonnet 5.5', cost: (w) => tok(w, 'invoice', 2, 10), price: '$2 / $10 per 1M tokens', residency: 'Outside KSA', basis: 'official', source: CLAUDE, note: 'Recommended: reliable on mixed Arabic/English, stamps and handwriting; fewer fields to fix.', config: 'VISION_CHAIN=anthropic, ANTHROPIC_VISION_MODEL=claude-sonnet-5-5' },
    { id: 'gpt5mini', name: 'OpenAI GPT-5 mini', cost: (w) => tok(w, 'invoice', 0.25, 2), price: '$0.25 / $2 per 1M tokens', residency: 'Outside KSA', basis: 'third-party', source: OPENAI, note: 'Low cost alternative.', config: 'VISION_CHAIN=openai' },
    { id: 'azure-di', name: 'Azure AI Document Intelligence (prebuilt invoice)', cost: (w) => round(w.invoices * 0.01), price: '≈ $10 per 1,000 pages (first 500 pages/month free)', residency: 'Depends', basis: 'third-party', source: 'https://azure.microsoft.com/pricing/details/ai-document-intelligence/', note: 'A dedicated OCR service; would need a small adapter (not built).' },
    { id: 'google-docai', name: 'Google Document AI (invoice parser)', cost: (w) => round(w.invoices * 0.01), price: '$0.10 per 10 pages (≈ $10 per 1,000 pages; billing per document block, verify)', residency: 'Outside KSA', basis: 'official', source: 'https://cloud.google.com/document-ai/pricing', note: 'Dedicated OCR; adapter not built.' },
    { id: 'compat-ksa', name: 'Vision model hosted in the Kingdom', cost: () => null, price: 'Quote', residency: 'Saudi Arabia', basis: 'quote', source: '', note: 'Same adapter as text.', config: 'VISION_CHAIN=compat' },
  ] },
  { id: 'speech', name: 'AI: speech to text (Arabic voice logging)', what: 'Kitchen and branch staff record waste or receipts by voice.', pick: { pilot: 'groq-whisper', production: 'openai-mini', ksa: 'none' }, options: [
    { id: 'none', name: 'Off (typed entry)', cost: () => 0, price: '$0', residency: 'Saudi Arabia', basis: 'official', source: '', note: 'Voice is a convenience; typing always works.', config: 'SPEECH_CHAIN=none' },
    { id: 'groq-whisper', name: 'Groq: Whisper large-v3-turbo', cost: (w) => round(w.speech_hours * 0.04), price: '$0.04 per audio hour (10-second minimum per request)', residency: 'Outside KSA', basis: 'third-party', source: GROQ, note: 'Very cheap; good Arabic.', config: 'SPEECH_CHAIN=groq' },
    { id: 'openai-mini', name: 'OpenAI GPT-4o mini Transcribe', cost: (w) => round(w.speech_hours * 60 * 0.003), price: '≈ $0.003 per minute', residency: 'Outside KSA', basis: 'third-party', source: OPENAI, note: 'Strong on noisy kitchens.', config: 'SPEECH_CHAIN=openai' },
    { id: 'workers-ai', name: 'Cloudflare Workers AI Whisper', cost: () => [0, 5], price: 'Free daily allocation, then per-use on the paid plan', residency: 'Outside KSA', basis: 'estimate', source: 'https://developers.cloudflare.com/workers-ai/platform/pricing/', note: 'Runs next to the app.', config: 'SPEECH_CHAIN=workers-ai' },
  ] },
  { id: 'embed', name: 'AI: meaning search (embeddings)', what: 'Matches supplier wording to items in Arabic and English.', pick: { pilot: 'workers-ai', production: 'openai-small', ksa: 'compat-ksa' }, options: [
    { id: 'none', name: 'Word rules only', cost: () => 0, price: '$0', residency: 'Saudi Arabia', basis: 'official', source: '', note: 'Supplier mappings are remembered after the first confirmation anyway.', config: 'EMBED_CHAIN=none' },
    { id: 'workers-ai', name: 'Cloudflare Workers AI bge-m3', cost: () => [0, 2], price: 'Free daily allocation, then per-use', residency: 'Outside KSA', basis: 'estimate', source: 'https://developers.cloudflare.com/workers-ai/platform/pricing/', note: 'Multilingual; used in the demo.', config: 'EMBED_CHAIN=workers-ai' },
    { id: 'openai-small', name: 'OpenAI text-embedding-3-small', cost: (w) => round(Math.max(0.01, w.invoices * 10 * 30 / 1e6 * 0.02)), price: '$0.02 per 1M tokens', residency: 'Outside KSA', basis: 'third-party', source: OPENAI, note: 'Cents per month at this volume.', config: 'EMBED_CHAIN=openai' },
    { id: 'compat-ksa', name: 'Embedding model hosted in the Kingdom', cost: () => null, price: 'Quote (small; can share the in-Kingdom model server)', residency: 'Saudi Arabia', basis: 'quote', source: '', note: '', config: 'EMBED_CHAIN=compat, COMPAT_EMBED_MODEL' },
  ] },
  { id: 'notify', name: 'Notifications', what: 'Alerts and the morning message to managers outside the app.', pick: { pilot: 'webhook', production: 'whatsapp', ksa: 'whatsapp' }, options: [
    { id: 'inbox', name: 'In-app inbox only', cost: () => 0, price: '$0', residency: 'Depends', basis: 'official', source: '', note: 'Default.', config: '' },
    { id: 'webhook', name: 'Signed webhook to Teams / email / ERP (via the client’s automation tool)', cost: () => 0, price: '$0 in Kulfa; the receiving tool may charge', residency: 'Depends', basis: 'official', source: '', note: '', config: 'EVENTS_WEBHOOK_URL, EVENTS_WEBHOOK_SECRET' },
    { id: 'whatsapp', name: 'WhatsApp Business (utility templates)', cost: (w) => round(w.notifications * 0.0107), price: '≈ $0.0107 per utility message in Saudi Arabia', residency: 'Outside KSA', basis: 'third-party', source: 'https://developers.facebook.com/docs/whatsapp/pricing', note: 'Managers already live in WhatsApp; templates are approved by Meta first.', config: 'WHATSAPP_*' },
    { id: 'sms', name: 'SMS (Taqnyat or Unifonic)', cost: (w) => round(w.notifications * 0.028), price: '≈ SAR 0.106 per SMS at the 5,000 pack (Taqnyat)', residency: 'Saudi Arabia', basis: 'third-party', source: 'https://taqnyat.sa/en/offers/packages', note: 'Adapter not built; connect through the webhook.' },
  ] },
  { id: 'pos', name: 'POS sales feed', what: 'Sales lines per branch, at least daily, ideally every 15 minutes.', pick: { pilot: 'csv', production: 'foodics', ksa: 'foodics' }, options: [
    { id: 'csv', name: 'Daily CSV export uploaded in Kulfa', cost: () => 0, price: '$0', residency: 'Depends', basis: 'official', source: '', note: 'Enough for a pilot.', config: '' },
    { id: 'foodics', name: 'Foodics API (or the client’s POS) → signed hook', cost: () => null, price: 'Foodics requires the Advanced plan or an API licence: quote', residency: 'Depends', basis: 'quote', source: 'https://help.foodics.com/hc/en-us/articles/9527870053404-Integration-Availability', note: 'A small relay maps POS menu ids to Kulfa and posts signed batches.', config: 'HOOK_SECRET_POS' },
    { id: 'ipaas', name: 'Automation middleware (n8n self-hosted or Make)', cost: () => [0, 30], price: '$0 self-hosted to ≈ $30/month hosted', residency: 'Depends', basis: 'estimate', source: 'https://n8n.io/pricing/', note: 'When the POS has webhooks but no developer time is available.', config: 'HOOK_SECRET_POS' },
  ] },
  { id: 'scan', name: 'Malware scanning of uploads', what: 'Every uploaded file is scanned before it is stored; uploads fail closed without it outside the demo.', pick: { pilot: 'clamav', production: 'clamav', ksa: 'clamav' }, options: [
    { id: 'clamav', name: 'ClamAV in a small private container', cost: () => [10, 25], price: 'No licence; one small container', residency: 'Depends', basis: 'estimate', source: 'https://www.clamav.net/', note: 'Can run in the Kingdom.', config: 'MALWARE_SCAN_URL, MALWARE_SCAN_SECRET' },
    { id: 'cloud-scan', name: 'Commercial scanning API', cost: () => null, price: 'Quote', residency: 'Depends', basis: 'quote', source: '', note: 'Check where files are processed.', config: 'MALWARE_SCAN_URL' },
  ] },
  { id: 'monitor', name: 'Error monitoring and uptime', what: 'Errors with request ids, and an alert when /api/ready fails.', pick: { pilot: 'sentry-free', production: 'sentry-team', ksa: 'sentry-team' }, options: [
    { id: 'logs', name: 'Platform logs only', cost: () => 0, price: '$0', residency: 'Depends', basis: 'official', source: '', note: 'Structured JSON logs already exist.', config: '' },
    { id: 'sentry-free', name: 'Sentry Developer', cost: () => 0, price: '$0 (5,000 errors/month, 1 user)', residency: 'Outside KSA', basis: 'third-party', source: 'https://sentry.io/pricing/', note: '', config: 'SENTRY_DSN' },
    { id: 'sentry-team', name: 'Sentry Team', cost: () => 26, price: '$26/month billed yearly (50,000 errors)', residency: 'Outside KSA', basis: 'third-party', source: 'https://sentry.io/pricing/', note: 'Error reports carry no request bodies or user data.', config: 'SENTRY_DSN' },
    { id: 'grafana', name: 'Grafana Cloud (logs, uptime)', cost: () => [0, 19], price: 'Free tier; Pro from $19/month + usage', residency: 'Outside KSA', basis: 'third-party', source: 'https://grafana.com/pricing/', note: '', config: '' },
  ] },
  { id: 'backup', name: 'Backups', what: 'Point-in-time recovery plus encrypted nightly exports kept off the database.', pick: { pilot: 'd1-tt', production: 'd1-tt', ksa: 'pitr' }, options: [
    { id: 'd1-tt', name: 'D1 Time Travel (30 days) + encrypted nightly export to R2', cost: () => [0, 2], price: 'Included in Workers Paid; R2 storage at $0.015/GB-month', residency: 'Outside KSA', basis: 'estimate', source: 'https://developers.cloudflare.com/d1/reference/time-travel/', note: 'scripts/backup.sh', config: 'BACKUP_AGE_RECIPIENT' },
    { id: 'pitr', name: 'Managed PostgreSQL point-in-time recovery + regional bucket', cost: () => [5, 30], price: 'Part of the managed database; storage per GB', residency: 'Saudi Arabia', basis: 'estimate', source: '', note: 'With the KSA hosting options.', config: '' },
  ] },
  { id: 'ci', name: 'Build, test and deploy (CI/CD)', what: 'Every change runs type checks, the unit tests, the HTTP suites on D1 and on PostgreSQL, browser and accessibility tests, a secret scan and a dependency audit.', pick: { pilot: 'gha', production: 'gha', ksa: 'gha' }, options: [
    { id: 'gha', name: 'GitHub Actions', cost: () => [0, 10], price: 'Free minutes for private repositories, then per minute', residency: 'Outside KSA', basis: 'estimate', source: 'https://github.com/pricing', note: 'Only code and test data pass through CI, never client data.', config: '.github/workflows/ci.yml' },
  ] },
];

export type Scenario = 'pilot' | 'production' | 'ksa';
/** Monthly total for a chosen option per component. Quote-only options are listed separately, never guessed. */
export function estimate(choice: Record<string, string>, w: Workload) {
  let low = 0, high = 0; const lines: { component: string; option: string; cost: Cost; basis: Basis }[] = [], quotes: string[] = [];
  for (const c of COMPONENTS) {
    const o = c.options.find((x) => x.id === choice[c.id]) || c.options[0], cost = o.cost(w);
    lines.push({ component: c.name, option: o.name, cost, basis: o.basis });
    if (cost == null) quotes.push(o.name); else if (Array.isArray(cost)) { low += cost[0]; high += cost[1]; } else { low += cost; high += cost; }
  }
  return { low: round(low), high: round(high), sar: { low: round(low * SAR_PER_USD), high: round(high * SAR_PER_USD) }, lines, quotes };
}
export const picks = (s: Scenario) => Object.fromEntries(COMPONENTS.map((c) => [c.id, c.pick[s]]));
