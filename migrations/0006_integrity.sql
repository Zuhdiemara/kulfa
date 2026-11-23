-- Integrity hardening (assessment C-2, C-4, C-6).
-- Rollback: DROP TABLE write_guards; DROP INDEX transfers_code_unique; DROP INDEX invoices_approved_unique;

-- Optimistic concurrency enforced inside the write transaction. A guard statement inserts ok = 0 when the stored
-- version is not the version the request read; the CHECK fails, and D1 rolls back the whole batch.
CREATE TABLE write_guards (ok INTEGER CONSTRAINT stale_version CHECK (ok = 1));

-- Receipt codes are unique per tenant. Older random 4-digit codes that collided are made unique first.
UPDATE transfers SET code = code || '-' || substr(id, 4, 4)
  WHERE rowid NOT IN (SELECT MIN(rowid) FROM transfers GROUP BY sb, code);
CREATE UNIQUE INDEX transfers_code_unique ON transfers (sb, code);

-- An approved supplier invoice number is unique per supplier and tenant (the app checks first; the database enforces).
CREATE UNIQUE INDEX invoices_approved_unique ON invoices (sb, supplier_id, invoice_no)
  WHERE status = 'approved' AND supplier_id IS NOT NULL AND invoice_no IS NOT NULL;
