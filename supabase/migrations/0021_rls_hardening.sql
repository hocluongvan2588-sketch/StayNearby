-- 0021_rls_hardening.sql (P6 — Production Readiness)
--
-- Supabase exposes every table in the `public` schema through PostgREST as soon
-- as the project URL + anon key are known. The application itself talks to
-- Postgres directly (DATABASE_URL) as the schema owner, so it is not affected by
-- RLS. Everything reached with the anon/authenticated keys must therefore be
-- deafult-deny.
--
-- This migration:
--   1. enables ROW LEVEL SECURITY on every base table in `public` (no policies
--      are created on purpose => deny-all for anon/authenticated, while the
--      owning role — the app — keeps working);
--   2. revokes table/sequence/function grants from `anon` and `authenticated`
--      when those Supabase roles exist (guarded so local PGlite/test runs pass);
--   3. stops future tables from inheriting those grants (ALTER DEFAULT
--      PRIVILEGES), so a new migration cannot silently re-open the API.
--
-- Verification (run on staging/production after applying):
--   SELECT c.relname, c.relrowsecurity
--   FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
--   WHERE n.nspname = 'public' AND c.relkind = 'r'
--   ORDER BY c.relrowsecurity, c.relname;   -- relrowsecurity = true everywhere
--
-- Rollback: see REPORT_P6_production_readiness.md §Migration & rollback.

DO $$
DECLARE
  tbl record;
BEGIN
  FOR tbl IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl.relname);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated';
  END IF;
END $$;
