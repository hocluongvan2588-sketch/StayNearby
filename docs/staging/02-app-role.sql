-- ============================================================================
-- P9C · staging — least-privilege application role (`app_rw`)
-- ============================================================================
-- Run ONCE, AFTER 01-apply-0021-0026.sql (grants are applied to the tables as
-- they exist at run time; running it before the migrations would miss the new
-- P9 tables).
--
-- Before running:
--   1. Generate a password:  openssl rand -base64 32
--   2. Replace  <SET_A_STRONG_PASSWORD>  below with it (SQL Editor is ephemeral;
--      do not commit the password, put it in the secret manager).
--   3. Do NOT reuse the `postgres` password.
--
-- After running:
--   * Dashboard → Project Settings → Database → Connection pooling → copy the
--     **Transaction** pooler string (port 6543) and set the user to
--     `app_rw.<project-ref>` with that password.
--   * Point DATABASE_URL at it with `?sslmode=require`, then redeploy.
--   * Keep a copy of the old `postgres` URL in the secret manager: migrations
--     (DDL) still have to run as `postgres`, not as `app_rw`.
-- ============================================================================

-- 1. Role: LOGIN only. No SUPERUSER / CREATEDB / CREATEROLE.
--
--    BYPASSRLS *is* required (see §1b). Every table has RLS enabled with zero
--    policies: that is what blocks Supabase's anon/authenticated REST API. The
--    app is the only Postgres client and does its own authorization, so a role
--    that does not bypass RLS reads 0 rows from all 82 tables and is rejected
--    on writes — the site would look empty instead of failing loudly.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    CREATE ROLE app_rw LOGIN;
  END IF;
END $$;

ALTER ROLE app_rw WITH LOGIN PASSWORD '<SET_A_STRONG_PASSWORD>';
ALTER ROLE app_rw NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
-- 1b. Required: RLS has no policies for this role, so it must bypass them.
ALTER ROLE app_rw BYPASSRLS;

-- 2. Connect + use the schema (USAGE only: no CREATE, so no DDL).
GRANT CONNECT ON DATABASE postgres TO app_rw;
GRANT USAGE ON SCHEMA public TO app_rw;

-- 3. Data access only. No TRUNCATE, no REFERENCES, no TRIGGER.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw;

-- 4. Keep working after future migrations (run by the `postgres` owner).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_rw;

-- 5. Supabase API roles must not inherit anything from the app role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE app_rw FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE app_rw FROM authenticated';
  END IF;
END $$;

-- 6. Verify — expect: rolsuper=false, rolbypassrls=TRUE, rolcreatedb=false,
--    can_dml=true, can_truncate=false.
SELECT r.rolname, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolbypassrls,
       has_table_privilege('app_rw', 'public.stays', 'SELECT')  AS can_select,
       has_table_privilege('app_rw', 'public.stays', 'INSERT')  AS can_insert,
       has_table_privilege('app_rw', 'public.stays', 'TRUNCATE') AS can_truncate,
       has_schema_privilege('app_rw', 'public', 'CREATE')       AS can_create
FROM pg_roles r
WHERE r.rolname = 'app_rw';
