-- Exact money persistence, optimistic versions, idempotent operation receipts, and a transactional outbox foundation.
-- Legacy REAL columns remain during the compatibility window; application reads prefer these integer columns.
ALTER TABLE invoices ADD COLUMN subtotal_halalas INTEGER;
ALTER TABLE invoices ADD COLUMN vat_halalas INTEGER;
ALTER TABLE invoices ADD COLUMN total_halalas INTEGER;
ALTER TABLE invoices ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
UPDATE invoices SET subtotal_halalas = ROUND(subtotal * 100), vat_halalas = ROUND(vat * 100), total_halalas = ROUND(total * 100);

ALTER TABLE invoice_lines ADD COLUMN unit_price_micros INTEGER;
ALTER TABLE invoice_lines ADD COLUMN line_total_halalas INTEGER;
UPDATE invoice_lines SET unit_price_micros = ROUND(unit_price * 1000000), line_total_halalas = ROUND(line_total * 100);

ALTER TABLE price_history ADD COLUMN price_base_micros INTEGER;
UPDATE price_history SET price_base_micros = ROUND(price_base * 1000000);

ALTER TABLE sales_lines ADD COLUMN gross_halalas INTEGER;
ALTER TABLE sales_lines ADD COLUMN discount_halalas INTEGER;
ALTER TABLE sales_lines ADD COLUMN vat_halalas INTEGER;
ALTER TABLE sales_lines ADD COLUMN net_halalas INTEGER;
UPDATE sales_lines SET gross_halalas = ROUND(gross * 100), discount_halalas = ROUND(discount * 100), vat_halalas = ROUND(vat * 100), net_halalas = ROUND(net * 100);

ALTER TABLE purchase_orders ADD COLUMN total_halalas INTEGER;
ALTER TABLE purchase_order_lines ADD COLUMN unit_cost_micros INTEGER;
UPDATE purchase_orders SET total_halalas = ROUND(total * 100);
UPDATE purchase_order_lines SET unit_cost_micros = ROUND(unit_cost * 1000000);

ALTER TABLE cost_run_lines ADD COLUMN unit_cost_micros INTEGER;
ALTER TABLE cost_run_lines ADD COLUMN actual_value_halalas INTEGER;
ALTER TABLE cost_run_lines ADD COLUMN theo_value_halalas INTEGER;
ALTER TABLE cost_run_lines ADD COLUMN waste_value_halalas INTEGER;

ALTER TABLE transfers ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE operation_receipts (
  sb TEXT NOT NULL, actor TEXT NOT NULL, operation TEXT NOT NULL, request_id TEXT NOT NULL,
  subject_id TEXT, status INTEGER NOT NULL, response TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (sb, actor, operation, request_id)
);

CREATE TABLE outbox_events (
  sb TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
  created_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT,
  delivered_at TEXT, last_error TEXT, PRIMARY KEY (sb, id)
);
CREATE INDEX outbox_pending ON outbox_events (delivered_at, next_attempt_at, created_at);
CREATE TABLE request_buckets (
  scope TEXT NOT NULL, bucket TEXT NOT NULL, calls INTEGER NOT NULL,
  PRIMARY KEY (scope, bucket)
);
CREATE INDEX invoices_status_created ON invoices (sb, status, created_at);
CREATE INDEX transfers_status_created ON transfers (sb, status, created_at);
CREATE INDEX tasks_status_day ON tasks (sb, status, day);
