-- Month-end close and period lock (assessment F-1, F-2, B-1, B-7).
-- Rollback: DROP TRIGGER for each *_closed / *_bump trigger; DROP TABLE period_closes, period_snapshots, tenant_state, read_cache.

-- A close covers every location of the company for a date range. Closed rows lock the dates; a reopen keeps the row (audited).
CREATE TABLE period_closes (
  sb TEXT NOT NULL, id TEXT NOT NULL, period_from TEXT NOT NULL, period_to TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('closed', 'reopened')),
  closed_by TEXT NOT NULL, closed_at TEXT NOT NULL, note TEXT, warnings TEXT,
  reopened_by TEXT, reopened_at TEXT, reopen_reason TEXT, version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (sb, id)
);
CREATE INDEX period_closes_lock ON period_closes (sb, status, period_to);
-- Stock positions and the final cost run per location at the close (JSON, written in the same transaction as the close).
CREATE TABLE period_snapshots (
  sb TEXT NOT NULL, close_id TEXT NOT NULL, location_id TEXT NOT NULL, positions TEXT NOT NULL, cost_run TEXT,
  PRIMARY KEY (sb, close_id, location_id)
);

-- The lock, enforced by the database for every path (screens, hooks, imports): nothing can be dated inside a closed period.

CREATE TRIGGER stock_movements_closed BEFORE INSERT ON stock_movements
  WHEN EXISTS (SELECT 1 FROM period_closes WHERE sb = NEW.sb AND status = 'closed' AND substr(NEW.event_at, 1, 10) BETWEEN period_from AND period_to)
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER sales_lines_closed BEFORE INSERT ON sales_lines
  WHEN EXISTS (SELECT 1 FROM period_closes WHERE sb = NEW.sb AND status = 'closed' AND NEW.sale_date BETWEEN period_from AND period_to)
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER waste_events_closed BEFORE INSERT ON waste_events
  WHEN EXISTS (SELECT 1 FROM period_closes WHERE sb = NEW.sb AND status = 'closed' AND substr(NEW.at, 1, 10) BETWEEN period_from AND period_to)
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER production_batches_closed BEFORE INSERT ON production_batches
  WHEN EXISTS (SELECT 1 FROM period_closes WHERE sb = NEW.sb AND status = 'closed' AND NEW.batch_date BETWEEN period_from AND period_to)
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;
CREATE TRIGGER stock_counts_closed BEFORE INSERT ON stock_counts
  WHEN EXISTS (SELECT 1 FROM period_closes WHERE sb = NEW.sb AND status = 'closed' AND substr(NEW.count_date, 1, 10) BETWEEN period_from AND period_to)
  BEGIN SELECT RAISE(ABORT, 'period_closed'); END;

-- A per-company data version, bumped by every write; cached read models are valid only for the version they were built on.
CREATE TABLE tenant_state (sb TEXT PRIMARY KEY, data_version INTEGER NOT NULL DEFAULT 0);
CREATE TABLE read_cache (
  sb TEXT NOT NULL, key TEXT NOT NULL, data_version INTEGER NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (sb, key)
);
CREATE TRIGGER audit_events_bump_insert AFTER INSERT ON audit_events BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER audit_events_bump_update AFTER UPDATE ON audit_events BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER audit_events_bump_delete AFTER DELETE ON audit_events BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER stock_movements_bump_insert AFTER INSERT ON stock_movements BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER stock_movements_bump_update AFTER UPDATE ON stock_movements BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER stock_movements_bump_delete AFTER DELETE ON stock_movements BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER sales_lines_bump_insert AFTER INSERT ON sales_lines BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER sales_lines_bump_update AFTER UPDATE ON sales_lines BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER sales_lines_bump_delete AFTER DELETE ON sales_lines BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER invoices_bump_insert AFTER INSERT ON invoices BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER invoices_bump_update AFTER UPDATE ON invoices BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER invoices_bump_delete AFTER DELETE ON invoices BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER transfers_bump_insert AFTER INSERT ON transfers BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER transfers_bump_update AFTER UPDATE ON transfers BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER transfers_bump_delete AFTER DELETE ON transfers BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER settings_bump_insert AFTER INSERT ON settings BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER settings_bump_update AFTER UPDATE ON settings BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER settings_bump_delete AFTER DELETE ON settings BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER tasks_bump_insert AFTER INSERT ON tasks BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER tasks_bump_update AFTER UPDATE ON tasks BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER tasks_bump_delete AFTER DELETE ON tasks BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER purchase_orders_bump_insert AFTER INSERT ON purchase_orders BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER purchase_orders_bump_update AFTER UPDATE ON purchase_orders BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER purchase_orders_bump_delete AFTER DELETE ON purchase_orders BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER waste_events_bump_insert AFTER INSERT ON waste_events BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER waste_events_bump_update AFTER UPDATE ON waste_events BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER waste_events_bump_delete AFTER DELETE ON waste_events BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER production_batches_bump_insert AFTER INSERT ON production_batches BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER production_batches_bump_update AFTER UPDATE ON production_batches BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER production_batches_bump_delete AFTER DELETE ON production_batches BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER recipes_bump_insert AFTER INSERT ON recipes BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER recipes_bump_update AFTER UPDATE ON recipes BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER recipes_bump_delete AFTER DELETE ON recipes BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER recipe_versions_bump_insert AFTER INSERT ON recipe_versions BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER recipe_versions_bump_update AFTER UPDATE ON recipe_versions BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER recipe_versions_bump_delete AFTER DELETE ON recipe_versions BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER items_bump_insert AFTER INSERT ON items BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER items_bump_update AFTER UPDATE ON items BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER items_bump_delete AFTER DELETE ON items BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER supplier_items_bump_insert AFTER INSERT ON supplier_items BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER supplier_items_bump_update AFTER UPDATE ON supplier_items BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER supplier_items_bump_delete AFTER DELETE ON supplier_items BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER tenant_master_bump_insert AFTER INSERT ON tenant_master BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.tenant, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER tenant_master_bump_update AFTER UPDATE ON tenant_master BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.tenant, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER tenant_master_bump_delete AFTER DELETE ON tenant_master BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.tenant, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER stock_counts_bump_insert AFTER INSERT ON stock_counts BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER stock_counts_bump_update AFTER UPDATE ON stock_counts BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER stock_counts_bump_delete AFTER DELETE ON stock_counts BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER period_closes_bump_insert AFTER INSERT ON period_closes BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER period_closes_bump_update AFTER UPDATE ON period_closes BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER period_closes_bump_delete AFTER DELETE ON period_closes BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;

CREATE INDEX sales_lines_date ON sales_lines (sb, sale_date);
CREATE INDEX stock_movements_event ON stock_movements (sb, event_at);
CREATE INDEX waste_events_at ON waste_events (sb, at);
CREATE INDEX invoices_date ON invoices (sb, invoice_date);

