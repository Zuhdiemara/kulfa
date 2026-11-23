# Integrations

Every connection to the client's other systems, with its contract. Each one can be tried from **Platform & integrations → Integrations** ("Run a signed test"), which goes through the same code path as a real delivery.

| Direction | What | Endpoint / setting | Security |
|---|---|---|---|
| In | POS sales lines | `POST /api/hooks/pos/sales` | HMAC signature with `HOOK_SECRET_POS`, 5-minute window, idempotent by `external_id` |
| In | Supplier invoices (ZATCA UBL 2.1 XML or JSON) | `POST /api/hooks/invoices` | HMAC signature with `HOOK_SECRET_INVOICES`, idempotent by `external_id` |
| In | Master data (locations, suppliers, items, supplier wording, menu, recipes, prices, opening counts) | Platform screen → Company data import, or `POST /api/import/master` | Signed-in cost controller or administrator; dry run first |
| In | Daily POS CSV (fallback) | Settings → POS import, `POST /api/import/pos` | Signed-in user with `policy_edit` |
| Out | Events (invoices, deliveries, orders, period closes, alerts, operations alerts) | `EVENTS_WEBHOOK_URL` | Signed with `EVENTS_WEBHOOK_SECRET` (same scheme) |
| Out / in | Supplier order link (view, confirm with quantities and a date, or decline) | `/supplier.html#t=…` → `GET/POST /api/supplier/order` | One order per link, HMAC-signed, 14 days, 30 calls a minute |
| In | Any change from a client app (retries are safe) | `Idempotency-Key` header on POST | The first response is stored 7 days and replayed |
| Out | WhatsApp notifications | `WHATSAPP_*` | Meta Cloud API token; approved utility template |
| Out | Accounting journal | `GET /api/export/journal.csv` | Signed-in finance user |
| Out | Cost lines per location | `GET /api/export/cost.csv?loc=B1` | Signed-in user |
| Out | Health | `GET /api/health`, `GET /api/ready` | Public, no data |
| Out | Errors | `SENTRY_DSN` | No request bodies or user data are sent |
| Both | AI providers | `LLM_CHAIN`, `VISION_CHAIN`, `SPEECH_CHAIN`, `EMBED_CHAIN` + keys | See docs/CONFIGURATION.md |
| Both | Company sign-in | `AUTH_MODE=oidc` or `cf-access`, `ROLE_MAP` | See docs/SECURITY.md |

## Signing a request

Header: `x-kulfa-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`. Kulfa rejects a missing or wrong signature (401), a timestamp more than 5 minutes off (replay), and a body over 2 MB. The same header is set on outbound events, so the receiver verifies them the same way.

```js
// Node 22
import { createHmac } from 'node:crypto';
const body = JSON.stringify({ lines });
const t = Math.floor(Date.now() / 1000);
const sig = createHmac('sha256', process.env.HOOK_SECRET_POS).update(`${t}.${body}`).digest('hex');
await fetch('https://kulfa.example.sa/api/hooks/pos/sales', { method: 'POST', headers: { 'content-type': 'application/json', 'x-kulfa-signature': `t=${t},v1=${sig}` }, body });
```

```bash
t=$(date +%s); body='{"lines":[...]}'
sig=$(printf '%s.%s' "$t" "$body" | openssl dgst -sha256 -hmac "$HOOK_SECRET_POS" -hex | sed 's/^.* //')
curl -sS https://kulfa.example.sa/api/hooks/pos/sales -H 'content-type: application/json' -H "x-kulfa-signature: t=$t,v1=$sig" -d "$body"
```

## POS sales: `POST /api/hooks/pos/sales`

```json
{ "lines": [
  { "external_id": "R1-20261121-000873-3", "sale_date": "2026-11-21", "location_id": "R1", "menu_item_id": "M-BURG",
    "qty": 2, "gross": 64.00, "discount": 0, "vat": 8.35, "net": 55.65, "flag": "normal" }
] }
```

- `external_id` is unique per POS line (order id + line number). A line already received is counted as a duplicate and changes nothing, so the relay can safely retry.
- `location_id` must be a branch and `menu_item_id` a Kulfa menu item: the relay maps POS ids to Kulfa ids (or the menu is imported with the POS ids).
- `flag`: `normal`, `staff_meal`, `comp` or `refund`. Treatment follows the client's policy in Settings.
- Up to 5,000 lines per call. If any line is invalid, nothing is imported and the response lists every row error (422).
- Response: `{ "accepted": 60, "duplicates": 0, "import_id": "IMP-…", "errors": [] }`.
- Recommended cadence: every 15 minutes during service, plus an end-of-day catch-up. The runbook alerts when the feed is stale.

