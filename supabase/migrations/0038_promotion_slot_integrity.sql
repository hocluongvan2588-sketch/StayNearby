-- Promotion slot integrity (owner decision 2026-12-06, item 3).
--
-- Two hosts buying the last slot at the same moment must not both win, and one
-- host double-clicking must not end up with two unpaid orders for the same
-- slot. Application-layer checks alone cannot promise that: they read, then
-- write, and the read can be stale by the time the write lands.
--
-- What this adds at the database level:
--   1. one unpaid order per listing + placement (unique partial index);
--   2. nothing else here — the remaining guarantees come from serialising the
--      whole check-and-insert in one transaction under an advisory lock keyed
--      on the placement (see modules/sponsorships.ts). An exclusion constraint
--      over the campaign window would have been the third, but it needs
--      btree_gist, which is not available in every environment this schema runs
--      in, so the lock carries that case instead.
--
-- Note on the paid ceiling: it is counted in the same locked transaction, and
-- only campaigns that are actually live (`status = 'active'` and not expired)
-- or awaiting payment count, so a cancelled or ended campaign frees capacity.

CREATE UNIQUE INDEX IF NOT EXISTS uq_stay_sponsorships_pending_slot
  ON stay_sponsorships (stay_id, placement)
  WHERE status = 'pending_payment';

COMMENT ON INDEX uq_stay_sponsorships_pending_slot IS
  'One unpaid order per listing and placement: a double click, a second tab or two racing requests reuse the same order instead of stacking.';
