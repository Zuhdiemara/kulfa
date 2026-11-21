-- Kulfa demo schema. Every row belongs to a sandbox (sb): each visitor gets a private copy of the fictional dataset.
-- Stock movements, documents, approvals and audit events are append-only: corrections are reversals, never updates.

CREATE TABLE sandboxes (id TEXT PRIMARY KEY, today TEXT NOT NULL, created_utc TEXT NOT NULL);

CREATE TABLE locations (sb TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('warehouse','kitchen','branch')),
  name_en TEXT NOT NULL, name_ar TEXT NOT NULL, PRIMARY KEY (sb, id));

CREATE TABLE users (sb TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, locations TEXT NOT NULL, PRIMARY KEY (sb, id));

CREATE TABLE suppliers (sb TEXT NOT NULL, id TEXT NOT NULL, name_en TEXT NOT NULL, name_ar TEXT NOT NULL,
  terms TEXT NOT NULL CHECK (terms IN ('credit','cash')), lead_days INTEGER NOT NULL, vat_registered INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (sb, id));

CREATE TABLE items (sb TEXT NOT NULL, id TEXT NOT NULL, name_en TEXT NOT NULL, name_ar TEXT NOT NULL, category TEXT NOT NULL,
  base_unit TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'raw' CHECK (kind IN ('raw','prep')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','merged','discontinued')), merged_into TEXT,
  pack_size REAL NOT NULL DEFAULT 1, moq REAL NOT NULL DEFAULT 0, shelf_days INTEGER, default_supplier TEXT,
  effective_to TEXT, PRIMARY KEY (sb, id));

CREATE TABLE supplier_items (sb TEXT NOT NULL, id TEXT NOT NULL, supplier_id TEXT NOT NULL, item_id TEXT,
  source_desc TEXT NOT NULL, source_sku TEXT, unit TEXT NOT NULL, factor REAL NOT NULL, mapped_by TEXT, mapped_at TEXT,
  PRIMARY KEY (sb, id));
CREATE INDEX supplier_items_desc ON supplier_items (sb, supplier_id, source_desc);

CREATE TABLE merge_proposals (sb TEXT NOT NULL, id TEXT NOT NULL, keep_id TEXT NOT NULL, drop_id TEXT NOT NULL, score REAL NOT NULL,
  evidence TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','rejected','reversed')),
  decided_by TEXT, decided_at TEXT, PRIMARY KEY (sb, id));

CREATE TABLE price_history (sb TEXT NOT NULL, id TEXT NOT NULL, item_id TEXT NOT NULL, supplier_id TEXT NOT NULL,
  price_base REAL NOT NULL, qty_base REAL NOT NULL, effective TEXT NOT NULL, invoice_id TEXT, PRIMARY KEY (sb, id));
CREATE INDEX price_history_item ON price_history (sb, item_id, effective);

CREATE TABLE menu_items (sb TEXT NOT NULL, id TEXT NOT NULL, name_en TEXT NOT NULL, name_ar TEXT NOT NULL, price REAL NOT NULL,
  category TEXT NOT NULL, PRIMARY KEY (sb, id));

CREATE TABLE recipes (sb TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('menu','prep','event')),
  menu_item_id TEXT, output_item_id TEXT, name_en TEXT NOT NULL, PRIMARY KEY (sb, id));
CREATE TABLE recipe_versions (sb TEXT NOT NULL, id TEXT NOT NULL, recipe_id TEXT NOT NULL, version INTEGER NOT NULL,
  effective_from TEXT NOT NULL, effective_to TEXT, yield_pct REAL NOT NULL DEFAULT 100, output_qty REAL NOT NULL DEFAULT 1,
  approved_by TEXT, note TEXT, PRIMARY KEY (sb, id));
CREATE TABLE recipe_lines (sb TEXT NOT NULL, version_id TEXT NOT NULL, item_id TEXT NOT NULL, qty_base REAL NOT NULL,
  PRIMARY KEY (sb, version_id, item_id));

