# Security model

## Trust boundaries

Browsers, uploaded documents, POS/ERP hooks, AI output, and notification destinations are untrusted. Authorization, location scope, state transitions, arithmetic, and approval separation are enforced on the server. AI output may draft or reword but cannot authorize stock or financial changes.

## Controls

- OIDC/Access tokens are verified for issuer, audience, expiry, signature, and nonce where applicable.
- Roles come from an explicit deny-by-default mapping.
- Integration requests use timestamped HMAC signatures and external idempotency keys.
- Documents are limited by size, decoded safely, identified by magic bytes, scanned before non-demo storage, and served with `nosniff`.
- Stock movements are append-only with idempotency keys; corrections are reversals.
- Security headers deny framing and restrict scripts, connections, devices, and form actions.
- Logs and error reports exclude request bodies and secrets.

## Required production work

Complete a threat model, PDPL data inventory/transfer assessment, dependency and secret scanning, SAST, independent penetration test, and remediation retest. Validate tenant and location isolation with automated negative tests. Enforce MFA and conditional access in the IdP.

Classify invoices, employee-linked POS patterns, supplier details, audit records, and model prompts. Set retention and deletion rules per class. Access to employee-pattern analytics requires the approved HR policy and documented purpose.

## Vulnerability handling

Security reports must include the affected release, reproduction, impact, and suggested containment. Do not test against production data. Critical issues that expose cross-tenant data, bypass approval, or alter stock/financial records require immediate containment and credential review.

