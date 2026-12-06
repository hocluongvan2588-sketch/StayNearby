/**
 * Stay promotion ("Quảng bá chỗ ở"): the first host-paid revenue line
 * (docs/REVENUE_MODEL.md, owner decisions 2026-12-06).
 *
 * Placement of the feature: promotion is a console service, never a step of
 * listing creation or editing. Registration is open only to stays that are
 * approved, published and able to receive guests. It is fully voluntary and
 * never influences moderation or organic ranking.
 *
 * Doctrine enforced here, not in the UI:
 *  - eligibility: live status, at least one room, verified Wi-Fi or a
 *    work-ready workspace;
 *  - cap: at most one paid slot per four live listings;
 *  - money: a paid campaign activates only after the payment gateway
 *    confirms; a granted campaign activates on grant and costs nothing;
 *  - expiry and cancellation are read-time: a campaign counts only while
 *    status is active and ends_at is in the future.
 *
 * Prices and periods are commercial terms owned by platform_settings key
 * 'promotion' (see modules/platform-settings.ts). Nothing here hardcodes a
 * price for the storefront or the host console.
 */
import crypto from 'node:crypto';
import type { SessionUser } from '@/lib/auth/session';
import { isValidUuid } from '@/lib/dates';
import { dbQuery } from '@/lib/db';
import { AppError } from '@/lib/errors';
import {
  getPromotionConfig,
  type PromotionConfig,
  type PromotionPackage,
} from '@/modules/platform-settings';

export type { PromotionConfig, PromotionPackage };

/** Doctrine cap: at most one paid slot per four live listings. */
export const PAID_SLOT_DENOMINATOR = 4;

export type SponsorshipStatus = 'pending_payment' | 'active' | 'cancelled';

export interface StaySponsorshipInfo {
  id: string;
  stayId: string;
  stayTitleEn: string;
  stayTitleVi: string;
  status: SponsorshipStatus;
  source: 'paid' | 'granted';
  days: number;
  priceVnd: number;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
}

export type IneligibilityReason =
  | 'not_live'
  | 'no_room'
  | 'not_quality'
  | 'sales_closed';

export interface PromotionEligibility {
  stayId: string;
  slug: string;
  titleEn: string;
  titleVi: string;
  eligible: boolean;
  reasons: IneligibilityReason[];
}

interface SponsorshipRow {
  [key: string]: unknown;
  id: string;
  stay_id: string;
  title_en: string;
  title_vi: string;
  status: string;
  source: string;
  days: number | string;
  price_vnd: string | number;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
}

const CAMPAIGN_SELECT = `SELECT sp.id, sp.stay_id, s.title_en, s.title_vi, sp.status, sp.source,
         sp.days, sp.price_vnd, sp.starts_at, sp.ends_at, sp.created_at
  FROM stay_sponsorships sp JOIN stays s ON s.id = sp.stay_id`;

function toInfo(row: SponsorshipRow): StaySponsorshipInfo {
  return {
    id: String(row.id),
    stayId: String(row.stay_id),
    stayTitleEn: String(row.title_en),
    stayTitleVi: String(row.title_vi),
    status: row.status as SponsorshipStatus,
    source: (row.source === 'granted' ? 'granted' : 'paid') as 'paid' | 'granted',
    days: Number(row.days),
    priceVnd: Number(row.price_vnd),
    startsAt: row.starts_at ? String(row.starts_at) : null,
    endsAt: row.ends_at ? String(row.ends_at) : null,
    createdAt: String(row.created_at),
  };
}

/** The campaign a host should see for a stay: running first, then unpaid. */
export async function getSponsorshipsByStay(
  stayIds: string[]
): Promise<Map<string, StaySponsorshipInfo>> {
  const out = new Map<string, StaySponsorshipInfo>();
  if (stayIds.length === 0) return out;
  const res = await dbQuery<SponsorshipRow>(
    `SELECT * FROM (${CAMPAIGN_SELECT}) campaigns
     WHERE stay_id = ANY($1::uuid[])
     ORDER BY stay_id, (status = 'active' AND ends_at > NOW()) DESC, created_at DESC`,
    [stayIds]
  );
  for (const row of res.rows) {
    if (!out.has(String(row.stay_id))) out.set(String(row.stay_id), toInfo(row));
  }
  return out;
}