CREATE TABLE documents (sb TEXT NOT NULL, id TEXT NOT NULL, hash TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
  size INTEGER NOT NULL, data TEXT, sample TEXT, uploaded_by TEXT NOT NULL, uploaded_at TEXT NOT NULL, PRIMARY KEY (sb, id));

CREATE TABLE invoices (sb TEXT NOT NULL, id TEXT NOT NULL, document_id TEXT, supplier_id TEXT, supplier_raw TEXT,
  invoice_no TEXT, invoice_date TEXT, location_id TEXT NOT NULL, subtotal REAL, vat REAL, total REAL,
  status TEXT NOT NULL CHECK (status IN ('review','approved','rejected')), confidence REAL, flags TEXT NOT NULL DEFAULT '[]',
  extraction TEXT, doc_hash TEXT, adapter TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT,
  PRIMARY KEY (sb, id));
CREATE INDEX invoices_no ON invoices (sb, supplier_id, invoice_no);
CREATE TABLE invoice_lines (sb TEXT NOT NULL, invoice_id TEXT NOT NULL, line_no INTEGER NOT NULL, source_desc TEXT,
  qty REAL, unit TEXT, unit_price REAL, line_total REAL, item_id TEXT, factor REAL, confidence REAL, match_score REAL,
  flags TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (sb, invoice_id, line_no));
CREATE TABLE review_actions (sb TEXT NOT NULL, id TEXT NOT NULL, invoice_id TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
  field TEXT, before TEXT, after TEXT, at TEXT NOT NULL, PRIMARY KEY (sb, id));

CREATE TABLE transfers (sb TEXT NOT NULL, id TEXT NOT NULL, code TEXT NOT NULL, from_loc TEXT NOT NULL, to_loc TEXT NOT NULL,
  status TEXT NOT NULL, requested_by TEXT, approved_by TEXT, allocated_by TEXT, dispatched_by TEXT, received_by TEXT,
  created_at TEXT NOT NULL, dispatched_at TEXT, received_at TEXT, sla_due TEXT, urgent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (sb, id));
CREATE TABLE transfer_lines (sb TEXT NOT NULL, transfer_id TEXT NOT NULL, item_id TEXT NOT NULL, qty_requested REAL NOT NULL,
  qty_allocated REAL NOT NULL DEFAULT 0, qty_dispatched REAL NOT NULL DEFAULT 0, qty_received REAL NOT NULL DEFAULT 0,
  qty_damaged REAL NOT NULL DEFAULT 0, note TEXT, PRIMARY KEY (sb, transfer_id, item_id));

CREATE TABLE stock_movements (sb TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, item_id TEXT NOT NULL, qty_base REAL NOT NULL,
  from_loc TEXT, to_loc TEXT, unit_cost REAL, event_at TEXT NOT NULL, recorded_at TEXT NOT NULL, ref_type TEXT, ref_id TEXT,
  actor TEXT NOT NULL, approved_by TEXT, idem_key TEXT NOT NULL, reverses TEXT, PRIMARY KEY (sb, id));
CREATE UNIQUE INDEX stock_movements_idem ON stock_movements (sb, idem_key);
CREATE INDEX stock_movements_item ON stock_movements (sb, item_id, event_at);

