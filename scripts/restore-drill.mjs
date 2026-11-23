// Backup and restore drill (assessment S-6): takes a backup, restores it into a scratch database, and proves the copy is
// complete and usable: row counts of every table, the financial control totals, and the app's own engine on the copy.
// It also measures how long the restore takes (the recovery-time figure for the runbook).
//
//   PostgreSQL:  SOURCE_URL=postgres://…/kulfa  SCRATCH_URL=postgres://…/kulfa_restore  node scripts/restore-drill.mjs
// The scratch database is emptied first; never point SCRATCH_URL at a database you need.
// For D1 the same drill runs with `wrangler d1 export` / `wrangler d1 execute --file` (docs/RUNBOOK.md → Restore drill).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PgD1, primaryKeys } from '../src/db/pg.ts';
import { migrationFiles } from '../src/db/pgmigrate.ts';
import { load, readMaster } from '../src/store.ts';
import { tenantBase } from '../src/tenant.ts';
import { groupRun } from '../src/cost.ts';

const SOURCE = process.env.SOURCE_URL, SCRATCH = process.env.SCRATCH_URL, BIN = process.env.PG_BIN || '';
if (!SOURCE || !SCRATCH || SOURCE === SCRATCH) { console.error('Set SOURCE_URL and a different SCRATCH_URL.'); process.exit(2); }
const tool = (n) => (BIN ? join(BIN, n) : n);
const dir = mkdtempSync(join(tmpdir(), 'kulfa-drill-')), dump = join(dir, 'kulfa.dump');
const t0 = performance.now();
execFileSync(tool('pg_dump'), ['--format=custom', '--no-owner', '--file', dump, SOURCE], { stdio: 'inherit' });
const tBackup = performance.now();
const scratch = new pg.Pool({ connectionString: SCRATCH });
await scratch.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
execFileSync(tool('pg_restore'), ['--no-owner', '--dbname', SCRATCH, dump], { stdio: 'inherit' });
const tRestore = performance.now();

const source = new pg.Pool({ connectionString: SOURCE });
const tables = (await source.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1")).rows.map((r) => r.table_name);
const counts = [];
for (const t of tables) {
  const a = Number((await source.query(`SELECT COUNT(*) AS n FROM "${t}"`)).rows[0].n), b = Number((await scratch.query(`SELECT COUNT(*) AS n FROM "${t}"`)).rows[0].n);
  counts.push({ table: t, source: a, restored: b, ok: a === b });
}
// Control totals: what finance would check after a restore.
const control = async (p) => (await p.query(`SELECT (SELECT COALESCE(SUM(qty_base), 0) FROM stock_movements) AS stock_qty, (SELECT COALESCE(SUM(total_halalas), 0) FROM invoices WHERE status = 'approved') AS approved_halalas,
  (SELECT COALESCE(SUM(net_halalas), 0) FROM sales_lines) AS sales_halalas, (SELECT COUNT(*) FROM audit_events) AS audit_events`)).rows[0];
const [cs, cr] = [await control(source), await control(scratch)];
const totalsOk = Object.keys(cs).every((k) => Number(cs[k]) === Number(cr[k]));
// The engine on the restored copy: the company's group cost run must equal the source's.
const pk = primaryKeys(migrationFiles(fileURLToPath(new URL('../migrations/', import.meta.url))));
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), id = process.env.TENANT_ID || 'SB-0000000001';
const run = async (p) => { const db = new PgD1(p, pk); const d = await load(db, { id, today }, tenantBase(await readMaster(db, id), today)); return d.locations.length ? groupRun(d) : null; };
const [gs, gr] = [await run(source), await run(scratch)];
const engineOk = JSON.stringify(gs?.runs.map((r) => r.totals)) === JSON.stringify(gr?.runs.map((r) => r.totals));
await source.end(); await scratch.end(); rmSync(dir, { recursive: true, force: true });

const report = { at: new Date().toISOString(), backup_s: Math.round((tBackup - t0) / 100) / 10, restore_s: Math.round((tRestore - tBackup) / 100) / 10, tables: counts.length,
  tables_ok: counts.every((c) => c.ok), rows: counts.reduce((a, c) => a + c.source, 0), control_totals: { source: cs, restored: cr, ok: totalsOk }, engine_ok: engineOk, mismatches: counts.filter((c) => !c.ok) };
console.log(`Backup ${report.backup_s} s, restore ${report.restore_s} s; ${report.tables} tables, ${report.rows.toLocaleString('en')} rows; counts ${report.tables_ok ? 'match' : 'DIFFER'}; control totals ${totalsOk ? 'match' : 'DIFFER'}; engine on the copy ${engineOk ? 'matches' : 'DIFFERS'}`);
mkdirSync(new URL('../eval/results/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../eval/results/restore-drill-${report.at.slice(0, 10)}.json`, import.meta.url), JSON.stringify(report, null, 2));
process.exit(report.tables_ok && totalsOk && engineOk ? 0 : 1);
