# Deployment

## Environments

Demo, pilot, and production must use separate Cloudflare accounts/projects, databases, buckets, secrets, hostnames, and monitoring destinations. Wrangler environments are a convenience, not the isolation boundary.

## Release procedure

1. Run `npm ci` and `npm run check`.
2. Apply migrations to a restored copy of production and run smoke tests.
3. Back up production and record the restore point.
4. Apply remote migrations during the agreed maintenance window.
5. Deploy an immutable release with `RELEASE` set to the commit SHA or release tag.
6. Verify `/api/ready`, sign-in, one read-only dashboard, and a synthetic signed hook.
7. Monitor errors, latency, job failures, and outbox backlog for at least 30 minutes.

Database migrations are forward-only. Roll back application code only when it remains compatible with the migrated schema. Otherwise restore into a new database and switch bindings after validation.

## Saudi-hosted option

When the approved residency decision requires in-Kingdom processing, deploy the stateless Worker API as a container in the chosen KSA region, replace D1 with managed PostgreSQL, replace R2 with approved regional object storage, and configure an approved KSA AI endpoint. Domain modules have no infrastructure dependency and can be reused unchanged.

## Deployment gates

- Company SSO and MFA tested
- Tenant/location authorization test passed
- Malware scanner fails closed
- Backup restored successfully
- POS freshness and invoice-hook tests passed
- Finance approved valuation, VAT, GL mappings, and approval thresholds
- PDPL transfer/residency record approved
- Penetration and load-test findings closed or formally accepted

