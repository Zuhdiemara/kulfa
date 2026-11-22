# Configuration

Configuration is environment-specific; secrets must be stored with the deployment platform, never committed. Start from `.dev.vars.example` locally.

## Required outside the demo

| Variable | Purpose |
|---|---|
| `APP_ENV` | `pilot` or `production`; demo authentication is refused outside `demo`. |
| `DATA_SOURCE` | `tenant` for company data. |
| `TENANT_ID` | Stable tenant identifier. Never reuse a demo sandbox id. |
| `AUTH_MODE` | `oidc` or `cf-access`. |
| `SESSION_SECRET` | At least 32 random bytes for signed sessions. Rotate through a controlled deployment. |
| `ROLE_MAP` | IdP groups/emails to Kulfa roles and locations. Unmapped identities get no access. |
| `MALWARE_SCAN_URL` | Private scanner endpoint. Production document uploads fail closed without it. |
| `MALWARE_SCAN_SECRET` | Bearer secret sent only to the scanner. |

For OIDC, set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET`. For Cloudflare Access, set `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD`.

## AI and data processing

Provider chains are ordered comma-separated fallbacks: `LLM_CHAIN`, `VISION_CHAIN`, `SPEECH_CHAIN`, and `EMBED_CHAIN`. Use `none` to keep that capability rules-only. `AI_DAILY_CAP` is a hard call budget, after which deterministic fallbacks continue.

Use `COMPAT_BASE_URL`, `COMPAT_API_KEY`, `COMPAT_MODEL`, and `COMPAT_IN_KINGDOM=true` for an approved in-Kingdom OpenAI-compatible endpoint. Do not mark a provider in-Kingdom without contractual and technical evidence.

## Integrations

- Inbound POS and invoice hooks use `HOOK_SECRET_POS` and `HOOK_SECRET_INVOICES` HMAC signatures.
- Outbound events require both `EVENTS_WEBHOOK_URL` and `EVENTS_WEBHOOK_SECRET`.
- WhatsApp requires `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_TEMPLATE`, and `WHATSAPP_RECIPIENTS`.
- `SENTRY_DSN` enables scrubbed error reporting; request bodies and user data are not sent.

## Preflight

Before release, `/api/ready` must return 200 and the Platform screen must have no unexplained `todo` items. A `manual` item requires signed evidence, not a configuration workaround.

