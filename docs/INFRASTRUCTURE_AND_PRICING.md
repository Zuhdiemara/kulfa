# Infrastructure, components and pricing

What Kulfa needs to run in production, the options for every component, what each would cost per month, and where each one processes data. The same catalogue drives the cost calculator on the **Platform & integrations** screen (`src/pricing.ts`); the tables below are generated from it with `node scripts/pricing-doc.mjs`, so the document and the app never disagree.

**Prices are list prices in USD, checked on 2026-11-22.** Each row says where its price comes from: a vendor page, a third-party source that must be verified before procurement, our own sizing estimate, or a quote that has to be requested. Quote-only items are never guessed and are left out of totals. Volumes are assumptions until the client confirms them (see the decision record at the end).

The current Cloudflare stack suits the fictional demo, and a pilot only if the client approves processing outside the Kingdom. The in-Kingdom set is the answer when PDPL residency or a contract requires it.

## Architecture

```mermaid
flowchart LR
  subgraph People
    U[Staff on phone or laptop]
  end
  subgraph Client systems
    IDP[Identity provider<br/>Entra ID / Okta / Keycloak]
    POS[POS<br/>Foodics or other]
    SUP[Suppliers / ERP<br/>ZATCA UBL invoices]
    FIN[Accounting system]
    CHAT[Teams / WhatsApp]
  end
  subgraph Kulfa
    WEB[Web app<br/>static, offline shell]
    API[API<br/>roles, ledger, cost engine,<br/>autopilot, audit]
    DB[(Database<br/>ledger, master data, audit)]
    FILES[(Document storage)]
    SCAN[Malware scanner]
    AI[AI provider chain<br/>text, vision, speech, embeddings]
  end
  U --> WEB --> API
  U -. sign-in .-> IDP -. OIDC token .-> API
  POS -- signed sales hook --> API
  SUP -- signed invoice hook --> API
  API -- journal CSV --> FIN
  API -- signed events --> CHAT
  API --> DB
  API --> SCAN --> FILES
  API -- drafts and readings only --> AI
```

Rules that do not change with the infrastructure: the cost engine computes every number, AI output is untrusted and reviewed by a person, stock movements are append-only, and the person who creates a record cannot approve it.

<!-- pricing:start -->
## Assumed volumes

| | Pilot | Production | Growth (service) | Enterprise (service) |
|---|---|---|---|---|
| Locations (branches + kitchen + warehouse) | 4 | 17 | 85 | 454 |
| Users | 25 | 120 | 600 | 3200 |
| Supplier invoices read per month | 1500 | 9000 | 45000 | 240000 |
| AI answers and messages per month | 3000 | 18000 | 90000 | 480000 |
| Voice logging, hours per month | 8 | 40 | 200 | 1067 |
| Notifications per month | 300 | 2000 | 10000 | 53333 |
| New invoice files, GB per month | 0.75 | 4.5 | 22.5 | 120 |

Tokens per call: invoice read 2500 in / 800 out; answer 3000 in / 500 out. Prompt caching (Claude, OpenAI) would lower the input share further; it is not counted.

## Recommended sets and monthly totals

| Set | Monthly (USD) | ≈ SAR | Components processed in KSA | Needs a quote |
|---|---|---|---|---|
| Pilot on Cloudflare | $36–65 | 137–246 | 0 of 12 | — |
| Production on Cloudflare | $197–224 | 738–839 | 0 of 12 | Foodics API (or the client’s POS) → signed hook |
| Production hosted in the Kingdom | $412–812 | 1,547–3,047 | 6 of 12 | Model hosted in the Kingdom (OCI Generative AI Riyadh, or an open model on a KSA GPU server); Vision model hosted in the Kingdom; Embedding model hosted in the Kingdom; Foodics API (or the client’s POS) → signed hook |
| Growth (75 branches) on Cloudflare | $823–850 | 3,086–3,187 | 0 of 12 | Foodics API (or the client’s POS) → signed hook |
| Growth (75 branches) in the Kingdom | $948–1698 | 3,555–6,368 | 6 of 12 | Model hosted in the Kingdom (OCI Generative AI Riyadh, or an open model on a KSA GPU server); Vision model hosted in the Kingdom; Embedding model hosted in the Kingdom; Foodics API (or the client’s POS) → signed hook |
| Enterprise (400 branches) on Cloudflare | $4236–4263 | 15,886–15,988 | 0 of 12 | Foodics API (or the client’s POS) → signed hook |
| Enterprise (400 branches) in the Kingdom | $3112–5662 | 11,669–21,231 | 6 of 12 | Model hosted in the Kingdom (OCI Generative AI Riyadh, or an open model on a KSA GPU server); Vision model hosted in the Kingdom; Embedding model hosted in the Kingdom; Foodics API (or the client’s POS) → signed hook |