**Foodics:** the client authorises the relay app in Foodics (API access needs the Advanced plan or an API licence). The relay reads orders since its last checkpoint, maps branches and products, and posts batches as above.

## Supplier invoices: `POST /api/hooks/invoices`

```json
{ "external_id": "SUP-DAIRY-INV-778", "location_id": "WH", "xml": "<Invoice xmlns=\"urn:oasis:names:specification:ubl:schema:xsd:Invoice-2\">…</Invoice>" }
```

or structured JSON:

```json
{ "external_id": "ERP-PO-5521-INV", "location_id": "WH",
  "invoice": { "supplier_name": "Wadi Dairy", "invoice_no": "INV-778", "invoice_date": "2026-11-20", "subtotal": 384, "vat": 57.6, "total": 441.6,
    "lines": [ { "desc": "CHEDDAR SLICES 1KG", "qty": 10, "unit": "kg", "unit_price": 38.4, "line_total": 384 } ] } }
```

- ZATCA UBL 2.1 is read without AI (supplier, number, date, totals, VAT, lines). XML with entity declarations is refused.
- The invoice lands in **review**, never approved: the same checks apply (arithmetic, VAT, duplicates, price alerts, unmapped lines), and someone other than the sender approves it.
- The original XML or JSON is stored unchanged with its SHA-256 hash and downloads as text.

## Outbound events

```json
{ "id": "6f1c…", "type": "invoice.approved", "tenant": "SB-00000000B1", "at": "2026-11-22T09:14:03Z",
  "data": { "invoice_id": "INV-…", "supplier_id": "S-DAIRY", "location_id": "WH", "total": 441.6, "approved_by": "SSO-…" } }
```

Types: `invoice.approved`, `transfer.received`, `alert.created`, `autopilot.ready`, `policy.changed`, `period.closed`, `period.reopened`, `po.sent`, `po.confirmed`, `po.declined`, `po.received`, `ops.alert`, `test.ping`. `EVENTS` limits which types are sent. Events go through an outbox: a failed delivery is retried with backoff by the scheduled job and is never dropped (docs/RUNBOOK.md → Outbox recovery).

## Accounting journal

`GET /api/export/journal.csv` gives a balanced journal for the period per location: food cost of sales (branches only, from recipes × sales), recorded waste, and unexplained usage, each against inventory. The kitchen posts only waste and yield loss, so nothing is counted twice. GL codes come from Settings (`policy.gl`); until finance maps them, placeholder codes are used and the readiness checklist says so.

## Adding a new provider or system

- **Another AI model:** if it speaks the OpenAI API, no code is needed (`COMPAT_*`). Otherwise add one adapter and one catalogue row in `src/llm.ts`.
- **Another POS:** write a relay that produces the sales payload above. Kulfa needs no change.
- **Another notification channel:** consume the signed events, or add a channel to `emit()` in `src/integrations.ts`.
- **A document-AI service (Azure Document Intelligence, Google Document AI):** add a vision adapter that returns the same extraction shape as `parseUbl()`.

## Purchase orders and the supplier link

`POST /api/purchase-orders/{id}/send` returns `supplier_link`, also sent in the `po.sent` event (so the ERP or an email automation can deliver it). The supplier opens the link, sees only that order (items, quantities, prices, delivery location; no internal names), and confirms the quantities it can deliver and a date, or declines. The answer is audited against the supplier and sent as `po.confirmed` / `po.declined`. Goods are then received against the order (`POST /api/purchase-orders/{id}/receive`); only accepted, undamaged quantities enter stock at the order's cost.

An e-invoice or invoice photo for that order is linked on the review screen (or with `po_id`); approval checks it against what was ordered and received (three-way match) and adds only the price, so stock is never counted twice.

## Retries from client apps

Send `Idempotency-Key: <8–80 letters, digits, - _ . :>` with any POST. A repeat with the same key returns the first response (header `idempotent-replay: true`) and changes nothing; a repeat while the first is still running gets 409. The web app does this for every change, and its offline queue reuses the key when it sends later.

## Period lock

Once a period is closed, any record dated inside it is refused, by every path: POS hook lines get a row error naming the closed period; invoice approvals get a blocking check; the database refuses anything else. Send late corrections in the open period, or ask finance to reopen the period.
