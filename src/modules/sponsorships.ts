/**
 * Featured Stay self-serve: the first host-paid revenue line
 * (docs/REVENUE_MODEL.md, owner decision 2026-12-06).
 *
 * A host buys a featured placement for their own live listing. Three rules
 * from the doctrine are enforced here, not in the UI:
 *  - quality gate: only live listings with verified Wi-Fi or a work-ready
 *    workspace enter the pool. Money does not buy entry past that;
 *  - cap: at most one paid slot per four live listings, so paid placement
 *    can never become the majority of what a guest sees;
 *  - honesty: expiry is read-time (ends_at), a placement stops counting the
 *    moment it ends, and every guest surface labels it as paid.
 *
 * Prices are owner-set business terms, kept in one constant so they can be
 * changed in a single reviewed line.
 */
import crypto from 'node:crypto';
import { isValidUuid } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import type { SessionUser } from '@/lib/auth/session';
import { dbQuery, type DbClient } from '@/lib/db';

export {
  FEATURED_SPONSORSHIP_DAYS,
  FEATURED_SPONSORSHIP_PRICES_VND,
  PAID_SLOT_DENOMINATOR,
  type SponsorshipDays,
} from '@/lib/sponsorship-config';
import {
  FEATURED_SPONSORSHIP_DAYS,
  FEATURED_SPONSORSHIP_PRICES_VND,
  PAID_SLOT_DENOMINATOR,
  type SponsorshipDays,
} from '@/lib/sponsorship-config';

export interface StaySponsorshipInfo {
  id: string;
  stayId: string;
  status: 'pending_payment' | 'active' | 'cancelled';
  days: number;
  priceVnd: number;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
}

interface SponsorshipRow {
  [key: string]: unknown;
  id: string;
  stay_id: string;
  status: string;
  days: number | string;
  price_vnd: string | number;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
}

function toInfo(row: SponsorshipRow): StaySponsorshipInfo {
  return {
    id: String(row.id),
    stayId: String(row.stay_id),
    status: row.status as StaySponsorshipInfo['status'],
    days: Number(row.days),
    priceVnd: Number(row.price_vnd),
    startsAt: row.starts_at ? String(row.starts_at) : null,
    endsAt: row.ends_at ? String(row.ends_at) : null,
    createdAt: String(row.created_at),
  };
}

/**
 * The sponsorship a host should see for each stay: the running one first,
 * otherwise the newest unpaid order they can still pay.
 */
export async function getSponsorshipsByStay(
  stayIds: string[]
): Promise<Map<string, StaySponsorshipInfo>> {
  const out = new Map<string, StaySponsorshipInfo>();
  if (stayIds.length === 0) return out;
  const res = await dbQuery<SponsorshipRow>(
    `SELECT DISTINCT ON (stay_id) id, stay_id, status, days, price_vnd, starts_at, ends_at, created_at
     FROM stay_sponsorships
     WHERE stay_id = ANY($1::uuid[])
     ORDER BY stay_id, (status = 'active' AND ends_at > NOW()) DESC, created_at DESC`,
    [stayIds]
  );
  for (const row of res.rows) out.set(String(row.stay_id), toInfo(row));
  return out;
}

export async function createSponsorshipOrder(
  user: SessionUser,
  stayId: string,
  days: SponsorshipDays
): Promise<StaySponsorshipInfo> {
  if (!isValidUuid(stayId)) throw new AppError('VALIDATION_ERROR', 'Invalid stay ID.');
  if (!FEATURED_SPONSORSHIP_DAYS.includes(days)) {
    throw new AppError('VALIDATION_ERROR', 'Featured placement runs 7, 14 or 30 days.');
  }

  const stayRes = await dbQuery<{
    id: string;
    host_id: string;
    status: string;
    is_wifi_verified: boolean;
    is_work_ready: boolean;
  }>(
    `SELECT id, host_id, status, is_wifi_verified, is_work_ready
     FROM stays WHERE id = $1`,
    [stayId]
  );
  const stay = stayRes.rows[0];
  if (!stay) throw new AppError('NOT_FOUND', 'Stay not found.');
  if (String(stay.host_id) !== user.id && user.role !== 'admin') {
    throw new AppError('FORBIDDEN', 'You do not own this property.');
  }

  // Quality gate: money enters the featured pool, it does not bypass it.
  if (stay.status !== 'live' || !(stay.is_wifi_verified || stay.is_work_ready)) {
    throw new AppError(
      'CONFLICT',
      'Featured placement is open to live listings with verified Wi-Fi or a work-ready workspace.'
    );
  }

  const running = await dbQuery<SponsorshipRow>(
    `SELECT id, stay_id, status, days, price_vnd, starts_at, ends_at, created_at
     FROM stay_sponsorships
     WHERE stay_id = $1 AND status = 'active' AND ends_at > NOW()`,
    [stayId]
  );
  if (running.rows[0]) {
    throw new AppError('CONFLICT', 'This listing already has featured placement running.');
  }

  const pending = await dbQuery<SponsorshipRow>(
    `SELECT id, stay_id, status, days, price_vnd, starts_at, ends_at, created_at
     FROM stay_sponsorships
     WHERE stay_id = $1 AND status = 'pending_payment'
     ORDER BY created_at DESC LIMIT 1`,
    [stayId]
  );
  if (pending.rows[0]) return toInfo(pending.rows[0]);

  const cap = await dbQuery<{ paid: string | number; live: string | number }>(
    `SELECT (SELECT count(*) FROM stay_sponsorships WHERE status = 'active' AND ends_at > NOW()) AS paid,
            (SELECT count(*) FROM stays WHERE status = 'live') AS live`
  );
  const paid = Number(cap.rows[0]?.paid ?? 0);
  const live = Number(cap.rows[0]?.live ?? 0);
  if ((paid + 1) * PAID_SLOT_DENOMINATOR > live) {
    throw new AppError(
      'CONFLICT',
      'Paid placements are capped at one per four live listings. No slot is free right now.'
    );
  }

  const id = crypto.randomUUID();
  const inserted = await dbQuery<SponsorshipRow>(
    `INSERT INTO stay_sponsorships (id, stay_id, kind, status, days, price_vnd, purchased_by)
     VALUES ($1, $2, 'featured', 'pending_payment', $3, $4, $5)
     RETURNING id, stay_id, status, days, price_vnd, starts_at, ends_at, created_at`,
    [id, stayId, days, FEATURED_SPONSORSHIP_PRICES_VND[days], user.id]
  );
  return toInfo(inserted.rows[0]);
}

/**
 * Called by the payment gateway once the host's payment is confirmed. Inside
 * finalizeTransactionPaid the caller passes its transaction client: PGlite
 * serves one connection, so opening a second one mid-transaction deadlocks.
 */
export async function activateSponsorship(
  sponsorshipId: string,
  transactionId: string,
  client: DbClient | null = null
): Promise<void> {
  if (!isValidUuid(sponsorshipId)) return;
  const sql = `UPDATE stay_sponsorships
     SET status = 'active',
         payment_transaction_id = $2,
         starts_at = NOW(),
         ends_at = NOW() + make_interval(days => days)
     WHERE id = $1 AND status = 'pending_payment'`;
  if (client) await client.query(sql, [sponsorshipId, transactionId]);
  else await dbQuery(sql, [sponsorshipId, transactionId]);
}
