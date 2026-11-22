# Infrastructure decision

The current Cloudflare stack is appropriate for the fictional demo and a controlled pilot only when the client approves its processing locations. Pricing must be verified with vendors at procurement time; this document records architecture choices, not unstable price quotes.

## Option A: Cloudflare managed pilot

Use paid Workers, D1, R2, Queues/cron, Access or OIDC, WAF/rate limits, observability, encrypted backup exports, and approved AI providers. This has the lowest operating burden, but D1/R2 and external AI processing may not satisfy an in-Kingdom requirement.

## Option B: KSA production

Use a KSA-region container platform, managed PostgreSQL with point-in-time recovery, regional object storage, a managed queue, regional secrets/KMS, WAF, centralized monitoring, and an approved KSA AI endpoint. This is the preferred shape when residency or contractual controls require in-Kingdom processing.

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

