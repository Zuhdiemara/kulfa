# Kulfa · كلفة — daily food-cost control (working demo, $0 stack)

A vertical slice of an AI-assisted food-cost and supply-chain platform for a multi-branch restaurant group in Saudi Arabia: one central warehouse, one central kitchen, two branches. **All data is fictional**: every company, supplier, person and number is invented, and the UI says so on every screen.

The principle: **AI reads, matches, forecasts and drafts. Deterministic rules compute every riyal. People approve every consequential action.**

## What it does (MVP acceptance criteria → where to see it)

| Criterion | In the app | Proven by |
|---|---|---|
| Upload an invoice, review extracted lines, map items, approve | Invoices → sample or photo → review → Approve | e2e 1, 2, 4 |
| Duplicate detection and low-confidence review | Sample “Meat invoice (already posted)”; handwritten sample with an unreadable quantity left **empty** | e2e 3, 4 · `invoice.test.ts` |
| Approved receipt creates auditable stock movements | Approve → Inventory; Audit log | e2e 2 · `invoice.test.ts` |
| Dispatch a transfer; branch confirms partial or full receipt | Transfers (works at phone width), roles: warehouse → driver → receiver | e2e 6–8 · `ledger.test.ts` |
| On hand, reserved, available and in transit reconcile | Inventory | `ledger.test.ts` (conservation, replay, reversal) |
| POS sales × recipes → deterministic theoretical usage | Cost variance | `cost.test.ts` (hand-checked case) |
| Opening + purchases + transfers − closing → actual, with a named valuation method | Cost variance → Method | `cost.test.ts` |
| Branch dashboard: actual vs theoretical, traceable drivers | Morning brief, Cost variance (click any line for its source records) | e2e 9 |
| Assistant explains a variance from engine outputs with references | Assistant | e2e 10 · `assistant.test.ts` |
| Unauthorised users can't approve or post | Switch role in the header and try | e2e 2, 5, 7, 12, 13, 15, 17 · `auth.ts` |
| Mobile spot counts, approved by someone else | Inventory → Count items here | e2e 16b |
| Critical formulas and state transitions tested | — | 60 unit tests, 40 end-to-end steps |

Planted in the fictional data for the demo to find: Branch A over-portions mozzarella and cooked chicken; Branch B's mozzarella sits under a duplicate item code (merge it and the "variance" disappears); the poultry supplier raised chicken 15%; two event platters have no recipe; one kitchen-to-branch transfer was only partly received; the kitchen uses more raw chicken than its recipe (yield).

## AI features (AI tools screen; each also works with no model)

The rule for all of them: **the AI drafts or ranks, rules compute, a person confirms** anything that changes stock, money or records. Model output is untrusted input: it is validated, and any number a model writes must already exist in the engine's results.

| # | Feature | Model use (free tier) | Rules-only fallback | Tests |
|---|---|---|---|---|
| 1 | Recipe card → draft recipe (photo or text) | Vision/LLM structures the card | Line parser + Arabic/English vocabulary | ai 1, e2e AI-1 |
| 2 | Voice logging, Arabic or English → draft waste or receipt | Whisper speech-to-text; LLM structures the sentence | Intent words, numbers (Arabic digits and words), units, item matching, open-transfer lookup | ai 2, e2e AI-2 |
| 3 | What to count today | — | Score: unexplained usage, value, days since count, risk category | ai 3, e2e AI-3 |
| 4 | Morning message (AR/EN) | LLM rewording, number-checked | Template from engine figures | ai 4, e2e AI-4 |
| 5 | Smarter item matching | Multilingual embeddings (bge-m3) for hard lines | Bilingual kitchen vocabulary + similarity | ai 5, e2e AI-5 |
| 6 | Variance investigator | — | Cross-checks dishes, other branch (duplicate codes merged), portion checks, waste rate, events, deliveries, voids, prices | ai 6, e2e AI-6 |
| 7 | Portion checks (scale or plate photo) | Vision estimate with confidence; < 0.6 is inconclusive | Weighed checks vs recipe standard | ai 7, e2e AI-7 |
| 8 | Menu engineering + price scenarios | — | Cost per portion, margin, popularity, four classes, priced options | ai 8, e2e AI-8 |
| 9 | Event and party costing → planned demand | LLM reads the booking | Guests, weekday/date, dish matching; purchase drafts include saved events | ai 9, e2e AI-9 |
| 10 | Forecast with the Saudi calendar | — (a regression) | Umm al-Qura Ramadan/Eid, salary days; used only if it beats the baselines | ai 10, e2e AI-10 |
| 11 | Supplier benchmark + negotiation draft | LLM rewording, number-checked | Cheaper quotes, price-creep slope, templates in AR/EN | ai 11, e2e AI-11 |
| 12 | Use before expiry | — | FIFO age vs shelf life, only surplus that won't be used in time; dish or transfer suggestion | ai 12, e2e AI-12 |
| 13 | POS pattern alerts | — | Exact Poisson test vs same-shift peers; **off until an HR policy is confirmed**; pseudonymous; managers only | ai 13, e2e AI-13 |

## Autopilot and inbox

