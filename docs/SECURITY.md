# Security model

## Trust boundaries

Browsers, uploaded documents, POS and ERP hooks, supplier links, AI output and notification destinations are untrusted. Authorization, location scope, state transitions, arithmetic, approval separation and the period lock are enforced on the server, and the lock and record versions also in the database. AI output may draft or reword; it cannot authorize stock or financial changes.

## Controls

| Area | Control | Where |
|---|---|---|
| Identity | OIDC (code + PKCE, JWKS) or Cloudflare Access; issuer, audience, expiry, signature and nonce verified | `src/sso.ts` |
| MFA | Privileged roles must present a second factor in the identity provider's token (`amr`/`acr`); refused otherwise | `REQUIRE_MFA_ROLES` |
| Access | Deny by default; the administrator invites, changes or removes a person, applied on every request; nobody edits their own access; the last administrator stays | `src/access.ts`, People & access |
| Authorization | Role permissions and location scope on every route; separation of duties on approvals (invoices, counts, orders, returns) | `src/auth.ts`, `src/routes/*` |
| Integrity | Record versions checked inside the write transaction (with a per-record lock on PostgreSQL); idempotency keys on every change; unique receipt codes and approved invoice numbers; append-only stock movements, corrected by reversal | migration 0006, `src/idempotency.ts`, `src/db/pg.ts` |
| Period lock | Closed periods cannot receive any dated record (database triggers); reopening needs a reason and is audited | migration 0008, `src/close.ts` |
| Integrations | Timestamped HMAC signatures, 5-minute window, 2 MB cap, idempotent by external id; supplier links signed per order, 14 days, rate-limited | `src/integrations.ts`, `src/supplierlink.ts` |
| Documents | Size limits, magic-byte type check, malware scan before storage outside the demo, served with `nosniff` | `src/routes/invoices.ts` |
| Browser | Strict CSP (`script-src 'self'`), no framing, cross-origin writes refused, cookies `HttpOnly; Secure; SameSite=Lax` | `src/worker.ts` |
| Abuse | Rate limits per person and per company; AI limits per company and plan | `src/aiusage.ts`, `src/plans.ts` |
| Redirects | Sign-in returns only to same-origin paths | `safeReturn` in `src/sso.ts` |
| Logging | One structured line per request, ids masked, no bodies or personal data; errors to Sentry scrubbed | `src/worker.ts` |

## Automated checks

- `eval/security.mjs`, run in CI on D1 and on PostgreSQL: security headers, cross-site writes, the permission matrix for five roles, company isolation (invoices, documents, transfer codes), hostile input (no server errors; the assistant stays read-only), upload type and size checks, signed-hook tampering and replay, rate limiting.
- `eval/integrity.mjs`: five simultaneous approvals (exactly one wins), idempotency, stale versions.
- CI also runs a secret scan (gitleaks) and `npm audit`.

These do not replace an independent penetration test, which is a production gate.

## Data classification

Classify invoices, employee-linked POS patterns, supplier details, audit records, people records and model prompts. Retention, transfer and access rules are in `docs/DATA_PROTECTION.md`. Employee-pattern analytics stay off until an HR policy is approved.

## Vulnerability handling

Reports must include the affected release, reproduction, impact and suggested containment. Never test against production data. Issues that expose another company's data, bypass approval, or alter stock or financial records require immediate containment and credential review.
