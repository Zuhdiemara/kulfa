# Real invoices for the reading evaluation

Put anonymised supplier invoices here as `<name>.png` or `<name>.jpg`, each with a `<name>.json` holding the true values:

```json
{ "supplier_name": "Wadi Dairy", "invoice_no": "INV-778", "invoice_date": "2026-11-20", "subtotal": 384, "vat": 57.6, "total": 441.6,
  "lines": [ { "desc": "CHEDDAR SLICES 1KG", "qty": 10, "unit_price": 38.4, "line_total": 384 } ] }
```

Leave a field out when it cannot be read on the paper either; it is then not scored.

These files are ignored by git. Never commit client documents. Run `node eval/invoice-eval.mjs --mode live --chains "groq|anthropic"`
with the provider keys in the environment, and keep the result file from `eval/invoices/results/` with the go-live record.
