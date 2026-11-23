-- Purchasing lifecycle, supplier master, payments and returns (assessment F-3, F-4, F-5).
-- Rollback: purchase_orders is rebuilt (SQLite cannot change a CHECK); to roll back, rebuild it with the 0001 definition
-- after setting new statuses back to 'approved'. DROP TABLE goods_receipts, goods_receipt_lines, supplier_payments,
-- supplier_returns, supplier_return_lines; the added columns are unused by older code.

-- 1. Purchase orders: draft → approved → sent → confirmed → partially_received → received → closed (or rejected / cancelled / declined).
CREATE TABLE purchase_orders_new (
  sb TEXT NOT NULL, id TEXT NOT NULL, supplier_id TEXT NOT NULL, location_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','approved','sent','confirmed','declined','partially_received','received','closed','rejected','cancelled')),
  total REAL NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT, total_halalas INTEGER,
  expected_date TEXT, sent_at TEXT, sent_by TEXT, confirmed_at TEXT, supplier_note TEXT, closed_at TEXT, closed_by TEXT, close_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (sb, id)
);
INSERT INTO purchase_orders_new (sb, id, supplier_id, location_id, status, total, created_by, created_at, approved_by, approved_at, total_halalas)
  SELECT sb, id, supplier_id, location_id, status, total, created_by, created_at, approved_by, approved_at, total_halalas FROM purchase_orders;
DROP TABLE purchase_orders;
ALTER TABLE purchase_orders_new RENAME TO purchase_orders;
CREATE INDEX purchase_orders_status ON purchase_orders (sb, status, created_at);
CREATE TRIGGER purchase_orders_bump_insert AFTER INSERT ON purchase_orders BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER purchase_orders_bump_update AFTER UPDATE ON purchase_orders BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER purchase_orders_bump_delete AFTER DELETE ON purchase_orders BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
ALTER TABLE purchase_order_lines ADD COLUMN qty_confirmed REAL;
ALTER TABLE purchase_order_lines ADD COLUMN qty_received REAL NOT NULL DEFAULT 0;

-- 2. Goods receipts against an order (stock is posted at the order's unit cost; the supplier invoice then matches 3 ways).
CREATE TABLE goods_receipts (
  sb TEXT NOT NULL, id TEXT NOT NULL, po_id TEXT NOT NULL, location_id TEXT NOT NULL, received_by TEXT NOT NULL, received_at TEXT NOT NULL, note TEXT,
  PRIMARY KEY (sb, id)
);
CREATE TABLE goods_receipt_lines (
  sb TEXT NOT NULL, grn_id TEXT NOT NULL, item_id TEXT NOT NULL, qty_received REAL NOT NULL, qty_damaged REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (sb, grn_id, item_id)
);
CREATE INDEX goods_receipts_po ON goods_receipts (sb, po_id);
CREATE TRIGGER goods_receipts_bump_insert AFTER INSERT ON goods_receipts BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER goods_receipts_bump_update AFTER UPDATE ON goods_receipts BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER goods_receipts_bump_delete AFTER DELETE ON goods_receipts BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
ALTER TABLE invoices ADD COLUMN po_id TEXT;

-- 3. Supplier master: terms, credit, contacts, tax and registration numbers.
ALTER TABLE suppliers ADD COLUMN payment_days INTEGER;
ALTER TABLE suppliers ADD COLUMN credit_limit_halalas INTEGER;
ALTER TABLE suppliers ADD COLUMN contact_name TEXT;
ALTER TABLE suppliers ADD COLUMN phone TEXT;
ALTER TABLE suppliers ADD COLUMN email TEXT;
ALTER TABLE suppliers ADD COLUMN vat_number TEXT;
ALTER TABLE suppliers ADD COLUMN cr_number TEXT;
ALTER TABLE suppliers ADD COLUMN direct INTEGER NOT NULL DEFAULT 0;
ALTER TABLE suppliers ADD COLUMN notes TEXT;
ALTER TABLE suppliers ADD COLUMN updated_by TEXT;
ALTER TABLE suppliers ADD COLUMN updated_at TEXT;
CREATE TRIGGER suppliers_bump_insert AFTER INSERT ON suppliers BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER suppliers_bump_update AFTER UPDATE ON suppliers BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER suppliers_bump_delete AFTER DELETE ON suppliers BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;

-- 4. Payments recorded from the ERP or bank (Kulfa never moves money; it keeps the balance the suppliers see).
CREATE TABLE supplier_payments (
  sb TEXT NOT NULL, id TEXT NOT NULL, supplier_id TEXT NOT NULL, amount_halalas INTEGER NOT NULL CHECK (amount_halalas > 0),
  paid_on TEXT NOT NULL, method TEXT NOT NULL, reference TEXT, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL,
  PRIMARY KEY (sb, id)
);
CREATE INDEX supplier_payments_supplier ON supplier_payments (sb, supplier_id, paid_on);
CREATE TRIGGER supplier_payments_bump_insert AFTER INSERT ON supplier_payments BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER supplier_payments_bump_update AFTER UPDATE ON supplier_payments BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER supplier_payments_bump_delete AFTER DELETE ON supplier_payments BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;

-- 5. Returns to suppliers: draft → approved (stock out) → credited (credit note recorded) or cancelled.
CREATE TABLE supplier_returns (
  sb TEXT NOT NULL, id TEXT NOT NULL, supplier_id TEXT NOT NULL, location_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','approved','credited','cancelled')), reason TEXT NOT NULL,
  invoice_id TEXT, total_halalas INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  approved_by TEXT, approved_at TEXT, credit_note_no TEXT, credit_halalas INTEGER, credited_by TEXT, credited_at TEXT,
  version INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (sb, id)
);
CREATE TABLE supplier_return_lines (
  sb TEXT NOT NULL, return_id TEXT NOT NULL, item_id TEXT NOT NULL, qty_base REAL NOT NULL CHECK (qty_base > 0), unit_cost REAL NOT NULL,
  PRIMARY KEY (sb, return_id, item_id)
);
CREATE TRIGGER supplier_returns_bump_insert AFTER INSERT ON supplier_returns BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER supplier_returns_bump_update AFTER UPDATE ON supplier_returns BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (NEW.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
CREATE TRIGGER supplier_returns_bump_delete AFTER DELETE ON supplier_returns BEGIN INSERT INTO tenant_state (sb, data_version) VALUES (OLD.sb, 1) ON CONFLICT (sb) DO UPDATE SET data_version = data_version + 1; END;
