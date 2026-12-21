-- LOCAL-06: cluster-level roles (run once per cluster as a superuser). Local, synthetic credentials only.
-- Hosted environments create their own login users with secrets from the platform and grant these group roles.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yc_web') THEN CREATE ROLE yc_web NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yc_integration') THEN CREATE ROLE yc_integration NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yc_web_local') THEN CREATE ROLE yc_web_local LOGIN PASSWORD 'yc_web_local' IN ROLE yc_web; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yc_integration_local') THEN CREATE ROLE yc_integration_local LOGIN PASSWORD 'yc_integration_local' IN ROLE yc_integration; END IF;
END $$;
