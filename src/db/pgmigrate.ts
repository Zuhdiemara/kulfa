// Applies the same migrations/*.sql files to PostgreSQL (assessment INF-1). The D1 files stay the single source of
// truth; this translates their SQLite forms: column types, rowid, and triggers (SQLite trigger bodies become
// PL/pgSQL trigger functions). Applied migrations are recorded in _kulfa_migrations, so a run is idempotent.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';

/** Splits a migration into statements; a CREATE TRIGGER … BEGIN … END; block is one statement. */
export function statements(sql: string): string[] {
  const out: string[] = []; let cur: string[] = [], inTrigger = false;
  for (const raw of sql.split('\n')) {
    const line = raw.replace(/--.*$/, '');
    if (!line.trim()) continue;
    cur.push(line);
    if (/^\s*CREATE\s+TRIGGER/i.test(line)) inTrigger = true;
    const end = inTrigger ? /\bEND;\s*$/i.test(line) : /;\s*$/.test(line);
    if (end) { out.push(cur.join('\n').trim()); cur = []; inTrigger = false; }
  }
  if (cur.join('').trim()) out.push(cur.join('\n').trim());
  return out;
}

/** One SQLite statement → the PostgreSQL statement(s) that do the same. */
export function translate(stmt: string): string[] {
  const trig = stmt.match(/^CREATE\s+TRIGGER\s+(\w+)\s+(BEFORE|AFTER)\s+(INSERT|UPDATE|DELETE)\s+ON\s+(\w+)\s*(?:WHEN\s+([\s\S]*?))?\s*BEGIN\s+([\s\S]*?)\s*END;?$/i);
  if (trig) {
    const [, name, when, ev, table, cond, body] = trig;
    const fn = `${name}_fn`, ret = ev.toUpperCase() === 'DELETE' ? 'OLD' : 'NEW';
    let plsql: string;
    const raise = body.match(/SELECT\s+RAISE\s*\(\s*ABORT\s*,\s*'([^']*)'\s*\)\s*;?/i);
    if (raise) plsql = `IF ${cond || 'TRUE'} THEN RAISE EXCEPTION '${raise[1]}'; END IF; RETURN ${ret};`;
    else {
      const qualified = body.trim().replace(/;?\s*$/, '').replace(/DO UPDATE SET (\w+) = (\w+) \+ 1/i, (_m, a, b) => `DO UPDATE SET ${a} = tenant_state.${b} + 1`);
      plsql = `${cond ? `IF ${cond} THEN ` : ''}${qualified};${cond ? ' END IF;' : ''} RETURN ${when.toUpperCase() === 'AFTER' ? 'NULL' : ret};`;
    }
    return [`CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $kulfa$ BEGIN ${plsql} END $kulfa$`,
      `CREATE TRIGGER ${name} ${when} ${ev} ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`];
  }
  let s = stmt.replace(/;\s*$/, '');
  if (/^CREATE\s+TABLE|^ALTER\s+TABLE/i.test(s)) s = s.replace(/\bINTEGER\b/g, 'BIGINT').replace(/\bREAL\b/g, 'DOUBLE PRECISION');
  s = s.replace(/\browid\b/g, 'ctid');
  return [s];
}

/** Applies every migration not applied yet, each in its own transaction. Returns the names applied. */
export async function migrate(pool: pg.Pool, dir: string): Promise<string[]> {
  await pool.query('CREATE TABLE IF NOT EXISTS _kulfa_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const done = new Set((await pool.query('SELECT name FROM _kulfa_migrations')).rows.map((r: any) => r.name));
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter((x) => /^\d+_.*\.sql$/.test(x)).sort()) {
    if (done.has(f)) continue;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      for (const st of statements(readFileSync(join(dir, f), 'utf8'))) for (const q of translate(st)) await c.query(q);
      await c.query('INSERT INTO _kulfa_migrations (name) VALUES ($1)', [f]);
      await c.query('COMMIT'); applied.push(f);
    } catch (e: any) { await c.query('ROLLBACK').catch(() => null); throw new Error(`${f}: ${e.message}`); }
    finally { c.release(); }
  }
  return applied;
}
export const migrationFiles = (dir: string) => readdirSync(dir).filter((x) => /^\d+_.*\.sql$/.test(x)).sort().map((f) => readFileSync(join(dir, f), 'utf8'));
