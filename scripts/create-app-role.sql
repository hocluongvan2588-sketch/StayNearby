-- P9B P1-11 — least-privilege application role.
--
-- Run this once per database as an admin (Supabase SQL editor is fine), then
-- point DATABASE_URL at the new role through the transaction pooler:
--
--   postgresql://app_rw:<password>@<project>.pooler.supabase.com:6543/postgres?sslmode=require
--
-- Why: the app currently connects as `postgres` (superuser, BYPASSRLS). Every
-- bug that forgets a WHERE clause, or every injection that slips through, gets
-- superuser reach. `app_rw` can read/write data but cannot change the schema,
-- create roles, or bypass RLS.
--
-- Password: generate with `openssl rand -base64 32` and store it in the secret
-- manager. Never commit it, never reuse the postgres password.

-- 1. Role (no SUPERUSER, no CREATEDB, no CREATEROLE, no BYPASSRLS).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    CREATE ROLE app_rw LOGIN;
  END IF;
END $$;

-- 2. Connect + use the schema.
GRANT CONNECT ON DATABASE postgres TO app_rw;
GRANT USAGE ON SCHEMA public TO app_rw;

-- 3. Data access only: SELECT/INSERT/UPDATE/DELETE. No DDL, no TRUNCATE.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw;

-- 4. Future tables created by migrations get the same grants when the migrations
--    are run by the owner (`postgres`) — this keeps the role working after 0027+.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_rw;

-- 5. RLS: the app relies on Postgres RLS for the API-exposed tables. Make sure
--    the role is subject to it (it is, because it has no BYPASSRLS), and that it
--    is not a member of any bypassing role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw' AND rolbypassrls) THEN
    ALTER ROLE app_rw NOBYPASSRLS;
  END IF;
END $$;

-- 6. Verify.
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
FROM pg_roles WHERE rolname = 'app_rw';