Growth and enterprise volumes are planning profiles for running Kulfa as a service across many companies (scaled per branch from the production profile), not a client's numbers. In-Kingdom hosting is sized in tiers by locations and is an estimate until the provider's calculator is run; in-Kingdom AI needs a quote and is not in the totals.

One-off costs are not in these totals: setting up the first in-Kingdom environment (about 1–2 weeks; the container and PostgreSQL path is built and tested), the POS relay, the penetration test, and onboarding.

## Every component and every option

Legend: ★ recommended for the pilot / production / in-Kingdom set. "Data in" is where that component processes or stores data.

### Application hosting, database and files

Runs the API and screens, stores the ledger and master data, keeps invoice files.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| Cloudflare Workers Paid + D1 + R2 ★ pilot, production | $5/month base (10M requests, 30M CPU-ms included), then $0.30 per million requests and $0.02 per million CPU-ms; D1 storage $0.75/GB-month beyond 5 GB; R2 $0.015/GB-month, no egress fees | $5 | $5.26 | Outside KSA | [vendor page](https://developers.cloudflare.com/workers/platform/pricing/) | `wrangler.jsonc → env.pilot / env.production` | What the demo runs on today; lowest operating effort. D1 and R2 have no Saudi region, so it fits only if the client’s PDPL assessment allows processing outside the Kingdom. One D1 database holds up to 10 GB: a very large company moves to the PostgreSQL path. |
| Google Cloud Dammam (me-central2): Cloud Run + Cloud SQL PostgreSQL (HA) + Cloud Storage ★ KSA | Bought through CNTXT for KSA billing addresses; Cloud Run ≈ $0.000018/vCPU-s and Cloud SQL priced per region (calculator); sized in tiers by locations | $350–700 | $350–700 | Saudi Arabia | [our estimate](https://docs.cloud.google.com/docs/dammam-region-access) | — | In-Kingdom data. The container and PostgreSQL path is built and tested (server/node.ts, the same test suites pass); remaining work is provisioning, secrets and the deployment pipeline (about 1–2 weeks). Gemini is not offered in Dammam, so pair with an in-Kingdom model endpoint. |
| Oracle Cloud Riyadh or Jeddah: containers + Autonomous/PostgreSQL + Object Storage | Oracle states global pricing in its Saudi regions; sized in the same tiers as Google Cloud until the OCI cost estimator is run | $350–700 | $350–700 | Saudi Arabia | [our estimate](https://www.oracle.com/sa/cloud/cloud-regions/riyadh/) | — | In-Kingdom data, and OCI Generative AI is available in Riyadh (since Aug 2025), so hosting and AI can stay in one KSA provider. Runs the same container (server/node.ts) with OCI Database with PostgreSQL and Object Storage (S3-compatible). |
| Microsoft Azure Saudi Arabia East | Not generally available when checked; Microsoft targets Q4 2026 | quote | quote | Saudi Arabia | [quote needed](https://news.microsoft.com/source/emea/2026/02/microsoft-confirms-saudi-arabia-datacenter-region-available-for-customers-to-run-cloud-workloads-from-q4-2026/) | — | Attractive if the client is on Microsoft 365 and Entra ID; confirm which services (and Azure OpenAI) are live in the region before choosing it. |
| AWS Saudi Arabia region | Announced for December 2026; Bedrock (including ALLaM) planned | quote | quote | Saudi Arabia | [quote needed](https://www.spa.gov.sa/en/N2665748) | — | Not launched when checked. Revisit at decision time. |

### Company sign-in (SSO) and MFA

Who can sign in, with which role and locations; MFA is enforced here.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| Microsoft Entra ID the client already licenses (Microsoft 365) ★ pilot, production, KSA | Included in Microsoft 365 plans the client may already pay for | $0 | $0 | Depends | [our estimate](https://www.microsoft.com/en-us/security/business/microsoft-entra-pricing) | `AUTH_MODE=oidc, OIDC_*, ROLE_MAP` | Usually the cheapest path: one app registration, groups map to Kulfa roles. |
| Microsoft Entra ID P1 (conditional access) | ≈ $7 per user per month | $175 | $840 | Depends | [third-party, verify](https://www.microsoft.com/en-us/security/business/microsoft-entra-pricing) | `AUTH_MODE=oidc` | Needed only if conditional-access policies are required and not already licensed. |
| Okta Workforce Identity (Starter) | ≈ $6 per user per month, $1,500 yearly minimum | $150 | $720 | Outside KSA | [third-party, verify](https://www.okta.com/pricing/) | `AUTH_MODE=oidc` | If the client standardises on Okta. |
| Keycloak (open source, self-hosted) | No licence; hosting of a small container and database | $20–60 | $20–60 | Depends | [our estimate](https://www.keycloak.org/) | `AUTH_MODE=oidc` | Can be hosted in the Kingdom next to the app; the team operates it. |
| Cloudflare Access (Zero Trust) in front of the app | Free up to 50 users, then ≈ $7 per user per month (verify) | $0 | $840 | Outside KSA | [third-party, verify](https://www.cloudflare.com/plans/zero-trust-services/) | `AUTH_MODE=cf-access` | Fastest to switch on for a Cloudflare pilot; federates to Entra ID or Okta. |

### AI: text and reasoning

Assistant answers, morning messages, variance investigator, recipe drafts. Never computes numbers.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| Rules only (no model) | $0 | $0 | $0 | Saudi Arabia | vendor page | `LLM_CHAIN=none` | Every feature still works; wording is plainer. |
| Groq: gpt-oss-120b | $0.15 input / $0.60 output per 1M tokens | $2.25 | $13.50 | Outside KSA | [third-party, verify](https://groq.com/pricing) | `LLM_CHAIN=groq` | Very cheap and fast; used in the demo. |
| Anthropic Claude Haiku 5.5 ★ pilot, production | $0.10 input / $0.50 output per 1M tokens (prompts up to 100K) | $1.65 | $9.90 | Outside KSA | [vendor page](https://claude.com/pricing) | `LLM_CHAIN=anthropic, ANTHROPIC_MODEL=claude-haiku-5-5` | Low cost with good Arabic; the recommended default for answers. |
| Anthropic Claude Sonnet 5.5 | $2 input / $10 output per 1M tokens | $33 | $198 | Outside KSA | [vendor page](https://claude.com/pricing) | `ANTHROPIC_MODEL=claude-sonnet-5-5` | Stronger reasoning for the investigator and advisor. |
| Anthropic Claude Opus 5.5 | $4 input / $20 output per 1M tokens | $66 | $396 | Outside KSA | [vendor page](https://claude.com/pricing) | `ANTHROPIC_MODEL=claude-opus-5-5` | Most capable; more than this workload needs. |
| OpenAI GPT-5 mini | $0.25 input / $2 output per 1M tokens | $5.25 | $31.50 | Outside KSA | [third-party, verify](https://openai.com/api/pricing) | `LLM_CHAIN=openai` | Also available inside the client’s Azure tenant (Azure OpenAI). |
| Google Gemini Flash (Vertex AI) | $1.50 input / $7.50 output per 1M tokens from 2027 ($0.75 / $3.75 introductory to Dec 31, 2026) | $24.75 | $148.50 | Outside KSA | [third-party, verify](https://cloud.google.com/vertex-ai/generative-ai/pricing) | `LLM_CHAIN=gemini` | Not offered in the Dammam region when checked. |
| Model hosted in the Kingdom (OCI Generative AI Riyadh, or an open model on a KSA GPU server) ★ KSA | Per-token (OCI) or a GPU server per month: quote | quote | quote | Saudi Arabia | [quote needed](https://docs.oracle.com/iaas/releasenotes/generative-ai/new-region-riyadh.htm) | `LLM_CHAIN=compat, COMPAT_*, COMPAT_IN_KINGDOM=true` | For strict in-Kingdom processing. Connects through the OpenAI-compatible adapter; no code change. |

### AI: reading invoice photos and documents

Supplier invoice photos, recipe cards, plate photos. A person reviews every field before approval.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| Manual entry and ZATCA XML only (no model) | $0 | $0 | $0 | Saudi Arabia | vendor page | `VISION_CHAIN=none` | E-invoices (UBL XML) are read without AI; photos are typed in. |
| Groq: Llama 4 Scout | $0.11 input / $0.34 output per 1M tokens | $0.82 | $4.92 | Outside KSA | [third-party, verify](https://groq.com/pricing) | `VISION_CHAIN=groq` | Cheapest; weaker on handwriting and faint Arabic print. |
| Anthropic Claude Haiku 5.5 | $0.10 / $0.50 per 1M tokens | $0.98 | $5.85 | Outside KSA | [vendor page](https://claude.com/pricing) | `VISION_CHAIN=anthropic, ANTHROPIC_VISION_MODEL=claude-haiku-5-5` | Good for clean printed invoices. |
| Anthropic Claude Sonnet 5.5 ★ pilot, production | $2 / $10 per 1M tokens | $19.50 | $117 | Outside KSA | [vendor page](https://claude.com/pricing) | `VISION_CHAIN=anthropic, ANTHROPIC_VISION_MODEL=claude-sonnet-5-5` | Recommended: reliable on mixed Arabic/English, stamps and handwriting; fewer fields to fix. |
| OpenAI GPT-5 mini | $0.25 / $2 per 1M tokens | $3.34 | $20.02 | Outside KSA | [third-party, verify](https://openai.com/api/pricing) | `VISION_CHAIN=openai` | Low cost alternative. |
| Azure AI Document Intelligence (prebuilt invoice) | ≈ $10 per 1,000 pages (first 500 pages/month free) | $15 | $90 | Depends | [third-party, verify](https://azure.microsoft.com/pricing/details/ai-document-intelligence/) | — | A dedicated OCR service; would need a small adapter (not built). |
| Google Document AI (invoice parser) | $0.10 per 10 pages (≈ $10 per 1,000 pages; billing per document block, verify) | $15 | $90 | Outside KSA | [vendor page](https://cloud.google.com/document-ai/pricing) | — | Dedicated OCR; adapter not built. |
| Vision model hosted in the Kingdom ★ KSA | Quote | quote | quote | Saudi Arabia | quote needed | `VISION_CHAIN=compat` | Same adapter as text. |

### AI: speech to text (Arabic voice logging)

Kitchen and branch staff record waste or receipts by voice.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| Off (typed entry) ★ KSA | $0 | $0 | $0 | Saudi Arabia | vendor page | `SPEECH_CHAIN=none` | Voice is a convenience; typing always works. |
| Groq: Whisper large-v3-turbo ★ pilot | $0.04 per audio hour (10-second minimum per request) | $0.32 | $1.60 | Outside KSA | [third-party, verify](https://groq.com/pricing) | `SPEECH_CHAIN=groq` | Very cheap; good Arabic. |
| OpenAI GPT-4o mini Transcribe ★ production | ≈ $0.003 per minute | $1.44 | $7.20 | Outside KSA | [third-party, verify](https://openai.com/api/pricing) | `SPEECH_CHAIN=openai` | Strong on noisy kitchens. |
| Cloudflare Workers AI Whisper | Free daily allocation, then per-use on the paid plan | $0–5 | $0–5 | Outside KSA | [our estimate](https://developers.cloudflare.com/workers-ai/platform/pricing/) | `SPEECH_CHAIN=workers-ai` | Runs next to the app. |

### AI: meaning search (embeddings)

Matches supplier wording to items in Arabic and English.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| Word rules only | $0 | $0 | $0 | Saudi Arabia | vendor page | `EMBED_CHAIN=none` | Supplier mappings are remembered after the first confirmation anyway. |
| Cloudflare Workers AI bge-m3 ★ pilot | Free daily allocation, then per-use | $0–2 | $0–2 | Outside KSA | [our estimate](https://developers.cloudflare.com/workers-ai/platform/pricing/) | `EMBED_CHAIN=workers-ai` | Multilingual; used in the demo. |
| OpenAI text-embedding-3-small ★ production | $0.02 per 1M tokens | $0.01 | $0.05 | Outside KSA | [third-party, verify](https://openai.com/api/pricing) | `EMBED_CHAIN=openai` | Cents per month at this volume. |
| Embedding model hosted in the Kingdom ★ KSA | Quote (small; can share the in-Kingdom model server) | quote | quote | Saudi Arabia | quote needed | `EMBED_CHAIN=compat, COMPAT_EMBED_MODEL` |  |

### Notifications

Alerts and the morning message to managers outside the app.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| In-app inbox only | $0 | $0 | $0 | Depends | vendor page | — | Default. |
| Signed webhook to Teams / email / ERP (via the client’s automation tool) ★ pilot | $0 in Kulfa; the receiving tool may charge | $0 | $0 | Depends | vendor page | `EVENTS_WEBHOOK_URL, EVENTS_WEBHOOK_SECRET` |  |
| WhatsApp Business (utility templates) ★ production, KSA | ≈ $0.0107 per utility message in Saudi Arabia | $3.21 | $21.40 | Outside KSA | [third-party, verify](https://developers.facebook.com/docs/whatsapp/pricing) | `WHATSAPP_*` | Managers already live in WhatsApp; templates are approved by Meta first. |
| SMS (Taqnyat or Unifonic) | ≈ SAR 0.106 per SMS at the 5,000 pack (Taqnyat) | $8.40 | $56 | Saudi Arabia | [third-party, verify](https://taqnyat.sa/en/offers/packages) | — | Adapter not built; connect through the webhook. |

### POS sales feed

Sales lines per branch, at least daily, ideally every 15 minutes.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| Daily CSV export uploaded in Kulfa ★ pilot | $0 | $0 | $0 | Depends | vendor page | — | Enough for a pilot. |
| Foodics API (or the client’s POS) → signed hook ★ production, KSA | Foodics requires the Advanced plan or an API licence: quote | quote | quote | Depends | [quote needed](https://help.foodics.com/hc/en-us/articles/9527870053404-Integration-Availability) | `HOOK_SECRET_POS` | A small relay maps POS menu ids to Kulfa and posts signed batches. |
| Automation middleware (n8n self-hosted or Make) | $0 self-hosted to ≈ $30/month hosted | $0–30 | $0–30 | Depends | [our estimate](https://n8n.io/pricing/) | `HOOK_SECRET_POS` | When the POS has webhooks but no developer time is available. |

### Malware scanning of uploads

Every uploaded file is scanned before it is stored; uploads fail closed without it outside the demo.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| ClamAV in a small private container ★ pilot, production, KSA | No licence; one small container | $10–25 | $10–25 | Depends | [our estimate](https://www.clamav.net/) | `MALWARE_SCAN_URL, MALWARE_SCAN_SECRET` | Can run in the Kingdom. |
| Commercial scanning API | Quote | quote | quote | Depends | quote needed | `MALWARE_SCAN_URL` | Check where files are processed. |

### Error monitoring and uptime

Errors with request ids, and an alert when /api/ready fails.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| Platform logs only | $0 | $0 | $0 | Depends | vendor page | — | Structured JSON logs already exist. |
| Sentry Developer ★ pilot | $0 (5,000 errors/month, 1 user) | $0 | $0 | Outside KSA | [third-party, verify](https://sentry.io/pricing/) | `SENTRY_DSN` |  |
| Sentry Team ★ production, KSA | $26/month billed yearly (50,000 errors) | $26 | $26 | Outside KSA | [third-party, verify](https://sentry.io/pricing/) | `SENTRY_DSN` | Error reports carry no request bodies or user data. |
| Grafana Cloud (logs, uptime) | Free tier; Pro from $19/month + usage | $0–19 | $0–19 | Outside KSA | [third-party, verify](https://grafana.com/pricing/) | — |  |

### Backups

Point-in-time recovery plus encrypted nightly exports kept off the database.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| D1 Time Travel (30 days) + encrypted nightly export to R2 ★ pilot, production | Included in Workers Paid; R2 storage at $0.015/GB-month | $0–2 | $0–2 | Outside KSA | [our estimate](https://developers.cloudflare.com/d1/reference/time-travel/) | `BACKUP_AGE_RECIPIENT` | scripts/backup.sh |
| Managed PostgreSQL point-in-time recovery + regional bucket ★ KSA | Part of the managed database; storage per GB | $5–30 | $5–30 | Saudi Arabia | our estimate | — | With the KSA hosting options. |

### Build, test and deploy (CI/CD)

Every change runs type checks, the unit tests, the HTTP suites on D1 and on PostgreSQL, browser and accessibility tests, a secret scan and a dependency audit.

| Option | Price | Pilot / month | Production / month | Data in | Basis | Switch with | Notes |
|---|---|---|---|---|---|---|---|
| GitHub Actions ★ pilot, production, KSA | Free minutes for private repositories, then per minute | $0–10 | $0–10 | Outside KSA | [our estimate](https://github.com/pricing) | `.github/workflows/ci.yml` | Only code and test data pass through CI, never client data. |

<!-- pricing:end -->

## Keeping data in the Kingdom

| Provider | Status when checked | Hosting | AI in the Kingdom |
|---|---|---|---|
| Google Cloud, Dammam (me-central2) | Available; KSA billing addresses buy through CNTXT | Cloud Run, Cloud SQL PostgreSQL, Cloud Storage | Gemini is **not** listed for Dammam; use a self-hosted model or another provider |
| Oracle Cloud, Riyadh and Jeddah | Available (Riyadh opened 2024) | Containers, Autonomous DB / PostgreSQL, Object Storage | **OCI Generative AI available in Riyadh** since August 2025 |
| Microsoft Azure, Saudi Arabia East | Not generally available; Microsoft targets Q4 2026 | Container Apps, Azure Database for PostgreSQL | Azure OpenAI in-region not confirmed |
| AWS, Saudi Arabia | Announced for December 2026 | ECS/Fargate, RDS PostgreSQL, S3 | Bedrock planned, including HUMAIN's ALLaM |
| stc center3 / Oracle Alloy sovereign cloud | Available by contract | Quote | Quote |

**In-Kingdom path (built and tested):** the same code runs as a container (`server/node.ts`, `Dockerfile`) with PostgreSQL (`src/db/pg.ts`; the D1 migrations are translated by `src/db/pgmigrate.ts`) and S3-compatible object storage (`src/db/bucket.ts`), with the Worker cron emulated in the container. Every test suite passes on PostgreSQL 17 (`docs/TESTING.md`). What remains per environment is provisioning, secrets, the deployment pipeline and monitoring (about 1–2 weeks). AI providers already switch by configuration: point `COMPAT_BASE_URL` at the in-Kingdom endpoint and set `COMPAT_IN_KINGDOM=true`. Note the Azure and AWS rows above were checked on 2026-11-22/23; re-check before deciding.

**PDPL:** SDAIA's transfer rules allow processing abroad when their conditions are met (including a risk assessment). A draft amendment published for consultation on 6 October 2026 would add a duty to store personal data in the Kingdom; it was not final when checked. Kulfa's data is mostly business data (items, prices, stock), but invoices, user identities and the POS employee codes are personal data. The client's DPO decides; the decisions and the records are in `docs/DATA_PROTECTION.md`.

## Sources

Cloudflare [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) · [Claude](https://claude.com/pricing) · [Groq](https://groq.com/pricing) · [OpenAI](https://openai.com/api/pricing) · [Vertex AI](https://cloud.google.com/vertex-ai/generative-ai/pricing) · [Azure Document Intelligence](https://azure.microsoft.com/pricing/details/ai-document-intelligence/) · [Google Document AI](https://cloud.google.com/document-ai/pricing) · [Entra ID](https://www.microsoft.com/en-us/security/business/microsoft-entra-pricing) · [Sentry](https://sentry.io/pricing/) · [Grafana](https://grafana.com/pricing/) · [WhatsApp](https://developers.facebook.com/docs/whatsapp/pricing) · [Taqnyat](https://taqnyat.sa/en/offers/packages) · [Foodics integrations](https://help.foodics.com/hc/en-us/articles/9527870053404-Integration-Availability) · [Google Cloud Dammam access](https://docs.cloud.google.com/docs/dammam-region-access) · [OCI Generative AI in Riyadh](https://docs.oracle.com/iaas/releasenotes/generative-ai/new-region-riyadh.htm) · [Azure Saudi region](https://news.microsoft.com/source/emea/2026/02/microsoft-confirms-saudi-arabia-datacenter-region-available-for-customers-to-run-cloud-workloads-from-q4-2026/) · [AWS Saudi region](https://www.spa.gov.sa/en/N2665748) · [PDPL transfers (King & Spalding)](https://www.kslaw.com/insights/articles/international-personal-data-transfers-under-saudi-arabias-data-protection-law)

## Decision record

The owner must record:

- Data categories and residency requirements
- Approved cloud region and subprocessors
- Cross-border transfer basis, if any
- Availability and recovery objectives
- Expected branches, users, SKUs, POS lines/day, invoices/day, and document retention
- AI volumes and per-capability providers
- Monthly platform, AI, messaging, security, and support budgets

No real client data should enter production until this record and the Platform readiness checklist are approved.
