# Assumptions made in the demo, and questions for the client

Each assumption is reversible: it is a setting or an adapter, not code that would need rewriting.

| # | Topic | Demo assumption | Question for the client | Where it lives |
|---|---|---|---|---|
| 1 | POS | No API assumed; CSV import as the guaranteed path | Which cloud POS, which plan, does it expose an API or webhooks, rate limits, history available? | `/api/import/pos`, CSV templates |
| 2 | Inventory valuation | Weighted average over the period, group-wide | Which method does finance use today (weighted average, FIFO, standard cost)? Per location or group? | Settings → valuation |
| 3 | Input VAT | Not confirmed: invoices are checked for arithmetic only, costs are before VAT | Which suppliers are VAT-registered; is input VAT recoverable for all purchases? | Settings → VAT |
| 4 | Staff meals | Count as expected usage, no sales value | Are staff meals rung through the POS? Should they be in food cost? | Settings → staff meals |
| 5 | Complimentary items, promotions | Comps: expected usage, no sales value; discounts reduce net sales | How are comps and promotions recorded in the POS? | Cost engine treatments |
| 6 | Refunds | Sales reversed, ingredients still count as used | Does a refund mean the dish was made? | Settings → refunds |
| 7 | Event / party menus | No recipe → uncovered sales, reported with their value | Is there a standard for party menus, or is each event different? | Recipes |
| 8 | Central-kitchen costing | Transfer cost = recipe cost at the raw items' valuation | Do branches pay the kitchen a fixed transfer price? | `unitCosts()` |
| 9 | Net sales definition | Net = gross − discounts − VAT, food and drinks | Are delivery-app commissions deducted? Beverages in food cost? | Cost engine |
| 10 | Packaging | Shown but excluded from food cost | Include packaging? | Settings |
| 11 | Break-even | Not shown until finance provides fixed costs and other variable costs | Monthly fixed costs per branch; other variable costs | Settings → targets and break-even |
| 12 | Cash constraints | A daily cash limit for cash suppliers; credit suppliers not limited | How is the daily cash budget set and who approves above it? | Settings → cash limit |
| 13 | Approvals | Invoices: cost controller or procurement (not the uploader). Merges: cost controller. Purchase drafts: procurement | Approval matrix and value thresholds? | `auth.ts` |
| 14 | Counting | Opening and closing counts per period; spot counts as adjustments | How often can branches count key items (daily top 20?) | Counts |
| 15 | Data residency | Demo is outside the Kingdom (fictional data only) | Any requirement to keep data in-Kingdom (PDPL, contracts, group policy)? | Production architecture |
| 16 | Supplier e-invoices | Photo/PDF capture | How many suppliers already issue ZATCA Phase 2 e-invoices that we can read as structured data? | Invoice adapter |
| 17 | Supplier credit | Credit limits and payment days are set per supplier in Kulfa | Where are supplier balances kept today (ERP)? Should Kulfa import them nightly instead of recording payments? | Suppliers & balances |
| 18 | Goods receipt vs invoice | Stock enters at the receipt (order cost); the invoice adds the price (three-way match) | Do deliveries always come with an order? What tolerance applies to quantity and price differences? | `src/procurement.ts` (`RECEIPT_TOLERANCE`, `MATCH_TOLERANCE`) |
| 19 | Month-end close | One close for the whole company per period; reopen by the cost controller with a reason | Who signs off the close? Is a second approval needed to reopen? | Finance → Month-end close |
| 20 | Business type and targets | Template targets are starting points | Confirm the food-cost target per branch | Service & operations → Onboarding |
| 21 | Plan | Pilot plan limits (6 locations, 40 people, 2,000 invoices a month) | Expected volumes at go-live; which plan and price | `TENANT_PLAN` |
| 22 | MFA | Required for executive, cost controller, procurement and administrator | Does the identity provider already enforce MFA (and send `amr`)? | `REQUIRE_MFA_ROLES` |