export async function listHostCampaigns(hostId: string): Promise<StaySponsorshipInfo[]> {
  const res = await dbQuery<SponsorshipRow>(
    `${CAMPAIGN_SELECT}
     WHERE s.host_id = $1
     ORDER BY sp.created_at DESC`,
    [hostId]
  );
  return res.rows.map(toInfo);
}

export async function listAllCampaigns(): Promise<StaySponsorshipInfo[]> {
  const res = await dbQuery<SponsorshipRow>(`${CAMPAIGN_SELECT} ORDER BY sp.created_at DESC`);
  return res.rows.map(toInfo);
}

/**
 * Which of the host's stays may register for promotion, and why the others
 * may not. Approved + published + able to receive guests, per owner review.
 */
export async function getPromotionEligibilityForHost(
  hostId: string
): Promise<{ eligibility: PromotionEligibility[]; config: PromotionConfig }> {
  const [config, staysRes] = await Promise.all([
    getPromotionConfig(),
    dbQuery<{
      id: string;
      slug: string;
      title_en: string;
      title_vi: string;
      status: string;
      is_wifi_verified: boolean;
      is_work_ready: boolean;
      rooms: string | number;
    }>(
      `SELECT s.id, s.slug, s.title_en, s.title_vi, s.status, s.is_wifi_verified, s.is_work_ready,
              (SELECT count(*) FROM stay_rooms sr WHERE sr.stay_id = s.id) AS rooms
       FROM stays s
       WHERE s.host_id = $1
       ORDER BY s.created_at DESC`,
      [hostId]
    ),
  ]);

  const eligibility: PromotionEligibility[] = staysRes.rows.map((row) => {
    const reasons: IneligibilityReason[] = [];
    if (!config.enabled) reasons.push('sales_closed');
    if (row.status !== 'live') reasons.push('not_live');
    if (Number(row.rooms) === 0) reasons.push('no_room');
    if (!(row.is_wifi_verified || row.is_work_ready)) reasons.push('not_quality');
    return {
      stayId: String(row.id),
      slug: String(row.slug),
      titleEn: String(row.title_en),
      titleVi: String(row.title_vi),
      eligible: reasons.length === 0,
      reasons,
    };
  });
  return { eligibility, config };
}

