// The PostgreSQL path (INF-1): SQL and migration translation. The full suites also run against a real PostgreSQL in CI.
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { guardKey, primaryKeys, toPg } from '../src/db/pg.ts';
import { migrationFiles, statements, translate } from '../src/db/pgmigrate.ts';

const pk = primaryKeys(migrationFiles(fileURLToPath(new URL('../migrations/', import.meta.url))));

test('Primary keys are read from the migrations, including a rebuilt table', () => {
  assert.deepEqual(pk.invoices, ['sb', 'id']);
  assert.deepEqual(pk.purchase_orders, ['sb', 'id'], 'purchase_orders_new renamed');
  assert.deepEqual(pk.ai_usage, ['day']);
  assert.deepEqual(pk.settings, ['sb', 'key']);
});

test('Statements: placeholders, INSERT OR IGNORE / REPLACE, qualified upserts, scalar MAX', () => {
  assert.equal(toPg('SELECT * FROM t WHERE a = ? AND b = ?', pk), 'SELECT * FROM t WHERE a = $1 AND b = $2');
  assert.equal(toPg('INSERT OR IGNORE INTO price_history (sb, id) VALUES (?,?)', pk), 'INSERT INTO price_history (sb, id) VALUES ($1,$2) ON CONFLICT DO NOTHING');
  assert.equal(toPg('INSERT OR REPLACE INTO settings (sb, key, value) VALUES (?,?,?)', pk), 'INSERT INTO settings (sb, key, value) VALUES ($1,$2,$3) ON CONFLICT (sb, key) DO UPDATE SET value = EXCLUDED.value');
  assert.equal(toPg('INSERT INTO ai_usage (day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1 RETURNING calls', pk),
    'INSERT INTO ai_usage (day, calls) VALUES ($1, 1) ON CONFLICT(day) DO UPDATE SET calls = ai_usage.calls + 1 RETURNING calls');
  assert.match(toPg("INSERT INTO ai_calls (sb, day) VALUES (?,?) ON CONFLICT (sb, day) DO UPDATE SET estimated = MAX(estimated, excluded.estimated), note = 'x y'", pk), /estimated = GREATEST\(ai_calls\.estimated, excluded\.estimated\), note = 'x y'$/);
});

test('Migrations: types widened, rowid → ctid, triggers become PL/pgSQL functions', () => {
  assert.equal(translate('CREATE TABLE x (a INTEGER, b REAL, c TEXT);')[0], 'CREATE TABLE x (a BIGINT, b DOUBLE PRECISION, c TEXT)');
  assert.match(translate('UPDATE t SET c = 1 WHERE rowid NOT IN (SELECT MIN(rowid) FROM t GROUP BY sb);')[0], /ctid NOT IN \(SELECT MIN\(ctid\)/);
  const lock = translate("CREATE TRIGGER m_closed BEFORE INSERT ON stock_movements\n  WHEN EXISTS (SELECT 1 FROM period_closes WHERE sb = NEW.sb)\n  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;");
  assert.equal(lock.length, 2);
  assert.match(lock[0], /IF EXISTS \(SELECT 1 FROM period_closes WHERE sb = NEW\.sb\) THEN RAISE EXCEPTION 'period_closed'; END IF; RETURN NEW;/);
  assert.match(lock[1], /^CREATE TRIGGER m_closed BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION m_closed_fn\(\)$/);
  const bump = translate('CREATE TRIGGER t_bump_delete AFTER DELETE ON items BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;');
  assert.match(bump[0], /DO UPDATE SET data_version = tenant_state\.data_version \+ 1; RETURN NULL;/);
  const n = migrationFiles(fileURLToPath(new URL('../migrations/', import.meta.url))).flatMap((f) => statements(f)).length;
  assert.ok(n > 150, `${n} statements split`);
});

test('Version guards and the period lock take a per-record transaction lock on PostgreSQL', () => {
  assert.equal(guardKey('INSERT INTO write_guards (ok) SELECT 0 WHERE COALESCE((SELECT version FROM invoices WHERE sb = ? AND id = ?), 0) <> ?', ['SB-1', 'INV-1', 2]), 'invoices:SB-1:INV-1');
  assert.equal(guardKey("INSERT INTO write_guards (ok) SELECT 0 WHERE COALESCE((SELECT MAX(period_to) FROM period_closes WHERE sb = ? AND status = 'closed'), '') <> ?", ['SB-1', '']), 'period_closes:SB-1');
  assert.equal(guardKey('SELECT 1', []), null);
});
