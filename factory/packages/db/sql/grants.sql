-- LOCAL-06 (A-02, doc 25, doc 26 §3/§8): least privilege per database, applied by the schema owner after every migrate.
-- The web app may read the Priority mirror but never write it; only the integration worker writes the mirror.
-- Idempotent: every run starts from no table privileges, then grants exactly what each role needs.
GRANT USAGE ON SCHEMA public TO yc_web, yc_integration;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM yc_web, yc_integration;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO yc_web, yc_integration;

-- Web: its own tables in full, the mirror read-only.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO yc_web;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON orders, order_lines, work_orders, shipments, invoices, items FROM yc_web;
-- Customers: a lead conversion creates a local customer, but the Priority link and synced fields belong to the
-- integration (doc 25). Column grants leave out priority_customer_id, city, payload_hash and last_synced_at.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON customers FROM yc_web;
GRANT INSERT (id, legal_name, business_id, business_id_raw, phone_normalized, email_normalized, merged_into_id, created_at, updated_at)
  ON customers TO yc_web;
GRANT UPDATE (legal_name, business_id, business_id_raw, phone_normalized, email_normalized, merged_into_id, updated_at)
  ON customers TO yc_web;

-- Integration: only the mirror, quote sync state and its own run records.
GRANT SELECT ON customers, customer_contacts, orders, order_lines, work_orders, shipments, invoices, items,
  quotes, quote_versions, quote_lines, sync_runs, sync_errors TO yc_integration;
GRANT INSERT, UPDATE ON customers, orders, order_lines, work_orders, shipments, invoices, items,
  quotes, quote_versions, sync_runs, sync_errors TO yc_integration;
GRANT DELETE ON order_lines TO yc_integration;

-- Audit and quality records are append-only (doc 26 §4: an exception does not vanish by editing the record).
REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM yc_web;
REVOKE UPDATE, DELETE, TRUNCATE ON quality_records FROM yc_web;
-- LOCAL-18: attachments are never hard-deleted by the app; deletion is a recorded soft delete.
REVOKE DELETE, TRUNCATE ON attachments FROM yc_web;
GRANT INSERT ON audit_events TO yc_integration;

-- Migration history: read-only.
REVOKE ALL ON _prisma_migrations FROM yc_web, yc_integration;
GRANT SELECT ON _prisma_migrations TO yc_web, yc_integration;
