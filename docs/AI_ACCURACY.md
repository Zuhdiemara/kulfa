# AI accuracy

Kulfa is AI-first with exact arithmetic: the cost engine measures (food cost, variance, stock), and AI does the work
that needs judgement — reading invoices, matching supplier wording to stock items, and diagnosing why costs are over.
Every AI output is checked by rules before anyone acts on it, and a person approves every posting.
This page records how accurate the AI is, how it was measured, and what the numbers do not show.

All data here is fictional. Free-tier models were used: Groq `openai/gpt-oss-120b` (diagnosis, test set) and
`qwen/qwen3.8-27b` (invoice vision); Cloudflare Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (development set
and item matching) with `@cf/baai/bge-m3` embeddings. Runs of 24–25 November 2026.

## Results

| Task | AI | Rules (same cases) | Cases |
| --- | --- | --- | --- |
| Root cause: planted causes found | **91.2%** | 76.5% | 40 held-out (test set) |
| Root cause: right cause and right item | **84.3%** | 54.9% | same |
| Root cause: claims that were planted (precision) | **100%** | 64.5% | same |
| Root cause: top-ranked cause correct | **100%** | 80% | same |
| Item matching: right item or right "not in catalogue" | **96.7%**, no wrong picks | 53.3% (embeddings alone 51.7%) | 60 hand-labelled |
| Invoice reading: fields right | **93.6%** | — | 20 generated images |
| — printed English / printed Arabic | 98.8% / 98.5% | — | 5 + 5 |
| — handwritten English / handwritten Arabic | 100% / 78.2% | — | 5 + 5 |
| Invoice reading: wrong and confident | 6.4% of fields (21.8% in handwritten Arabic, 0–1.5% in the others) | — | same |

Development set (cases 0–19, Workers AI Llama 3.3 70B): 85% of causes found, 89% precision, against rules 67% / 57%.

Rerun of the same 40 test cases on 25 November after two changes (a larger output allowance, because the reasoning model sometimes ran out of room and returned nothing, and a check-wording rule): 97.1% of causes found, 93.1% with the right item, 100% precision. Because the test set had then been run once before, the first-run figures above remain the ones quoted.

**What the misses were.** Diagnosis: every missed cause was a supplier price rise whose effect on food cost was tiny
(0.02 points for milk or flour); the model judged it immaterial. In the full system price rises are never missed:
the rules raise a price alert on every invoice above the threshold. Invoices: of 7 readings with an error, 4 were
names only (two caught because the supplier did not match, item names go through AI matching), 1 was an invoice
number, and 2 had wrong amounts, both handwritten Arabic; the price-history check flagged one, the other was
internally consistent and passed every check. That is why every invoice needs a second person's approval with the
photo shown beside the fields, and why handwritten Arabic should go to a stronger vision model (escalation is built in:
`VISION_STRONG_CHAIN`) and be re-measured on the client's own invoices before it is trusted.

## How it was measured

**Root-cause diagnosis** (`eval/ai-bench/diagnose.mjs`). A generator (`src/bench.ts`) builds a fictional company per
case and plants two or three problems at one branch, drawn at random from seven causes: over-use at one branch,
a wrong recipe (over-use at every branch), a supplier price rise, mozzarella stocked under a duplicate code, event
dishes sold without a recipe, a short delivery from the kitchen, and one cashier with excess voids. The planted
causes are the answer key. The AI and the rules investigator see the same data and are scored the same way:
*recall* = planted causes found; *with item* = also naming the right item; *precision* = claims that were planted;
*top answer* = the first-ranked cause was planted. Cases 0–19 were used while building (the development set);
cases 100–139 were never used for any change (the test set). Only test-set figures are quoted.

**Item matching** (`eval/ai-bench/match.mjs`). 60 supplier descriptions the system has never seen, written and
labelled by hand: English abbreviations and typos, Arabic, Gulf and Levantine words (بندورة, خبز شراك, طحين),
pack sizes, and 6 products that are not in the catalogue (the right answer is "none"). Written before any tuning.

**Invoice reading** (`eval/ai-bench/invoices.mjs`). 20 generated invoice images with known answers
(`make-invoices.mjs`): printed English, printed Arabic, handwritten English, handwritten Arabic (Ruqaa style, some
with Arabic-Indic digits), half with photo effects (tilt, blur, stamp, grey background). Every field is scored:
right; empty (safe: a person fills it); wrong but flagged (confidence under 0.8); wrong and confident (dangerous).
`invoice-checks.mjs` then applies the app's own checks (price history, arithmetic, VAT, dates, supplier) to see
whether each wrong reading is flagged before approval.

## What the numbers do not show

- Generated cases are cleaner than a real restaurant. Real data has several overlapping problems, missing counts
  and noise; expect lower figures, which is why the pilot measures accuracy on the client's own records first.
- Generated invoices are not real supplier invoices. The invoice figure must be re-measured on a labelled sample
  of the client's anonymised invoices before AI reading is switched on (the harness is ready).
- These are small samples (40, 60 and 20 cases); a few cases move a percentage by several points.
- The free models were used. Production would use an approved enterprise model chosen by these same tests.

## Rerun

Local server with AI and `BENCH=1` (launch config `kulfa-ai`, port 8831), then:

```
node eval/ai-bench/diagnose.mjs http://127.0.0.1:8831 40 100 test
node eval/ai-bench/match.mjs http://127.0.0.1:8831
node eval/ai-bench/invoices.mjs http://127.0.0.1:8831 && node eval/ai-bench/invoice-checks.mjs
```

The free Workers AI allowance is 10,000 units a day (reset 00:00 UTC): 40 diagnosis cases use about 3,600 and 20
invoices about 2,000. Results are saved in `eval/ai-bench/results/`.