CREATE TABLE stock_counts (sb TEXT NOT NULL, id TEXT NOT NULL, location_id TEXT NOT NULL, count_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opening','closing','spot')), status TEXT NOT NULL, counted_by TEXT, approved_by TEXT, PRIMARY KEY (sb, id));
CREATE TABLE stock_count_lines (sb TEXT NOT NULL, count_id TEXT NOT NULL, item_id TEXT NOT NULL, qty_base REAL NOT NULL,
  PRIMARY KEY (sb, count_id, item_id));

CREATE TABLE pos_imports (sb TEXT NOT NULL, id TEXT NOT NULL, source TEXT NOT NULL, period_from TEXT NOT NULL, period_to TEXT NOT NULL,
  rows INTEGER NOT NULL, imported_by TEXT NOT NULL, imported_at TEXT NOT NULL, PRIMARY KEY (sb, id));
CREATE TABLE sales_lines (sb TEXT NOT NULL, import_id TEXT NOT NULL, location_id TEXT NOT NULL, sale_date TEXT NOT NULL,
  menu_item_id TEXT NOT NULL, qty REAL NOT NULL, gross REAL NOT NULL, discount REAL NOT NULL DEFAULT 0, vat REAL NOT NULL DEFAULT 0,
  net REAL NOT NULL, flag TEXT NOT NULL DEFAULT 'normal', PRIMARY KEY (sb, location_id, sale_date, menu_item_id, flag));

CREATE TABLE production_batches (sb TEXT NOT NULL, id TEXT NOT NULL, recipe_id TEXT NOT NULL, location_id TEXT NOT NULL,
  batch_date TEXT NOT NULL, planned_qty REAL NOT NULL, output_qty REAL NOT NULL, status TEXT NOT NULL, recorded_by TEXT NOT NULL,
  PRIMARY KEY (sb, id));
CREATE TABLE waste_events (sb TEXT NOT NULL, id TEXT NOT NULL, location_id TEXT NOT NULL, item_id TEXT NOT NULL, qty_base REAL NOT NULL,
  reason TEXT NOT NULL, at TEXT NOT NULL, recorded_by TEXT NOT NULL, PRIMARY KEY (sb, id));

CREATE TABLE cost_runs (sb TEXT NOT NULL, id TEXT NOT NULL, location_id TEXT NOT NULL, period_from TEXT NOT NULL, period_to TEXT NOT NULL,
  method TEXT NOT NULL, engine_version TEXT NOT NULL, policy TEXT NOT NULL, summary TEXT NOT NULL, created_by TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY (sb, id));
CREATE TABLE cost_run_lines (sb TEXT NOT NULL, run_id TEXT NOT NULL, item_id TEXT NOT NULL, actual_qty REAL, theo_qty REAL,
  unit_cost REAL, actual_value REAL, theo_value REAL, waste_value REAL, PRIMARY KEY (sb, run_id, item_id));

CREATE TABLE purchase_orders (sb TEXT NOT NULL, id TEXT NOT NULL, supplier_id TEXT NOT NULL, location_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','approved','rejected','cancelled')), total REAL NOT NULL, created_by TEXT NOT NULL,
  created_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT, PRIMARY KEY (sb, id));
CREATE TABLE purchase_order_lines (sb TEXT NOT NULL, po_id TEXT NOT NULL, item_id TEXT NOT NULL, qty_base REAL NOT NULL,
  unit_cost REAL NOT NULL, PRIMARY KEY (sb, po_id, item_id));
CREATE TABLE recommendations (sb TEXT NOT NULL, id TEXT NOT NULL, location_id TEXT NOT NULL, supplier_id TEXT NOT NULL, item_id TEXT NOT NULL,
  qty_base REAL NOT NULL, unit_cost REAL NOT NULL, detail TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
  po_id TEXT, PRIMARY KEY (sb, id));

CREATE TABLE alerts (sb TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, location_id TEXT, item_id TEXT, severity TEXT NOT NULL,
  detail TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', at TEXT NOT NULL, PRIMARY KEY (sb, id));

CREATE TABLE settings (sb TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (sb, key));

CREATE TABLE agent_runs (sb TEXT NOT NULL, id TEXT NOT NULL, actor TEXT NOT NULL, question TEXT NOT NULL, tools TEXT NOT NULL,
  model TEXT, ms INTEGER, at TEXT NOT NULL, PRIMARY KEY (sb, id));
CREATE TABLE audit_events (sb TEXT NOT NULL, id TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL,
  subject_type TEXT, subject_id TEXT, detail TEXT, at TEXT NOT NULL, PRIMARY KEY (sb, id));
CREATE INDEX audit_at ON audit_events (sb, at);

CREATE TABLE ai_usage (day TEXT PRIMARY KEY, calls INTEGER NOT NULL);
