# Configuration

Configuration is per environment. Secrets live with the deployment platform (Wrangler secrets, or the container platform's secret store), never in the repository. Start from `.dev.vars.example` locally. Kulfa runs the same code two ways:

- **Cloudflare Worker** with D1 and R2 (`wrangler.jsonc`, `env.pilot` / `env.production`).
- **Container** (`server/node.ts`, `Dockerfile`) with PostgreSQL and S3-compatible object storage, for hosting in a Saudi region. The variables below are environment variables there.

## Required outside the demo

| Variable | Purpose |
|---|---|
| `APP_ENV` | `pilot` or `production`. Demo sign-in is refused outside `demo`. |
| `DATA_SOURCE` | `tenant` for company data. |
| `TENANT_ID` | Stable company identifier. Never reuse a demo sandbox id. |
| `AUTH_MODE` | `oidc` or `cf-access`. |
| `SESSION_SECRET` | At least 32 random bytes for signed sessions. Rotate through a controlled release. |
| `ROLE_MAP` | Company groups or emails → Kulfa roles and locations. Unmapped people get no access unless invited on People & access. |
| `REQUIRE_MFA_ROLES` | Roles that must sign in with a second factor. Default: `ceo,cost_controller,procurement,admin`. An empty string turns the rule off (not recommended). |
| `MALWARE_SCAN_URL`, `MALWARE_SCAN_SECRET` | Private scanner. Uploads fail closed without it outside the demo. |
| `TENANT_PLAN` | `pilot`, `standard` or `enterprise`. Set by the operator; the company cannot change it. |

For OIDC set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` (optionally `OIDC_REDIRECT_URI`, `OIDC_SCOPES`, `OIDC_ROLE_CLAIM`). For Cloudflare Access set `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD`.

## AI and data processing

| Variable | Purpose |
|---|---|
| `LLM_CHAIN`, `VISION_CHAIN`, `SPEECH_CHAIN`, `EMBED_CHAIN` | Ordered provider fallbacks per capability; `none` keeps it rules-only. A company can reorder them on the Platform screen. |
| `VISION_STRONG_CHAIN` | Stronger vision models, used only when the first read of an invoice is weak. |
| `VISION_ESCALATE_BELOW` | Quality score (0–1) below which a read escalates. Default `0.75`. |
| `AI_TENANT_DAILY_CAP` | Model calls per company per day (default `AI_DAILY_CAP`, else 150). |
| `AI_TENANT_MONTHLY_USD` | Monthly AI budget per company (estimated from list prices). Never above the plan's budget. |
| `AI_GLOBAL_DAILY_CAP` | Deployment-wide backstop that protects free tiers. |
| Provider keys | `GROQ_API_KEY`, `OPENAI_API_KEY`, `AZURE_OPENAI_*`, `ANTHROPIC_API_KEY` (+ `ANTHROPIC_MODEL`, `ANTHROPIC_VISION_MODEL`), `GEMINI_API_KEY`, `COMPAT_*`. |

Use `COMPAT_BASE_URL`, `COMPAT_API_KEY`, `COMPAT_MODEL` and `COMPAT_IN_KINGDOM=true` for an approved in-Kingdom OpenAI-compatible endpoint. Do not mark a provider in-Kingdom without contractual and technical evidence.

## Data and performance

| Variable | Purpose |
|---|---|
| `HISTORY_DAYS` | Days of transactions held in memory per request (default 70). Older data stays in the database and in the period closes. |
| `DEMO_RETENTION_HOURS` | Demo copies are deleted after this many hours (default 48). |

## Container only (`server/node.ts`)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (required). |
| `DB_POOL` | Connections per instance (default 10). |
| `DB_SSL` | `require` for TLS; `DB_SSL_VERIFY=false` only for a provider certificate authority you cannot install. |
| `MIGRATE` | `false` to skip migrations at start (apply them in the release job instead). |
| `PORT` | Listening port (default 8080). |
| `TRUST_PROXY` | `true` behind a load balancer that sets `X-Forwarded-Proto` / `X-Forwarded-Host`. |
| `DOCS_DIR` | Documents on a mounted volume, or: |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Documents in S3-compatible object storage (OCI Object Storage, Google Cloud Storage interoperability, MinIO, AWS S3). |

## Integrations

- Inbound POS and invoice hooks: `HOOK_SECRET_POS`, `HOOK_SECRET_INVOICES` (HMAC).
- Supplier order links: `SUPPLIER_LINK_SECRET` (falls back to `SESSION_SECRET`).
- Outbound events: `EVENTS_WEBHOOK_URL` and `EVENTS_WEBHOOK_SECRET`; `EVENTS` limits which types are sent.
- WhatsApp: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_TEMPLATE`, `WHATSAPP_RECIPIENTS`.
- `SENTRY_DSN` enables scrubbed error reporting; request bodies and user data are not sent.

## Preflight

Before release, `/api/ready` must return 200, the Platform screen must have no unexplained `todo` items, and Service & operations must show no failing check. A `manual` item requires signed evidence, not a configuration workaround.
