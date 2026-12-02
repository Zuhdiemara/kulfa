# Deployment

## Environments

Demo, pilot and production use separate accounts or projects, databases, buckets, secrets, hostnames and monitoring destinations. Wrangler environments are a convenience, not the isolation boundary.

Two hosting paths run the same code and pass the same test suites:

| Path | Runtime | Database | Documents | When |
|---|---|---|---|---|
| Cloudflare | Worker | D1 (`migrations/*.sql`) | R2 | Lowest cost and effort; data processed outside the Kingdom |
| Container | `server/node.ts` (Node 24, `Dockerfile`) | PostgreSQL (the same migrations, translated by `src/db/pgmigrate.ts`) | S3-compatible store or a volume | When the data must stay in the Kingdom (OCI Riyadh first; Google Cloud Dammam; Azure or AWS once their Saudi regions are live) |

## Release procedure (both paths)

1. `npm ci`, `npm run check`, and the CI pipeline green: unit tests, the HTTP suites on D1 and on PostgreSQL, browser and accessibility tests, secret scan, dependency audit, image build.
2. Restore the latest production backup into a scratch database and apply the new migrations to it (`scripts/restore-drill.mjs` or `scripts/restore-drill-d1.sh`).
3. Back up production and record the restore point.
4. Apply migrations in the agreed window: `npx wrangler d1 migrations apply <db> --remote --env production`, or run the container release job once with `MIGRATE=true`, then the instances with `MIGRATE=false`.
5. Deploy an immutable release with `RELEASE` set to the commit SHA.
6. Verify `/api/ready`, sign-in with MFA, one dashboard, a synthetic signed hook, and Service & operations.
7. Watch errors, latency, the outbox and POS freshness for 30 minutes.

Migrations are forward-only and each states its rollback. Roll back code only when it is compatible with the migrated schema; otherwise restore into a new database and switch after validation.

## Cloudflare path

Create the database, put its id into `wrangler.jsonc → env.pilot`, apply the migrations, set the secrets and deploy:

```bash
npx wrangler d1 create kulfa-pilot
```
```bash
npx wrangler d1 migrations apply kulfa-pilot --remote --env pilot
```
```bash
npx wrangler secret put SESSION_SECRET --env pilot
```
```bash
npx wrangler deploy --env pilot
```

### Automated demo deployment

`.github/workflows/deploy-demo.yml` deploys the exact revision that passed the `ci` workflow on `master`. It applies pending demo D1 migrations, deploys the Worker and verifies the public health endpoint. The deployment job is intentionally disabled until both repository secrets exist:

- `CLOUDFLARE_API_TOKEN`: a scoped **Edit Cloudflare Workers** token for the Kulfa account
- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account identifier

Set the repository variable `CLOUDFLARE_DEPLOY_ENABLED=true` only after those secrets are present. The local `wrangler login` credential is interactive and temporary; never copy it into GitHub Actions.

The demo configuration currently omits a cron trigger because this Cloudflare account is already at its free-plan five-trigger limit. Interactive cleanup remains enabled. Restore the demo trigger only after capacity is available; pilot and production keep their explicit schedules.

## Container path (in-Kingdom)

1. Provision managed PostgreSQL 15+ (HA for production), a private object storage bucket with S3-compatible keys, a container service with at least **two instances** (one Node process queues heavy reads behind each other; see `docs/TESTING.md`), and a load balancer with TLS.
2. Store secrets in the platform's secret store; set the variables in `docs/CONFIGURATION.md` (`DATABASE_URL`, `DB_SSL=require`, `S3_*`, `TRUST_PROXY=true`, and the application variables).
3. Build and push the image: `docker build -t kulfa:<sha> .` (CI builds it on every push).
4. Run one release job with `MIGRATE=true`, then the service with `MIGRATE=false`. Health check: `GET /api/ready`.
5. Scheduled work runs inside each instance: the outbox every 5 minutes, nightly retention at 03:17 UTC, hourly operations checks. It is idempotent; for strictly single execution, run the schedule on one instance only.
6. Backups: the managed database's point-in-time recovery plus a nightly `pg_dump` to a separate, access-restricted bucket. The monthly restore drill is `scripts/restore-drill.mjs`.

Estimated remaining effort for the first in-Kingdom environment: about 1–2 weeks (provisioning, secrets, pipeline, monitoring); the application side is built and tested.

## Deployment gates

- Company SSO with MFA for privileged roles tested
- Permission matrix and company isolation suites passed (`eval/security.mjs`)
- Malware scanner fails closed
- Backup restored successfully this month (drill record)
- POS freshness and invoice-hook tests passed
- Finance approved valuation, VAT, GL mappings, targets and the first close
- PDPL record approved (`docs/DATA_PROTECTION.md`)
- Independent penetration test findings closed or formally accepted
