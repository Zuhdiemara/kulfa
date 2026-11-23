// PostgreSQL behind the same interface the app uses for Cloudflare D1 (assessment INF-1). With it, the identical
// code runs on Cloudflare (D1) for a low-cost pilot, or in a container with managed PostgreSQL in a Saudi region
// (OCI Riyadh, Google Cloud Dammam, or Azure / AWS when their Saudi regions are live). The app's SQL is a portable
// subset; the few SQLite forms it uses are translated here, and the migrations are translated by src/db/pgmigrate.ts.
import pg from 'pg';

// BIGINT and NUMERIC arrive as strings by default; the app expects numbers (sums of halalas stay far below 2^53).
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

export type PrimaryKeys = Record<string, string[]>;

/** SQLite → PostgreSQL for the statements the app issues (placeholders, INSERT OR IGNORE / REPLACE, scalar MAX). */
export function toPg(sql: string, pk: PrimaryKeys): string {
  let s = sql.trim().replace(/;\s*$/, '');
  const ins = s.match(/^INSERT\s+OR\s+(IGNORE|REPLACE)\s+INTO\s+(\w+)\s*\(([^)]*)\)/i);
  if (ins) {
    const [, mode, table, colList] = ins, cols = colList.split(',').map((c) => c.trim());
    s = s.replace(/^INSERT\s+OR\s+(IGNORE|REPLACE)\s+INTO/i, 'INSERT INTO');
    const key = pk[table];
    if (mode.toUpperCase() === 'IGNORE' || !key) s += ' ON CONFLICT DO NOTHING';
    else {
      const set = cols.filter((c) => !key.includes(c));
      s += set.length ? ` ON CONFLICT (${key.join(', ')}) DO UPDATE SET ${set.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}` : ' ON CONFLICT DO NOTHING';
    }
  }
  // In ON CONFLICT … DO UPDATE SET a = a + 1, PostgreSQL needs the right-hand column qualified with the table.
  const up = s.match(/^INSERT\s+INTO\s+(\w+)[\s\S]*?ON\s+CONFLICT\s*\([^)]*\)\s*DO\s+UPDATE\s+SET\s+([\s\S]*?)(\s+RETURNING\s+[\s\S]*)?$/i);
  if (up) {
    const [, table, sets, ret = ''] = up;
    const fixed = splitTop(sets).map((a) => {
      const m = a.match(/^\s*(\w+)\s*=\s*([\s\S]*)$/); if (!m) return a.trim();
      // Quoted literals are left alone; only bare column names on the right-hand side are qualified.
      const rhs = m[2].split(/('(?:[^']|'')*')/).map((part, k) => (k % 2 ? part : part.replace(/(?<![\w.])([a-z_][a-z0-9_]*)(?![\w(.])/gi, (w) => (/^(excluded|null|coalesce|greatest|least|case|when|then|else|end|and|or|not|true|false)$/i.test(w) ? w : `${table}.${w}`)))).join('');
      return `${m[1]} = ${rhs.trim()}`;
    }).join(', ');
    s = s.slice(0, s.length - sets.length - ret.length) + fixed + ret;
  }
  s = s.replace(/\bMAX\(\s*([\w.]+)\s*,\s*([\w.]+)\s*\)/g, 'GREATEST($1, $2)');
  let i = 0;
  return s.replace(/\?/g, () => `$${++i}`);
}
function splitTop(s: string): string[] {
  const out: string[] = []; let depth = 0, cur = '';
  for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch; }
  if (cur.trim()) out.push(cur);
  return out;
}

type Row = Record<string, unknown>;
interface Result<T = Row> { results: T[]; success: true; meta: { changes: number; duration: number; rows_read: number; rows_written: number } }
const result = <T>(r: pg.QueryResult, ms: number): Result<T> => ({ results: (r.rows || []) as T[], success: true, meta: { changes: r.rowCount ?? 0, duration: ms, rows_read: r.rows?.length ?? 0, rows_written: r.command === 'SELECT' ? 0 : r.rowCount ?? 0 } });
type Queryable = { query: (text: string, values?: unknown[]) => Promise<pg.QueryResult> };

