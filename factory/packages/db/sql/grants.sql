-- LOCAL-06 (A-02, doc 26 §3/§8): least privilege per database, applied by the schema owner after every migrate.
-- The web app may read the Priority mirror but never write it; only the integration worker writes the mirror.
-- Idempotent: safe to re-run.
GRANT USAGE ON SCHEMA public TO yc_web, yc_integration;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO yc_web, yc_integration;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO yc_web, yc_integration;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON orders, order_lines, work_orders, shipments, invoices, items FROM yc_web;
REVOKE ALL ON _prisma_migrations FROM yc_web, yc_integration;
GRANT SELECT ON _prisma_migrations TO yc_web, yc_integration;
