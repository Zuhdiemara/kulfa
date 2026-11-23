# Testing record

Every suite runs in CI on each push (`.github/workflows/ci.yml`); the HTTP suites run against both hosting paths (Cloudflare Worker with D1, and Node with PostgreSQL 17). Results below are from local runs on 2026-11-23.

## Suites

| Suite | What it proves | Command | Result |
|---|---|---|---|
| Unit tests | Engine, ledger, invoices, AI paths with stand-in models, close, purchasing, access, plans, templates, PostgreSQL translation | `npm run check` (types + tests) | 109/109 |
| End-to-end | The original acceptance criteria as real roles | `node eval/e2e.mjs <url>` | 44/44 on D1, 44/44 on PostgreSQL |
| Integrity | Five simultaneous approvals (one wins), idempotency keys, receipt codes, stale versions, AI limits | `node eval/integrity.mjs <url>` | 5/5 on both |
| Month-end close | Readiness, close, final results equal the live ones, lock on every path, read cache, audited reopen | `node eval/close.mjs <url>` | 6/6 on both |
| Purchasing | Order → supplier link → receipt → three-way match, supplier balances and credit, returns, cash limit | `node eval/procurement.mjs <url>` | 7/7 on both |
| People, brands, plans, onboarding | Immediate removal of access, invitations, brand roll-ups, plan usage, templates | `node eval/admin.mjs <url>` | 5/5 on both |
| Insights | Forecast backtest, price what-if through the API and the assistant (English and Arabic) | `node eval/insights.mjs <url>` | 2/2 on both |
| Security | Headers, cross-site writes, permission matrix, company isolation, hostile input, uploads, signed hooks, rate limits | `node eval/security.mjs <url>` | 8/8 |
| Company data (pilot) | Import, signed POS hook, engine on company data | `node eval/pilot.mjs <url> <secret>` | 4/4 on D1 and on PostgreSQL |
| Browser and accessibility | Shell, Arabic and RTL, keyboard lineage, mobile navigation, every new screen in all four looks with no serious axe violations | `npm run test:browser` | 18 passed, 2 skipped by design |
| Invoice reading (scorer) | The evaluation scorer is right (100% on recorded answers) and catches planted errors | `node eval/invoice-eval.mjs --mode fake` / `--mode noisy` | pass / pass |
| Invoice reading (live) | Field accuracy per provider on real invoices | `node eval/invoice-eval.mjs --mode live --chains "groq|anthropic"` | **Not run**: needs provider keys and anonymised client invoices |
| Restore drills | Backup, restore, row counts, control totals, engine on the copy | `scripts/restore-drill.mjs`, `scripts/restore-drill-d1.sh` | Pass (see `docs/RUNBOOK.md`) |

## Load and volume (one laptop, local databases)

Volume: a 15-branch company with 40 dishes and one year of POS sales (219,000 lines) sent through the signed hook in 44 calls (40.8 s).

| Measure | Result |
|---|---|
| Heaviest screen (overview), uncached / cached | 356 ms / 1 ms (before optimisation); group roll-up 115 → 19 ms after indexing |
| Node + PostgreSQL, 20 users, realistic writes (a POS delivery every ~2.5 s) | 77 requests/s; p50 59–92 ms; p95 0.8–1.4 s |
| Node + PostgreSQL, 20 users, extreme writes (~2 deliveries/s) | 23 requests/s; p95 about 1 s for reads |
| Cloudflare Worker + D1 (demo data), 20 users | 270 requests/s; p95 119 ms |
| One POS delivery on its own: 50 / 500 / 5,000 lines | 156 ms / 167 ms / 1.1 s |

What these mean: one Node process is the bottleneck under heavy concurrent writes, because every write correctly invalidates the cached screens and the next reads recompute. Production runs at least two instances (`docs/DEPLOYMENT.md`); a real POS feed sends every 15 minutes, not every few seconds. Re-run `eval/load.mjs` against the pilot environment for the figures that count.

## Defects found by these tests and fixed

- Concurrent approvals could overwrite each other (fixed with database-checked versions; on PostgreSQL also a per-record lock, found by running the suites on PostgreSQL).
- A supplier edited in one demo copy appeared in other companies' copies in the same process (shared in-memory records; now deep-copied).
- An unknown location in a URL returned a server error (now a 400 for every route).
- A company setting "no monthly AI budget" was overridden by the deployment default.
- PostgreSQL rejected an untyped `? IS NOT NULL` parameter in the access lookup.
- Light look: menu text contrast below WCAG AA; KPI tile text invisible.