class Stmt {
  db: PgD1; sql: string; params: unknown[];
  constructor(db: PgD1, sql: string, params: unknown[] = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...values: unknown[]) { return new Stmt(this.db, this.sql, values.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v))); }
  text() { return toPg(this.sql, this.db.pk); }
  async exec(q: Queryable) { const t = Date.now(); return result(await q.query(this.text(), this.params), Date.now() - t); }
  async all<T = Row>(): Promise<Result<T>> { return (await this.exec(this.db.pool)) as Result<T>; }
  async run<T = Row>(): Promise<Result<T>> { return this.all<T>(); }
  async first<T = Row>(col?: string): Promise<T | null> { const r = (await this.all<any>()).results[0]; return r == null ? null : col ? r[col] : r; }
  async raw<T = unknown[]>(): Promise<T[]> { return (await this.all<any>()).results.map((r) => Object.values(r)) as T[]; }
}

/** The record a version guard protects (table, company, id), or the company's period lock. Null for other statements. */
export function guardKey(sql: string, params: unknown[]): string | null {
  if (!/^\s*INSERT INTO write_guards/i.test(sql)) return null;
  const rec = sql.match(/FROM (\w+) WHERE sb = \? AND id = \?/i);
  if (rec) return `${rec[1]}:${params[0]}:${params[1]}`;
  if (/period_closes/i.test(sql)) return `period_closes:${params[0]}`;
  return `write_guards:${params[0]}`;
}

/** A D1Database-compatible client over a PostgreSQL pool. batch() is one transaction, exactly like D1. */
export class PgD1 {
  pool: pg.Pool; pk: PrimaryKeys;
  constructor(pool: pg.Pool, pk: PrimaryKeys) { this.pool = pool; this.pk = pk; }
  prepare(sql: string) { return new Stmt(this, sql); }
  async batch<T = Row>(stmts: Stmt[]): Promise<Result<T>[]> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const out: Result<T>[] = [];
      for (const s of stmts) {
        // D1 (SQLite) runs write batches one at a time, so a version guard sees the latest commit. PostgreSQL runs them
        // side by side: take a transaction lock on the guarded record first, so the guard reads after any other writer.
        const key = guardKey(s.sql, s.params);
        if (key) await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
        out.push((await s.exec(c)) as Result<T>);
      }
      await c.query('COMMIT');
      return out;
    } catch (e) { await c.query('ROLLBACK').catch(() => null); throw e; }
    finally { c.release(); }
  }
  async exec(sql: string) { await this.pool.query(sql); return { count: 1, duration: 0 }; }
  dump(): never { throw new Error('dump() is not available on PostgreSQL; use pg_dump.'); }
  withSession() { return this; }
}

/** Primary keys per table, read from the migrations (the same files D1 applies). */
export function primaryKeys(migrationSql: string[]): PrimaryKeys {
  const pk: PrimaryKeys = {};
  for (const sql of migrationSql) {
    for (const m of sql.matchAll(/CREATE TABLE (\w+)\s*\(([\s\S]*?)\);/g)) {
      const body = m[2], tbl = m[1], comp = body.match(/PRIMARY KEY\s*\(([^)]*)\)/i);
      if (comp) pk[tbl] = comp[1].split(',').map((x) => x.trim());
      else { const col = body.match(/(\w+)\s+\w+\s+PRIMARY KEY/i); if (col) pk[tbl] = [col[1]]; }
    }
    for (const m of sql.matchAll(/ALTER TABLE (\w+) RENAME TO (\w+)/g)) { pk[m[2]] = pk[m[1]]; delete pk[m[1]]; }
  }
  return pk;
}
