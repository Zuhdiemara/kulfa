# Operations runbook

## Service objectives

| Signal | Initial objective |
|---|---|
| API availability | 99.9% monthly, excluding announced maintenance |
| Interactive API latency | p95 below 750 ms |
| POS freshness | 95% of sales visible within 15 minutes |
| Scheduled tasks | Completed by 06:30 Asia/Riyadh |
| Outbox | No event pending over 15 minutes |
| Invoice security scan | 100% of non-demo uploads scanned |

Alert on `/api/ready` failure, error-rate spikes, stale POS feeds, failed scheduled runs, an outbox backlog, scanner unavailability, database growth, and backup failure.

## Incident response

1. Declare severity and incident owner.
2. Preserve logs and audit records; do not edit stock movements.
3. Stop the affected integration or feature with configuration when containment is needed.
4. Use reversals for incorrect inventory postings.
5. Communicate scope, user impact, and the next update time.
6. Record root cause, corrective actions, owners, and due dates within two business days.

## Backups and restore

Set `BACKUP_AGE_RECIPIENT` to the offline recovery public key and run `scripts/backup.sh production` nightly to access-restricted storage with a retention policy. The script refuses plaintext backups. Monthly, decrypt and restore the latest backup into a new scratch database, run migrations, `/api/ready`, unit tests, and a cost-run comparison. Record duration and evidence. Never test a restore over production.

## Outbox recovery

The scheduled Worker retries failed events with exponential backoff. Inspect `outbox_events` for `delivered_at IS NULL`; correct the destination or secret and trigger the scheduled handler. Do not delete pending events. Mark an event delivered manually only with an incident record and recipient confirmation.

## Capacity test

Before pilot and each material expansion, replay the expected peak month of POS lines and invoices into a non-production environment. Measure p50/p95/p99 latency, D1/PostgreSQL time, scheduled-job duration, document throughput, and failure recovery.

