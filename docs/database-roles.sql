-- Two database roles, as the installer (M5) will create them.
--   avc_owner: owns the schema and runs migrations.
--   avc_app:   what the running server uses. It cannot change or delete activity log entries.
-- Run as the PostgreSQL superuser, then set DATABASE_URL to avc_app and run migrations as avc_owner.

CREATE ROLE avc_owner LOGIN PASSWORD 'change-me-owner';
CREATE ROLE avc_app LOGIN PASSWORD 'change-me-app';
CREATE DATABASE avc OWNER avc_owner;
\c avc
ALTER DEFAULT PRIVILEGES FOR ROLE avc_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO avc_app;
ALTER DEFAULT PRIVILEGES FOR ROLE avc_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO avc_app;
GRANT USAGE ON SCHEMA public TO avc_app;
-- After the first migration (which also runs the REVOKE below when avc_app exists):
REVOKE UPDATE, DELETE, TRUNCATE ON activity_log FROM avc_app;
