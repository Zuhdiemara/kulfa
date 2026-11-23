# Operations runbook

## Service objectives

| Signal | Initial objective |
|---|---|
| API availability | 99.9% monthly, excluding announced maintenance |
| Interactive API latency | p95 below 750 ms (measured figures in `docs/TESTING.md`) |
| POS freshness | 95% of sales visible within 15 minutes |
| Scheduled tasks | Completed by 06:30 Asia/Riyadh |
| Outbox | No event pending over 15 minutes |
| Invoice security scan | 100% of non-demo uploads scanned |
| Month-end close | Each month closed within 10 days of month end |
| Restore drill | Monthly; recovery under 1 hour |

## Monitoring

- **Uptime:** `/api/ready` from an external monitor every minute.
- **Service & operations screen** (`/api/ops/status`): database latency, outbox backlog and failures, POS feed per branch, days since the last close, AI error rate.
- **Alerts:** the hourly job sends one signed `ops.alert` event per failing check per day to `EVENTS_WEBHOOK_URL`; route it to Teams, email or the on-call tool.
- **Logs:** one JSON line per API call (`at: "req"`, route with ids masked, status, ms, cache) plus `at: "error"` lines. Ship them to the log platform.

| Check | Warn | Fail | What to do |
|---|---|---|---|
| `db_latency` | > 250 ms | > 1 s | Check database load and connection limits; scale the database or the instances |
| `outbox_backlog` | > 50 events or 30 min old | > 500 or 2 h old | See Outbox recovery |
| `outbox_failing` | an event failed 5 times | — | Check `EVENTS_WEBHOOK_URL` and its secret |
| `pos_feed` | a branch has no sales for 2 days | every branch | Check the POS relay and `HOOK_SECRET_POS`; use the CSV import meanwhile |
| `month_end` | last close over 45 days old | — | Run the close (Finance → Month-end close) |
| `ai_errors` | > 20% of today's calls fail | — | Check provider keys and status; the rules keep working |

## Incident response

1. Declare severity and an incident owner.
2. Preserve logs and audit records; do not edit stock movements.
3. Contain with configuration: turn off a hook secret, set a provider chain to `none`, remove a person's access.
4. Correct postings with reversals; reopen a closed period only with finance's approval and a recorded reason.
5. Communicate scope, impact and the next update time.
6. Record root cause, corrective actions, owners and due dates within two business days. For personal-data incidents, also follow `docs/DATA_PROTECTION.md → Incidents`.

## Month-end close

1. Count every location on the last day (Inventory → Count items here → Period-end stocktake); another person approves each count.
2. Finance → Month-end close: resolve every "Must fix" item (invoices in review, counts awaiting approval).
3. Review the warnings (deliveries in transit, missing counts, POS gaps), tick the confirmation and close.
4. The period's results are now final and stored per location; the lock applies to every path, integrations included.
5. Reopen only the latest close, with a reason. It is audited and sent as a `period.reopened` event.

## Backups and restore

- **Cloudflare:** D1 Time Travel (30 days) plus `scripts/backup.sh production` nightly (encrypted with `age`; refuses plaintext).
- **Container:** managed PostgreSQL point-in-time recovery plus a nightly `pg_dump` to a separate, access-restricted bucket.
- **Monthly drill:** `scripts/restore-drill-d1.sh --remote production`, or `SOURCE_URL=… SCRATCH_URL=… node scripts/restore-drill.mjs`. Both compare every table's row count and the financial control totals; the PostgreSQL drill also recomputes the cost engine on the copy. Keep the output, the date and the recovery time. Never restore over a live database.

Last local drill (2026-11-23): PostgreSQL, 57 tables, 449,030 rows, backup 0.6 s, restore 2.2 s; counts, control totals and engine results matched. D1: 56 tables, 10,583 rows; counts and control totals matched.

## Outbox recovery

The scheduled job retries failed events with backoff. Inspect `outbox_events` where `delivered_at IS NULL`; fix the destination or secret and let the next run deliver. Do not delete pending events. Mark one delivered manually only with an incident record and the recipient's confirmation.

## Offline receipts

Receipts, counts and waste entered without a connection are kept on the device and sent when it is back online, each with its original idempotency key, so never twice. If one is refused (for example the period was closed meanwhile), the person sees how many were refused; the audit trail shows the rest.

## Capacity

Before the pilot and each material expansion, run `node eval/load.mjs <url> --volume --secret <HOOK_SECRET_POS>` against a non-production environment with the expected branches, then the latency part at the expected number of users. Record p50/p95/p99 and compare with `docs/TESTING.md`. Raise `HISTORY_DAYS` only if forecasts need more history; it increases the work per request.