export async function createSponsorshipOrder(
  user: SessionUser,
  stayId: string,
  days: number
): Promise<StaySponsorshipInfo> {
  if (!isValidUuid(stayId)) throw new AppError('VALIDATION_ERROR', 'Invalid stay ID.');
  const config = await getPromotionConfig();
  if (!config.enabled) {
    throw new AppError('CONFLICT', 'Promotion registration is currently closed.');
  }
  const pkg = config.packages.find((p) => p.days === days);
  if (!pkg) {
    throw new AppError('VALIDATION_ERROR', 'Unknown promotion package.');
  }

  const stayRes = await dbQuery<{
    id: string;
    host_id: string;
    status: string;
    is_wifi_verified: boolean;
    is_work_ready: boolean;
    rooms: string | number;
  }>(
    `SELECT s.id, s.host_id, s.status, s.is_wifi_verified, s.is_work_ready,
            (SELECT count(*) FROM stay_rooms sr WHERE sr.stay_id = s.id) AS rooms
     FROM stays s WHERE s.id = $1`,
    [stayId]
  );
  const stay = stayRes.rows[0];
  if (!stay) throw new AppError('NOT_FOUND', 'Stay not found.');
  if (String(stay.host_id) !== user.id && user.role !== 'admin') {
    throw new AppError('FORBIDDEN', 'You do not own this property.');
  }
  if (stay.status !== 'live' || Number(stay.rooms) === 0) {
    throw new AppError(
      'CONFLICT',
      'Promotion is open to approved, published stays that can receive guests.'
    );
  }
  if (!(stay.is_wifi_verified || stay.is_work_ready)) {
    throw new AppError(
      'CONFLICT',
      'Promotion is open to listings with verified Wi-Fi or a work-ready workspace.'
    );
  }

  const running = await dbQuery<SponsorshipRow>(
    `${CAMPAIGN_SELECT} WHERE sp.stay_id = $1 AND sp.status = 'active' AND sp.ends_at > NOW()`,
    [stayId]
  );
  if (running.rows[0]) {
    throw new AppError('CONFLICT', 'This listing already has a running campaign.');
  }

  const pending = await dbQuery<SponsorshipRow>(
    `${CAMPAIGN_SELECT}
     WHERE sp.stay_id = $1 AND sp.status = 'pending_payment'
     ORDER BY sp.created_at DESC LIMIT 1`,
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
    `INSERT INTO stay_sponsorships (id, stay_id, kind, status, source, days, price_vnd, purchased_by)
     VALUES ($1, $2, 'featured', 'pending_payment', 'paid', $3, $4, $5)
     RETURNING id, stay_id, '' AS title_en, '' AS title_vi, status, source, days, price_vnd,
               starts_at, ends_at, created_at`,
    [id, stayId, pkg.days, pkg.priceVnd, user.id]
  );
  const info = toInfo(inserted.rows[0]);
  const titled = await dbQuery<{ title_en: string; title_vi: string }>(
    'SELECT title_en, title_vi FROM stays WHERE id = $1',
    [stayId]
  );
  info.stayTitleEn = String(titled.rows[0]?.title_en ?? '');
  info.stayTitleVi = String(titled.rows[0]?.title_vi ?? '');
  return info;
}

/** Admin grants a free campaign: it starts now and costs nothing. */
export async function grantSponsorship(
  admin: SessionUser,
  stayId: string,
  days: number
): Promise<StaySponsorshipInfo> {
  if (!isValidUuid(stayId)) throw new AppError('VALIDATION_ERROR', 'Invalid stay ID.');
  const config = await getPromotionConfig();
  const pkg = config.packages.find((p) => p.days === days);
  if (!pkg) throw new AppError('VALIDATION_ERROR', 'Unknown promotion package.');
  const stayRes = await dbQuery<{ id: string; status: string }>(
    'SELECT id, status FROM stays WHERE id = $1',
    [stayId]
  );
  if (!stayRes.rows[0]) throw new AppError('NOT_FOUND', 'Stay not found.');
  if (stayRes.rows[0].status !== 'live') {
    throw new AppError('CONFLICT', 'Granted campaigns require a live listing.');
  }
  const running = await dbQuery<{ id: string }>(
    `SELECT id FROM stay_sponsorships WHERE stay_id = $1 AND status = 'active' AND ends_at > NOW()`,
    [stayId]
  );
  if (running.rows[0]) {
    throw new AppError('CONFLICT', 'This listing already has a running campaign.');
  }
  const id = crypto.randomUUID();
  const inserted = await dbQuery<SponsorshipRow>(
    `INSERT INTO stay_sponsorships
       (id, stay_id, kind, status, source, days, price_vnd, purchased_by, granted_by, starts_at, ends_at)
     VALUES ($1, $2, 'featured', 'active', 'granted', $3, 0, $4, $4, NOW(), NOW() + make_interval(days => $3))
     RETURNING id, stay_id, '' AS title_en, '' AS title_vi, status, source, days, price_vnd,
               starts_at, ends_at, created_at`,
    [id, stayId, pkg.days, admin.id]
  );
  return toInfo(inserted.rows[0]);
}