Every morning the autopilot reads the whole operation and prepares a task inbox per role (`src/ai/autopilot.ts`): deliveries to dispatch or confirm (and overdue ones), invoices waiting, spot counts, the kitchen production plan, stock to use before expiry, purchase drafts, supplier prices, duplicate items, missing recipes, variance above threshold, POS patterns (if enabled) and the profit digest.
- It **prepares and reminds; it never posts stock or money**. One-tap actions go through the normal checked routes: “everything arrived” (the receiver confirms, replay-safe) and “approve all clean invoices” (no warnings, never the uploader's own).
- Task ids are stable per day, so re-running adds nothing; tasks whose condition is gone close themselves (“resolved”).
- Each kind can be switched off in Settings. Runs are split into short stages (each 1–13 ms) that the app fires in the background on first use each day; in production this is a scheduled job.

## Profit studio

Turns the cost engine into a ranked monthly profit plan (`src/ai/profit.ts`, screen “Profit studio”, assistant intent “profit”):
- **Grow sales**: add-ons per main benchmarked branch to branch; price tests with the volume loss at which they stop paying; menu-mix shifts within a category; weak weekdays.
- **Cut cost**: usage back to recipes, portion compliance, kitchen yield, supplier alternatives and price creep.
- **Cut waste**: waste by item, reason and branch; kitchen over-production and a production plan from the forecast; stock to use before expiry (one-off).
- **Guard quality**: refunds, comps and voids per 1,000 sold; portions within ±10%; guardrails on every move.
- Every opportunity has SAR/month, method, confidence, effort, owner, KPI and guardrail. A what-if counts overlapping moves once and shows one-offs separately. Estimates, never promises.

## Architecture ($0)

```
Browser (plain JS, EN/AR, RTL) ──► Cloudflare Worker (TypeScript API, role + location checks, audit)
                                     ├─ D1 (SQLite): per-visitor sandbox overlay — invoices, movements, transfers, approvals, audit
                                     ├─ Fictional base dataset generated in code (deterministic per day; zero writes)
                                     ├─ Groq free tier → Workers AI free tier: photo reading + answer wording (daily cap, then rules only)
                                     └─ Cron: purge sandboxes after 48 h
```

Domain modules are pure TypeScript with no framework or database dependency, so they move unchanged to a production stack:
`cost.ts` (engine, versioned `cost-1.0`), `ledger.ts` (positions from append-only movements), `transfers.ts` (state machine), `invoice.ts` (extraction contract, validation, posting), `matching.ts`, `forecast.ts`, `anomalies.ts`, `assistant.ts` (typed read-only tools), `auth.ts`.

Key rules in code:
- Movements are append-only; corrections are reversals; every posting has an idempotency key; a replayed request changes nothing.
- Stock moves only at confirmed stages: allocation reserves, dispatch puts it in transit, receipt brings it in, closing a short transfer writes the rest off as a loss to investigate.
- An unreadable invoice field stays empty. Text on a document that reads like an instruction is flagged and must be excluded by a person.
- Separation of duties: whoever uploads an invoice cannot approve it; a driver cannot confirm their own delivery.
- No savings figure, VAT rule, valuation method or break-even input is assumed: they are settings, labelled on every report, and break-even shows what is missing instead of a number.
- The assistant can only call read tools. A model may reword the summary only if every number it writes already appears in the tool results.

## Run it

```bash
npm install            # TypeScript + types (wrangler via npx)
npm run typecheck
npm test               # 60 unit tests
npx wrangler d1 migrations apply kulfa --local
npx wrangler dev --port 8812 --var LLM_CHAIN:none --var VISION_CHAIN:none
node eval/e2e.mjs http://127.0.0.1:8812   # 40 end-to-end steps (acceptance criteria, 13 AI features, profit studio, autopilot)
```

## Deploy (Cloudflare free plan)

```bash
npx wrangler d1 create kulfa                 # put the id in wrangler.jsonc
npx wrangler d1 migrations apply kulfa --remote
npx wrangler secret put GROQ_API_KEY         # optional: free Groq key for photo reading and wording
npx wrangler deploy
```

| Variable | Default | Meaning |
|---|---|---|
| `LLM_CHAIN` | `groq,workers-ai` | Models for wording and routing; `none` = rules only |
| `VISION_CHAIN` | `groq,workers-ai` | Models for reading invoice photos; `none` = manual entry |
| `AI_DAILY_CAP` | `150` | Model calls per day across all visitors, then rules only |
| `DEMO_RETENTION_HOURS` | `48` | Sandbox lifetime |
| `GROQ_API_KEY` | — (secret) | Optional |

## Known limitations (honest list)

- **Demo sign-in**: choosing a role in the header. Production uses the client's identity provider (SSO) with real accounts.
- **Branch stock between counts** is the last count plus movements; sales are not booked item by item, so actual food cost exists only between two approved counts (daily for key items needs daily spot counts).
- **Reading photos** uses free-tier general vision models whose accuracy on real Saudi supplier invoices has **not been measured**; the sample invoices use a pre-recorded extraction and say so. PDFs go to manual entry (a document-AI service is a paid component).
- **Data residency**: D1 and the free AI tiers are not in-Kingdom. Acceptable for fictional data only.
- **No malware scanning** (an integration point is marked in the upload route), no backups beyond the platform's, sandbox data deleted after 48 hours.
- **Free-plan CPU**: a warm request uses up to ~8 ms of the 10 ms free-plan budget; the first request of the day in a new isolate also builds the fictional dataset (~12 ms) and may occasionally be cut off. A retry succeeds. (Workers Paid removes this; it was kept at $0 on purpose.)
- Security headers (CSP, frame denial, nosniff) are set on pages and API; styles allow inline attributes, scripts do not.
- **Forecasts** are transparent baselines (moving average, same-weekday) on 4 weeks of fictional data; advanced models are deliberately out of scope until history exists.
- Engine explanations (facts, gaps) are in English; the interface is Arabic and English.

See `docs/open-questions.md` for every assumption and the question that confirms it.
