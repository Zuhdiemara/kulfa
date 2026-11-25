# AI accuracy

Kulfa is AI-first with exact arithmetic: the cost engine measures (food cost, variance, stock), and AI does the work
that needs judgement — reading invoices, matching supplier wording to stock items, and diagnosing why costs are over.
Every AI output is checked by rules before anyone acts on it, and a person approves every posting.
This page records how accurate the AI is, how it was measured, and what the numbers do not show.

All data here is fictional. Models: Cloudflare Workers AI free tier — `@cf/meta/llama-3.3-70b-instruct-fp8-fast`
(text), `@cf/meta/llama-4-scout-17b-16e-instruct` (vision), `@cf/baai/bge-m3` (embeddings).

## Results

RESULTS_TABLE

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