/** Admin stops a running campaign now. */
export async function cancelSponsorship(
  admin: SessionUser,
  sponsorshipId: string
): Promise<StaySponsorshipInfo | null> {
  if (!isValidUuid(sponsorshipId)) throw new AppError('VALIDATION_ERROR', 'Invalid campaign ID.');
  const res = await dbQuery<SponsorshipRow>(
    `${CAMPAIGN_SELECT}
     WHERE sp.id = $1 AND sp.status = 'active' AND sp.ends_at > NOW()`,
    [sponsorshipId]
  );
  const current = res.rows[0];
  if (!current) return null;
  await dbQuery(
    `UPDATE stay_sponsorships
     SET status = 'cancelled', ends_at = NOW(), cancelled_at = NOW()
     WHERE id = $1`,
    [sponsorshipId]
  );
  void admin;
  return toInfo({ ...current, status: 'cancelled', ends_at: new Date().toISOString() });
}

/**
 * Campaign effect, measured only from events the platform already records:
 * stay views and bookings inside the campaign window. No projections.
 */
export async function campaignMetrics(sponsorshipId: string): Promise<{
  stayViews: number;
  bookings: number;
}> {
  const res = await dbQuery<{ stay_id: string; starts_at: string; ends_at: string | null }>(
    'SELECT stay_id, starts_at, ends_at FROM stay_sponsorships WHERE id = $1',
    [sponsorshipId]
  );
  const row = res.rows[0];
  if (!row || !row.starts_at) return { stayViews: 0, bookings: 0 };
  const [views, bookings] = await Promise.all([
    dbQuery<{ n: string | number }>(
      `SELECT count(*) AS n FROM attribution_events
       WHERE event_name = 'stay_view' AND stay_id = $1
         AND created_at >= $2 AND created_at <= COALESCE($3, NOW())`,
      [row.stay_id, row.starts_at, row.ends_at]
    ),
    dbQuery<{ n: string | number }>(
      `SELECT count(*) AS n FROM bookings
       WHERE stay_id = $1 AND created_at >= $2 AND created_at <= COALESCE($3, NOW())`,
      [row.stay_id, row.starts_at, row.ends_at]
    ),
  ]);
  return {
    stayViews: Number(views.rows[0]?.n ?? 0),
    bookings: Number(bookings.rows[0]?.n ?? 0),
  };
}

/** Called by the payment gateway once the host's payment is confirmed. */
export async function activateSponsorship(
  sponsorshipId: string,
  transactionId: string,
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> } | null = null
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

/** Live listings the admin may grant a free campaign to. */
export async function listPromotableStays(): Promise<
  { stayId: string; titleEn: string; titleVi: string; hostName: string }[]
> {
  const res = await dbQuery<{
    id: string;
    title_en: string;
    title_vi: string;
    full_name: string | null;
  }>(
    `SELECT s.id, s.title_en, s.title_vi, u.full_name
     FROM stays s JOIN users u ON u.id = s.host_id
     WHERE s.status = 'live'
     ORDER BY s.title_en ASC`
  );
  return res.rows.map((r) => ({
    stayId: String(r.id),
    titleEn: String(r.title_en),
    titleVi: String(r.title_vi),
    hostName: String(r.full_name ?? ''),
  }));
}

/** Cap headroom, reported to the admin rather than enforced silently. */
export async function getPromotionCap(): Promise<{
  running: number;
  liveStays: number;
  slotsAvailable: number;
}> {
  const res = await dbQuery<{ paid: string | number; live: string | number }>(
    `SELECT (SELECT count(*) FROM stay_sponsorships WHERE status = 'active' AND ends_at > NOW()) AS paid,
            (SELECT count(*) FROM stays WHERE status = 'live') AS live`
  );
  const running = Number(res.rows[0]?.paid ?? 0);
  const liveStays = Number(res.rows[0]?.live ?? 0);
  return {
    running,
    liveStays,
    slotsAvailable: Math.max(0, Math.floor(liveStays / PAID_SLOT_DENOMINATOR) - running),
  };
}
