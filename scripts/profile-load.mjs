// Profiles one company's request path on PostgreSQL: data load, then the main computations (for performance work).
// Usage: DATABASE_URL=postgres://… node scripts/profile-load.mjs [tenant-id]
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { PgD1, primaryKeys } from '../src/db/pg.ts';
import { migrationFiles } from '../src/db/pgmigrate.ts';
import { load, readMaster } from '../src/store.ts';
import { tenantBase } from '../src/tenant.ts';
import { groupRun, costRun } from '../src/cost.ts';
import { positions } from '../src/ledger.ts';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const db = new PgD1(pool, primaryKeys(migrationFiles(fileURLToPath(new URL('../migrations/', import.meta.url)))));
const id = process.argv[2] || 'TENANT', today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const time = async (label, fn) => { const t = performance.now(); const r = await fn(); console.log(label.padEnd(26), Math.round(performance.now() - t), 'ms'); return r; };
const master = await time('read master', () => readMaster(db, id));
const base = await time('tenant base', () => tenantBase(master, today));
const d = await time('load (database)', () => load(db, { id, today }, base));
console.log('rows: sales', d.sales.length, 'movements', d.movements.length, 'locations', d.locations.length, 'recipes', d.recipes.length);
await time('costRun one branch', () => costRun(d, d.locations.find((l) => l.kind === 'branch').id));
await time('groupRun (all)', () => groupRun(d));
await time('positions', () => positions(d));
await pool.end();
