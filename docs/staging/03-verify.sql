-- ============================================================================
-- P9C · staging — END-STATE verification (read-only)
-- ============================================================================
-- Run AFTER 01-apply-0021-0026.sql. Every subquery is pinned to schema `public`
-- so a temporary snapshot schema cannot confuse the counts. Every row below must read `true` / the
-- expected number. Send the output back: it is the acceptance evidence that
-- replaces "ran fine on my machine".
-- ============================================================================

WITH checks AS (
  -- migrations 0001 → 0026 (+ the duplicate-numbered 0011 pair) = 27 rows
  SELECT 'migrations = 27' AS check_name,
         (SELECT COUNT(*) = 27 FROM schema_migrations) AS ok,
         (SELECT COUNT(*)::text FROM schema_migrations) AS actual

  UNION ALL SELECT '0021..0026 all recorded',
         (SELECT COUNT(*) = 6 FROM schema_migrations
           WHERE filename LIKE '0021%' OR filename LIKE '0022%' OR filename LIKE '0023%'
              OR filename LIKE '0024%' OR filename LIKE '0025%' OR filename LIKE '0026%'),
         (SELECT string_agg(split_part(filename,'_',1), ',' ORDER BY filename) FROM schema_migrations
           WHERE filename >= '0021')

  -- 0021: no table left without RLS
  UNION ALL SELECT 'RLS on every table',
         (SELECT COUNT(*) = 0 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity),
         (SELECT COUNT(*)::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity) || ' tables with RLS'

  -- 0022 / 0023 / 0024 columns
  UNION ALL SELECT 'bookings.policy_snapshot',
         (SELECT COUNT(*) = 1 FROM information_schema.columns
           WHERE table_schema='public' AND table_name='bookings' AND column_name='policy_snapshot'),
         (SELECT data_type FROM information_schema.columns
           WHERE table_schema='public' AND table_name='bookings' AND column_name='policy_snapshot')

  UNION ALL SELECT 'stays.living_costs NOT NULL DEFAULT {}',
         (SELECT COUNT(*) = 1 FROM information_schema.columns
           WHERE table_schema='public' AND table_name='stays' AND column_name='living_costs'
             AND data_type='jsonb' AND is_nullable='NO' AND column_default LIKE '%{}%'),
         (SELECT COALESCE(column_default,'-') FROM information_schema.columns
           WHERE table_schema='public' AND table_name='stays' AND column_name='living_costs')

  UNION ALL SELECT 'stays.shared_area_sqm + stay_rooms.shared_area_sqm',
         (SELECT COUNT(*) = 2 FROM information_schema.columns
           WHERE table_schema='public' AND (table_name='stays' OR table_name='stay_rooms') AND column_name='shared_area_sqm'),
         (SELECT string_agg(table_name, ',') FROM information_schema.columns
           WHERE table_schema='public' AND (table_name='stays' OR table_name='stay_rooms') AND column_name='shared_area_sqm')

  UNION ALL SELECT 'stay_extension_requests.policy_snapshot',
         (SELECT COUNT(*) = 1 FROM information_schema.columns
           WHERE table_schema='public' AND table_name='stay_extension_requests' AND column_name='policy_snapshot'),
         (SELECT data_type FROM information_schema.columns
           WHERE table_schema='public' AND table_name='stay_extension_requests' AND column_name='policy_snapshot')

  -- 0025: quote integrity + one open obligation + webhook idempotency
  UNION ALL SELECT 'bookings.quote_fingerprint / quote_version / hold_expires_at',
         (SELECT COUNT(*) = 3 FROM information_schema.columns
           WHERE table_schema='public' AND table_name='bookings'
             AND column_name IN ('quote_fingerprint','quote_version','hold_expires_at')),
         (SELECT string_agg(column_name, ',') FROM information_schema.columns
           WHERE table_schema='public' AND table_name='bookings'
             AND column_name IN ('quote_fingerprint','quote_version','hold_expires_at'))

  UNION ALL SELECT '3 P9 indexes',
         (SELECT COUNT(*) = 3 FROM pg_indexes WHERE schemaname='public'
           AND indexname IN ('uniq_payment_open_booking_fee','uniq_payment_open_extension_fee','idx_bookings_hold_expiry')),
         (SELECT string_agg(indexname, ',') FROM pg_indexes WHERE schemaname='public'
           AND indexname IN ('uniq_payment_open_booking_fee','uniq_payment_open_extension_fee','idx_bookings_hold_expiry'))

  UNION ALL SELECT 'payment_transactions.idempotency_key + unique index',
         (SELECT COUNT(*) = 1 FROM information_schema.columns
           WHERE table_schema='public' AND table_name='payment_transactions' AND column_name='idempotency_key')
         AND (SELECT COUNT(*) = 1 FROM pg_indexes WHERE indexname='uniq_payment_idempotency_key'),
         (SELECT COUNT(*)::text FROM pg_indexes WHERE indexname='uniq_payment_idempotency_key')

  -- 0025 / 0026 tables
  UNION ALL SELECT 'webhook_events + error_events + rate_limit_buckets',
         (SELECT COUNT(*) = 3 FROM information_schema.tables
           WHERE table_schema='public' AND table_name IN ('webhook_events','error_events','rate_limit_buckets')),
         (SELECT string_agg(table_name, ',') FROM information_schema.tables
           WHERE table_schema='public' AND table_name IN ('webhook_events','error_events','rate_limit_buckets'))

  -- 0026: refund proof columns
  UNION ALL SELECT '6 refund_requests proof columns',
         ((SELECT COUNT(*) = 6 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='refund_requests'
              AND column_name IN ('refund_reference','refund_evidence_urls','provider_refund_id',
                                  'refund_error','refund_attempts','completed_by'))),
         (SELECT COUNT(*)::text FROM information_schema.columns
           WHERE table_schema='public' AND table_name='refund_requests'
             AND column_name IN ('refund_reference','refund_evidence_urls','provider_refund_id',
                                 'refund_error','refund_attempts','completed_by'))

  UNION ALL SELECT 'users.mfa_* columns',
         (SELECT COUNT(*) = 3 FROM information_schema.columns
           WHERE table_schema='public' AND table_name='users' AND column_name IN ('mfa_secret','mfa_enabled_at','mfa_last_step')),
         (SELECT string_agg(column_name, ',') FROM information_schema.columns
           WHERE table_schema='public' AND table_name='users' AND column_name IN ('mfa_secret','mfa_enabled_at','mfa_last_step'))
)
SELECT check_name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result, actual
FROM checks;

-- Row counts: must be identical to 00-snapshot.sql (migrations never touch rows).
SELECT
  (SELECT COUNT(*) FROM users)                AS users,
  (SELECT COUNT(*) FROM stays)                AS stays,
  (SELECT COUNT(*) FROM bookings)             AS bookings,
  (SELECT COUNT(*) FROM payment_transactions) AS payments,
  (SELECT COUNT(*) FROM refund_requests)      AS refunds,
  (SELECT COUNT(*) FROM room_night_locks)     AS night_locks;

-- Business gate (P1-12): this is the number that decides Soft Launch, NOT a bug.
-- Every live listing must declare its private area and its living costs.
SELECT
  COUNT(*) FILTER (WHERE status = 'live') AS live_listings,
  COUNT(*) FILTER (
    WHERE status = 'live'
      AND (area_sqm IS NULL OR living_costs IS NULL OR living_costs::text IN ('{}','null'))
  ) AS live_missing_declarations
FROM stays;
