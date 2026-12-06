-- 0033 — the host's own website, published on the listing.
--
-- Owner decision 2026-12: transparency as trust. A host may publish their own
-- website / direct channel on their listing so guests can cross-check the
-- host before committing to a weekly or monthly stay. The platform keeps its
-- booking rail and earns the booking instead of trapping it.
--
-- Optional by design: NULL means "no link published". IF NOT EXISTS keeps the
-- migration idempotent across environments.
ALTER TABLE stays ADD COLUMN IF NOT EXISTS host_website_url TEXT;
