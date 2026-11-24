// Applies the app's own invoice checks (src/invoice.ts validate) to the readings saved by invoices.mjs, offline and
// free: do the checks flag the readings that are wrong, before a person approves them?
//   node eval/ai-bench/invoice-checks.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { base } from '../../src/seed.ts';
import { buildInvoice, validate } from '../../src/invoice.ts';

const file = new URL('./results/invoices.json', import.meta.url);
const res = JSON.parse(readFileSync(file, 'utf8'));
const d = base('2026-11-24');
// Checks that point at a reading error (structural ones such as an unmapped line are left out: they fire on correct readings too).
const SIGNAL = new Set(['price_change', 'line_arithmetic', 'subtotal_mismatch', 'total_mismatch', 'vat_rate', 'old_date', 'future_date', 'missing_field', 'line_incomplete']);
let wrong = 0, caught = 0, rightFlagged = 0, right = 0;
for (const row of res.rows) {
  const checks = row.got ? validate(d, buildInvoice(d, row.got, { id: 'BENCH', location: 'WH', by: 'U-CC', at: '2026-11-24T10:00:00' })) : [];
  row.signals = [...new Set(checks.filter((c) => SIGNAL.has(c.code)).map((c) => c.code))];
  row.flagged = row.quality < 0.75 || row.signals.length > 0;
  const bad = row.right < row.fields;
  if (bad) { wrong++; if (row.flagged) caught++; } else { right++; if (row.flagged) rightFlagged++; }
  console.log(`${row.file}: ${row.right}/${row.fields}${bad ? ' WRONG' : ''} flags [${row.signals.join(' ')}] quality ${row.quality}${row.flagged ? ' → flagged' : ''}`);
}
res.summary.readings_with_errors = wrong;
res.summary.errors_flagged_before_approval = `${caught}/${wrong}`;
res.summary.correct_readings_flagged_anyway = `${rightFlagged}/${right}`;
writeFileSync(file, JSON.stringify(res, null, 1));
console.log(JSON.stringify({ readings_with_errors: wrong, errors_flagged_before_approval: `${caught}/${wrong}`, correct_readings_flagged_anyway: `${rightFlagged}/${right}` }));
