-- Run once against the Neon database, in the Neon SQL editor or via psql,
-- connected as the default (owner) role. Creates the read-only Postgres
-- role the status HTTP server must use (prompt.md: "The HTTP server
-- connects with a read-only Postgres role").
--
-- Replace the password and database name below before running (Neon shows
-- your database name in the connection string it gives you, e.g. "neondb").

CREATE ROLE scanner_readonly WITH LOGIN PASSWORD 'REPLACE_ME';
GRANT CONNECT ON DATABASE REPLACE_DB_NAME TO scanner_readonly;
GRANT USAGE ON SCHEMA public TO scanner_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO scanner_readonly;

-- Ensures the role can also SELECT tables created by future migrations
-- without re-running this grant.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO scanner_readonly;
