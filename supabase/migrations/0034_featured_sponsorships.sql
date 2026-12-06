-- 0034 — Featured Stay self-serve: the first host-paid revenue line.
--
-- Owner decision 2026-12-06 (docs/REVENUE_MODEL.md): a host may buy a
-- featured placement for their own listing. The placement is labeled on
-- every guest surface ("Nổi bật · tài trợ" / "Featured · sponsored"), capped
-- at one paid slot per four live listings, and gated on the same organic
-- quality checks as the featured pool (live status plus Wi-Fi verification
-- or work-ready). Expiry is read-time: a row stops counting the moment
-- ends_at passes, no cron required.

CREATE TABLE IF NOT EXISTS stay_sponsorships (
  id UUID PRIMARY KEY,
  stay_id UUID NOT NULL REFERENCES stays(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'featured' CHECK (kind IN ('featured')),
  status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'active', 'cancelled')),
  days INTEGER NOT NULL CHECK (days IN (7, 14, 30)),
  price_vnd BIGINT NOT NULL,
  purchased_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_transaction_id UUID,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stay_sponsorships_stay
  ON stay_sponsorships(stay_id, status);
CREATE INDEX IF NOT EXISTS idx_stay_sponsorships_active
  ON stay_sponsorships(status, ends_at);

-- The payment gateway gains one purpose. Same rails as the guest service
-- fee: VietQR or Stripe in live mode, sandbox QR until keys exist.
ALTER TABLE payment_transactions
  ADD COLUMN IF NOT EXISTS sponsorship_id UUID
  REFERENCES stay_sponsorships(id) ON DELETE SET NULL;

ALTER TABLE payment_transactions
  DROP CONSTRAINT IF EXISTS payment_transactions_purpose_check;
ALTER TABLE payment_transactions
  ADD CONSTRAINT payment_transactions_purpose_check
  CHECK (purpose IN ('booking_fee', 'membership_pass', 'stay_extension_fee', 'stay_sponsorship'));
