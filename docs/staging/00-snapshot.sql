-- ============================================================================
-- P9C · staging — BEFORE snapshot (read-only)
-- ============================================================================
-- Run this FIRST and copy the whole result somewhere (chat / ticket). After the
-- migrations, 03-verify.sql prints the same numbers: every row count must be
-- identical (the migrations only add columns/tables, they never touch rows),
-- and `migrations` must go from 21 to 27.
-- ============================================================================

SELECT
  (SELECT COUNT(*) FROM schema_migrations)                     AS migrations,
  (SELECT COUNT(*) FROM information_schema.tables
     WHERE table_schema = 'public')                            AS public_tables,
  (SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r')           AS tables,
  (SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity) AS rls_on,
  (SELECT COUNT(*) FROM users)                                 AS users,
  (SELECT COUNT(*) FROM stays)                                 AS stays,
  (SELECT COUNT(*) FROM bookings)                              AS bookings,
  (SELECT COUNT(*) FROM payment_transactions)                  AS payments,
  (SELECT COUNT(*) FROM refund_requests)                       AS refunds,
  (SELECT COUNT(*) FROM room_night_locks)                      AS night_locks;

-- Last applied migration (expected right now: 0020_stay_extension_flow.sql).
SELECT filename, applied_at
FROM schema_migrations
ORDER BY filename DESC
LIMIT 3;

-- The Next.js server keeps writing to this database while you migrate. Note the
-- time so a difference of a few rows afterwards can be explained.
SELECT NOW() AS snapshot_at;
