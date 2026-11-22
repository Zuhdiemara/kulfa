-- Platform: demo vs tenant sandboxes, pilot master data, and idempotency for integration hooks.
ALTER TABLE sandboxes ADD COLUMN kind TEXT NOT NULL DEFAULT 'demo';
CREATE TABLE tenant_master (tenant TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, rows INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (tenant, kind));
-- Every accepted hook delivery (POS lines, invoices) by its external id, so a retried delivery changes nothing.
CREATE TABLE hook_events (sb TEXT NOT NULL, source TEXT NOT NULL, external_id TEXT NOT NULL, received_at TEXT NOT NULL, ref TEXT, PRIMARY KEY (sb, source, external_id));
