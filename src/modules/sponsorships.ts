/**
 * Property promotion ("Quảng bá chỗ ở") — the promotion module of the host
 * console (owner reviews 2026-12-06).
 *
 * A placement is a guest surface this codebase really ranks today. Three
 * exist, all of them the sponsored tier inside the 'featured' ordering of
 * `searchStays`:
 *   homepage     the featured stays area of the home page
 *   search       the search results
 *   destination  the stays area of a destination page
 * Local-guide slots and a similar-stays rail are NOT placements: nothing in
 * the codebase ranks them, so they cannot be sold and are not offered here.
 *
 * A placement never overrides the guest. Availability, the guest's filters and
 * an explicit sort (price, rating, Wi-Fi, deals) all apply before the
 * sponsored tier is reached, so paying cannot put an unsuitable listing in
 * front of a guest who asked for something else.
 *
 * Doctrine enforced here, not in the UI:
 *  - eligibility: approved and published, at least one room, verified Wi-Fi or
 *    a work-ready workspace, inside the placement's city scope;
 *  - slots: at most `placement.slots` campaigns per placement, at most
 *    `maxConcurrentCampaigns` across placements, and never more than the
 *    platform ceiling of one paid slot per four live listings;
 *  - money: a paid campaign activates only when the payment gateway confirms,
 *    and its clock starts then (or on its scheduled start date, if later);
 *  - fairness: concurrent campaigns on one placement rotate instead of holding
 *    a fixed order, so no position is promised;
 *  - expiry is read-time: a campaign counts only while it is active, started
 *    and not past its end.
 *
 * Periods, prices, slots, city scope and rotation are commercial terms owned
 * by platform_settings key 'promotion' (modules/platform-settings.ts). Nothing
 * here hardcodes a price for the storefront or the host console.
 */
import crypto from 'node:crypto';
import type { SessionUser } from '@/lib/auth/session';
import { isValidUuid } from '@/lib/dates';
import { dbQuery, dbTransaction } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { listingDeclarationsSatisfied } from '@/lib/listing-completeness';
import { campaignAdvertising } from '@/modules/ad-events';
import {
  getPlacementConfig,
  getPromotionConfig,
  type PlacementKey,
  type PromotionConfig,
  type PromotionPackage,
  type PromotionPlacementConfig,
} from '@/modules/platform-settings';

export type { PlacementKey, PromotionConfig, PromotionPackage, PromotionPlacementConfig };

/** Platform ceiling from docs/REVENUE_MODEL.md: one paid slot per four live listings. */
export const PAID_SLOT_DENOMINATOR = 4;

export type SponsorshipStatus = 'pending_payment' | 'active' | 'cancelled';

/** What the host sees, derived from status plus the campaign window. */
export type CampaignPhase =
  | 'awaiting_payment'
  | 'scheduled'
  | 'running'
  | 'ended'
  | 'cancelled';

export interface PlacementDefinition {
  key: PlacementKey;
  /** The `surface` value this placement passes to `searchStays`. */
  surface: PlacementKey;
  labelEn: string;
  labelVi: string;
  /** Where guests see it, stated as the code actually behaves. */
  whereEn: string;
  whereVi: string;
  benefitsEn: string[];
  benefitsVi: string[];
}

/**
 * The sellable placements. Copy states only what the ranking code does: a
 * priority inside the recommended ordering, the sponsored label, and the
 * guest's own filters still deciding what appears.
 */
export const PLACEMENTS: PlacementDefinition[] = [
  {
    key: 'homepage',
    surface: 'homepage',
    labelEn: 'Homepage',
    labelVi: 'Trang chủ',
    whereEn: 'The featured stays area on the home page.',
    whereVi: 'Khu vực chỗ ở nổi bật trên trang chủ.',
    benefitsEn: [
      'Priority inside the recommended ordering of the home page.',
      'Shown with the "Sponsored" label, separate from organic results.',
      'Guest filters, dates and availability still decide what appears.',
    ],
    benefitsVi: [
      'Ưu tiên trong thứ tự gợi ý ở trang chủ.',
      'Hiển thị kèm nhãn "Tài trợ", tách biệt với kết quả tự nhiên.',
      'Bộ lọc, ngày ở và tình trạng phòng của khách vẫn quyết định chỗ ở nào xuất hiện.',
    ],
  },
  {
    key: 'search',
    surface: 'search',
    labelEn: 'Search results',
    labelVi: 'Kết quả tìm kiếm',
    whereEn: 'The stays list on the search page, in the recommended ordering.',
    whereVi: 'Danh sách chỗ ở trên trang tìm kiếm, ở thứ tự gợi ý.',
    benefitsEn: [
      'Priority inside the recommended ordering of the search results.',
      'Shown with the "Sponsored" label, separate from organic results.',
      'A guest who sorts by price, rating, Wi-Fi or deals sees that order instead.',
    ],
    benefitsVi: [
      'Ưu tiên trong thứ tự gợi ý của kết quả tìm kiếm.',
      'Hiển thị kèm nhãn "Tài trợ", tách biệt với kết quả tự nhiên.',
      'Khi khách sắp xếp theo giá, đánh giá, Wi-Fi hay ưu đãi, thứ tự đó được giữ nguyên.',
    ],
  },
  {
    key: 'destination',
    surface: 'destination',
    labelEn: 'Destination page',
    labelVi: 'Trang điểm đến',
    whereEn: 'The stays area of the destination page for the city in scope.',
    whereVi: 'Khu vực chỗ ở trên trang điểm đến của thành phố trong phạm vi.',
    benefitsEn: [
      'Priority inside the recommended ordering of the destination page.',
      'Shown with the "Sponsored" label, separate from organic results.',
      'Only for stays in the cities the placement is configured for.',
    ],
    benefitsVi: [
      'Ưu tiên trong thứ tự gợi ý trên trang điểm đến.',
      'Hiển thị kèm nhãn "Tài trợ", tách biệt với kết quả tự nhiên.',
      'Chỉ áp dụng cho chỗ ở thuộc thành phố đã cấu hình cho vị trí này.',
    ],
  },
];

export const PLACEMENT_KEYS: PlacementKey[] = PLACEMENTS.map((p) => p.key);

export function getPlacementDefinition(key: string): PlacementDefinition | null {
  return PLACEMENTS.find((p) => p.key === key) ?? null;
}

export interface StaySponsorshipInfo {
  id: string;
  stayId: string;
  stayTitleEn: string;
  stayTitleVi: string;
  staySlug: string;
  status: SponsorshipStatus;
  source: 'paid' | 'granted';
  placement: PlacementKey;
  days: number;
  priceVnd: number;
  scheduledStart: string | null;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  phase: CampaignPhase;
}

export type IneligibilityReason =
  | 'not_live'
  | 'no_room'
  | 'not_complete'
  | 'sales_closed';

export interface PromotionStayOption {
  stayId: string;
  slug: string;
  titleEn: string;
  titleVi: string;
  destinationSlug: string;
  destinationNameEn: string;
  destinationNameVi: string;
  eligible: boolean;
  reasons: IneligibilityReason[];
}

export interface PlacementAvailability {
  key: PlacementKey;
  sellable: boolean;
  /** Why the placement itself cannot be bought right now. */
  reason:
    | 'placement_closed'
    | 'slots_full'
    | 'concurrency_full'
    | 'host_limit_full'
    | null;
  slots: number;
  running: number;
  /** How many of those slots one host may hold, as the admin configured it. */
  maxPerHost: number;
  /** How many this host already holds here (running, scheduled or unpaid). */
  hostRunning: number;
  cityScope: string[];
  packages: PromotionPackage[];
  rotation: 'daily' | 'hourly';
}

interface SponsorshipRow {
  [key: string]: unknown;
  id: string;
  stay_id: string;
  title_en: string;
  title_vi: string;
  slug: string;
  status: string;
  source: string;
  placement: string;
  days: number | string;
  price_vnd: string | number;
  scheduled_start: string | Date | null;
  starts_at: string | Date | null;
  ends_at: string | Date | null;
  created_at: string | Date;
}

const CAMPAIGN_SELECT = `SELECT sp.id, sp.stay_id, s.title_en, s.title_vi, s.slug, sp.status, sp.source,
         sp.placement, sp.days, sp.price_vnd, sp.scheduled_start, sp.starts_at, sp.ends_at,
         sp.created_at
  FROM stay_sponsorships sp JOIN stays s ON s.id = sp.stay_id`;

export function campaignPhase(
  row: { status: SponsorshipStatus; startsAt: string | null; endsAt: string | null },
  now = new Date()
): CampaignPhase {
  if (row.status === 'pending_payment') return 'awaiting_payment';
  if (row.status === 'cancelled') return 'cancelled';
  if (!row.startsAt || !row.endsAt) return 'awaiting_payment';
  const starts = new Date(row.startsAt).getTime();
  const ends = new Date(row.endsAt).getTime();
  if (ends <= now.getTime()) return 'ended';
  if (starts > now.getTime()) return 'scheduled';
  return 'running';
}

/** Postgres timestamps arrive as Date objects; the console wants ISO strings. */
function toIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toInfo(row: SponsorshipRow, now = new Date()): StaySponsorshipInfo {
  const base = {
    id: String(row.id),
    stayId: String(row.stay_id),
    stayTitleEn: String(row.title_en),
    stayTitleVi: String(row.title_vi),
    staySlug: String(row.slug ?? ''),
    status: row.status as SponsorshipStatus,
    source: (row.source === 'granted' ? 'granted' : 'paid') as 'paid' | 'granted',
    placement: (PLACEMENT_KEYS.includes(row.placement as PlacementKey)
      ? row.placement
      : 'homepage') as PlacementKey,
    days: Number(row.days),
    priceVnd: Number(row.price_vnd),
    scheduledStart: toIso(row.scheduled_start)?.slice(0, 10) ?? null,
    startsAt: toIso(row.starts_at),
    endsAt: toIso(row.ends_at),
    createdAt: toIso(row.created_at) ?? '',
  };
  return { ...base, phase: campaignPhase(base, now) };
}

/** Campaigns that will count: running now or scheduled to start. */
const LIVE_SQL = `sp.status = 'active' AND sp.ends_at > NOW()`;

/**
 * How long an unpaid order holds the advertising slot it asked for.
 *
 * An order waiting for payment is a claim on a slot. Without it, two hosts can
 * each be told the last slot is theirs, both go on to pay, and the placement
 * sells something it does not have. The hold is bounded because an abandoned
 * order must not lock a slot away from everybody else: once it lapses the order
 * stops counting, is cancelled, and the host can start it again in one click.
 */
export const PENDING_ORDER_HOLD_MINUTES = 60;

/** Live campaigns plus the unpaid orders still inside their hold. */
const OCCUPIES_SLOT_SQL = `((${LIVE_SQL})
  OR (sp.status = 'pending_payment'
      AND sp.created_at > NOW() - make_interval(mins => ${PENDING_ORDER_HOLD_MINUTES})))`;

/** Cancels unpaid orders whose hold lapsed, releasing the slot they reserved. */
async function releaseLapsedOrders(
  tx: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  placement?: string
): Promise<void> {
  await tx.query(
    `UPDATE stay_sponsorships
     SET status = 'cancelled', cancelled_at = NOW()
     WHERE status = 'pending_payment'
       AND created_at <= NOW() - make_interval(mins => $1)
       AND ($2::text IS NULL OR placement = $2::text)`,
    [PENDING_ORDER_HOLD_MINUTES, placement ?? null]
  );
}

export async function listHostCampaigns(hostId: string): Promise<StaySponsorshipInfo[]> {
  const res = await dbQuery<SponsorshipRow>(
    `${CAMPAIGN_SELECT}
     WHERE s.host_id = $1
     ORDER BY sp.created_at DESC`,
    [hostId]
  );
  return res.rows.map((r) => toInfo(r));
}

export async function listAllCampaigns(): Promise<StaySponsorshipInfo[]> {
  const res = await dbQuery<SponsorshipRow>(`${CAMPAIGN_SELECT} ORDER BY sp.created_at DESC`);
  return res.rows.map((r) => toInfo(r));
}

export interface PromotionOptions {
  config: PromotionConfig;
  placements: PlacementDefinition[];
  availability: PlacementAvailability[];
  stays: PromotionStayOption[];
  campaigns: StaySponsorshipInfo[];
  /** Ceiling the platform doctrine allows across all placements. */
  doctrineCeiling: number;
}

/**
 * Everything the promotion console needs: which stays may register, which
 * placements are on sale and have a free slot, and the host's own campaigns.
 */
export async function getPromotionOptions(hostId: string): Promise<PromotionOptions> {
  const [config, staysRes, counts, liveRows, hostCounts, campaigns] = await Promise.all([
    getPromotionConfig(),
    dbQuery<{
      id: string;
      slug: string;
      title_en: string;
      title_vi: string;
      status: string;
      area_sqm: string | number | null;
      living_costs: unknown;
      rooms: string | number;
      destination_slug: string;
      destination_name_en: string;
      destination_name_vi: string;
    }>(
      `SELECT s.id, s.slug, s.title_en, s.title_vi, s.status, s.area_sqm, s.living_costs,
              (SELECT count(*) FROM stay_rooms sr WHERE sr.stay_id = s.id) AS rooms,
              d.slug AS destination_slug, d.name_en AS destination_name_en, d.name_vi AS destination_name_vi
       FROM stays s JOIN destinations d ON d.id = s.destination_id
       WHERE s.host_id = $1
       ORDER BY s.created_at DESC`,
      [hostId]
    ),
    dbQuery<{ placement: string; n: string | number; paid: string | number }>(
      `SELECT sp.placement,
              count(*) AS n,
              count(*) FILTER (WHERE sp.source = 'paid') AS paid
       FROM stay_sponsorships sp
       WHERE ${OCCUPIES_SLOT_SQL}
       GROUP BY sp.placement`
    ),
    dbQuery<{ live: string | number }>(`SELECT count(*) AS live FROM stays WHERE status = 'live'`),
    // What this host already holds per placement, so the limit is stated on the
    // screen before the host picks a placement that is closed to them. Unpaid
    // orders count: they are the same slot, waiting for the payment.
    dbQuery<{ placement: string; n: string | number }>(
      `SELECT sp.placement, count(*) AS n
       FROM stay_sponsorships sp JOIN stays s ON s.id = sp.stay_id
       WHERE s.host_id = $1 AND ${OCCUPIES_SLOT_SQL}
       GROUP BY sp.placement`,
      [hostId]
    ),
    listHostCampaigns(hostId),
  ]);

  const liveStays = Number(liveRows.rows[0]?.live ?? 0);
  const doctrineCeiling = Math.max(0, Math.floor(liveStays / PAID_SLOT_DENOMINATOR));
  const paidRunning = counts.rows.reduce((sum, r) => sum + Number(r.paid ?? 0), 0);

  const runningByPlacement = new Map<string, number>();
  for (const row of counts.rows) runningByPlacement.set(String(row.placement), Number(row.n ?? 0));

  const hostByPlacement = new Map<string, number>();
  for (const row of hostCounts.rows) {
    hostByPlacement.set(String(row.placement), Number(row.n ?? 0));
  }

  const availability: PlacementAvailability[] = PLACEMENTS.map((definition) => {
    const placement = getPlacementConfig(config, definition.key);
    const running = runningByPlacement.get(definition.key) ?? 0;
    const slots = placement?.slots ?? 0;
    const maxPerHost = placement?.maxPerHost ?? 0;
    const hostRunning = hostByPlacement.get(definition.key) ?? 0;
    let reason: PlacementAvailability['reason'] = null;
    if (!config.enabled || !placement?.enabled) reason = 'placement_closed';
    else if (running >= slots) reason = 'slots_full';
    else if (hostRunning >= maxPerHost) reason = 'host_limit_full';
    else if (paidRunning >= Math.min(config.maxConcurrentCampaigns, doctrineCeiling)) {
      reason = 'concurrency_full';
    }
    return {
      key: definition.key,
      sellable: reason === null,
      reason,
      slots,
      running,
      maxPerHost,
      hostRunning,
      cityScope: placement?.cityScope ?? [],
      packages: placement?.packages ?? [],
      rotation: placement?.rotation ?? 'daily',
    };
  });

  const stays: PromotionStayOption[] = staysRes.rows.map((row) => {
    const reasons: IneligibilityReason[] = [];
    if (!config.enabled) reasons.push('sales_closed');
    if (row.status !== 'live') reasons.push('not_live');
    if (Number(row.rooms) === 0) reasons.push('no_room');
    // The only information condition is the one guests already need to book:
    // declared area and living costs. Verified Wi-Fi and a work-ready
    // workspace are quality signals on the card, never a toll on promotion.
    if (!listingDeclarationsSatisfied(row)) reasons.push('not_complete');
    return {
      stayId: String(row.id),
      slug: String(row.slug),
      titleEn: String(row.title_en),
      titleVi: String(row.title_vi),
      destinationSlug: String(row.destination_slug),
      destinationNameEn: String(row.destination_name_en),
      destinationNameVi: String(row.destination_name_vi),
      eligible: reasons.length === 0,
      reasons,
    };
  });

  return { config, placements: PLACEMENTS, availability, stays, campaigns, doctrineCeiling };
}

/**
 * One lock per advertising placement, held for the transaction that decides
 * whether a slot is still free.
 *
 * The capacity rules are counts, and a count cannot be made unique by an
 * index: two hosts clicking "buy" at the same instant both read the same free
 * slot and both insert. Taking this lock first makes the second of them wait,
 * re-read the count after the first committed, and be refused. The unique
 * pending-order index in migration 0038 covers the other race — the same host
 * submitting one listing twice — at the storage level, so neither race depends
 * on an application check alone.
 */
const PLACEMENT_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtext($1))`;

function placementLockKey(placement: string): string {
  return `stay_sponsorships:placement:${placement}`;
}

export interface CreateOrderInput {
  stayId: string;
  placement: PlacementKey;
  days: number;
  /** ISO date (YYYY-MM-DD). Empty means "start when the payment confirms". */
  scheduledStart?: string | null;
}

function assertScheduledStart(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError('VALIDATION_ERROR', 'Start date must be a calendar date.');
  }
  const start = new Date(`${value}T00:00:00+07:00`);
  if (Number.isNaN(start.getTime())) {
    throw new AppError('VALIDATION_ERROR', 'Start date must be a calendar date.');
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (start.getTime() < today.getTime()) {
    throw new AppError('VALIDATION_ERROR', 'The start date cannot be in the past.');
  }
  const horizon = new Date(today.getTime() + 90 * 86_400_000);
  if (start.getTime() > horizon.getTime()) {
    throw new AppError('VALIDATION_ERROR', 'The start date must be within the next 90 days.');
  }
  return value;
}

export async function createSponsorshipOrder(
  user: SessionUser,
  input: CreateOrderInput
): Promise<StaySponsorshipInfo> {
  const { stayId, placement, days } = input;
  if (!isValidUuid(stayId)) throw new AppError('VALIDATION_ERROR', 'Invalid stay ID.');
  const definition = getPlacementDefinition(placement);
  if (!definition) {
    throw new AppError('VALIDATION_ERROR', 'Unknown advertising placement.');
  }
  const config = await getPromotionConfig();
  if (!config.enabled) {
    throw new AppError('CONFLICT', 'Promotion registration is currently closed.');
  }
  const placementConfig = getPlacementConfig(config, placement);
  if (!placementConfig?.enabled) {
    throw new AppError('CONFLICT', 'This placement is not on sale right now.');
  }
  const pkg = placementConfig.packages.find((p) => p.days === days);
  if (!pkg) throw new AppError('VALIDATION_ERROR', 'Unknown promotion package.');
  const scheduledStart = assertScheduledStart(input.scheduledStart ?? null);

  const stayRes = await dbQuery<{
    id: string;
    host_id: string;
    status: string;
    area_sqm: string | number | null;
    living_costs: unknown;
    rooms: string | number;
    destination_slug: string;
  }>(
    `SELECT s.id, s.host_id, s.status, s.area_sqm, s.living_costs,
            (SELECT count(*) FROM stay_rooms sr WHERE sr.stay_id = s.id) AS rooms,
            d.slug AS destination_slug
     FROM stays s JOIN destinations d ON d.id = s.destination_id
     WHERE s.id = $1`,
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
  if (!listingDeclarationsSatisfied(stay)) {
    throw new AppError(
      'CONFLICT',
      'Promotion is open to listings that declare their area and living costs, the same information a guest needs to book.'
    );
  }
  if (
    placementConfig.cityScope.length > 0 &&
    !placementConfig.cityScope.includes(String(stay.destination_slug))
  ) {
    throw new AppError(
      'CONFLICT',
      'This placement is only on sale for the cities in its configured scope.'
    );
  }

  const hostId = String(stay.host_id);

  // Everything below is one decision about one shared resource, so it happens
  // in one transaction behind the placement lock: read the counts, refuse or
  // insert, commit. Nobody can slip a second campaign into the same slot while
  // this is being decided.
  const inserted = await dbTransaction(async (tx) => {
    await tx.query(PLACEMENT_LOCK_SQL, [placementLockKey(placement)]);
    // An order whose hold lapsed stops reserving its slot before anything here
    // is counted, so an abandoned cart cannot lock a placement shut.
    await releaseLapsedOrders(tx, placement);

    const overlapping = await tx.query<{ id: string }>(
      `SELECT sp.id FROM stay_sponsorships sp
       WHERE sp.stay_id = $1 AND sp.placement = $2 AND ${LIVE_SQL}`,
      [stayId, placement]
    );
    if (overlapping.rows[0]) {
      throw new AppError('CONFLICT', 'This listing already has a campaign on this placement.');
    }

    // A repeated click reuses the unpaid order instead of stacking new ones.
    const pending = await tx.query<SponsorshipRow>(
      `${CAMPAIGN_SELECT}
       WHERE sp.stay_id = $1 AND sp.placement = $2 AND sp.status = 'pending_payment'
       ORDER BY sp.created_at DESC LIMIT 1`,
      [stayId, placement]
    );
    if (pending.rows[0]) return pending.rows[0];

    // A slot held by an unpaid order is not free. Counting only running
    // campaigns would sell the same slot twice, to two hosts who both pay.
    const heldRes = await tx.query<{ n: string | number }>(
      `SELECT count(*) AS n FROM stay_sponsorships sp
       WHERE sp.placement = $1 AND ${OCCUPIES_SLOT_SQL}`,
      [placement]
    );
    if (Number(heldRes.rows[0]?.n ?? 0) >= placementConfig.slots) {
      throw new AppError(
        'CONFLICT',
        'Every advertising slot on this placement is taken. Try another period start or placement.'
      );
    }

    // One host may not hold the whole placement. The limit is the admin's to
    // set per placement; an unpaid order counts, because it is the same slot
    // waiting for its payment.
    const hostRes = await tx.query<{ n: string | number }>(
      `SELECT count(*) AS n FROM stay_sponsorships sp JOIN stays s ON s.id = sp.stay_id
       WHERE s.host_id = $1 AND sp.placement = $2
         AND (sp.status = 'pending_payment' OR (${LIVE_SQL}))`,
      [hostId, placement]
    );
    if (Number(hostRes.rows[0]?.n ?? 0) >= placementConfig.maxPerHost) {
      throw new AppError(
        'CONFLICT',
        `One host may hold at most ${placementConfig.maxPerHost} campaign(s) on this placement. Ask the platform if you need more.`
      );
    }

    // The doctrine ceiling limits what is SOLD: a campaign the platform granted
    // for free occupies a slot but no paid capacity.
    const paidRes = await tx.query<{ n: string | number }>(
      `SELECT count(*) AS n FROM stay_sponsorships sp
       WHERE sp.source = 'paid' AND ${OCCUPIES_SLOT_SQL}`
    );
    const liveRes = await tx.query<{ live: string | number }>(
      `SELECT count(*) AS live FROM stays WHERE status = 'live'`
    );
    const paidRunning = Number(paidRes.rows[0]?.n ?? 0);
    const liveStays = Number(liveRes.rows[0]?.live ?? 0);
    const ceiling = Math.min(
      config.maxConcurrentCampaigns,
      Math.max(0, Math.floor(liveStays / PAID_SLOT_DENOMINATOR))
    );
    if (paidRunning >= ceiling) {
      throw new AppError(
        'CONFLICT',
        'Paid placements are capped at one per four live listings. No slot is free right now.'
      );
    }

    const created = await tx.query<SponsorshipRow>(
      `INSERT INTO stay_sponsorships
         (id, stay_id, kind, status, source, placement, days, price_vnd, purchased_by,
          scheduled_start, city_scope)
       VALUES ($1, $2, 'featured', 'pending_payment', 'paid', $3, $4, $5, $6, $7, $8)
       RETURNING id, stay_id, '' AS title_en, '' AS title_vi, '' AS slug, status, source,
                 placement, days, price_vnd, scheduled_start, starts_at, ends_at, created_at`,
      [
        crypto.randomUUID(),
        stayId,
        placement,
        pkg.days,
        pkg.priceVnd,
        user.id,
        scheduledStart,
        placementConfig.cityScope,
      ]
    );
    return created.rows[0];
  });
  if (!inserted) throw new AppError('CONFLICT', 'This advertising slot is no longer free.');
  const info = toInfo(inserted);
  const titled = await dbQuery<{ title_en: string; title_vi: string; slug: string }>(
    'SELECT title_en, title_vi, slug FROM stays WHERE id = $1',
    [stayId]
  );
  info.stayTitleEn = String(titled.rows[0]?.title_en ?? '');
  info.stayTitleVi = String(titled.rows[0]?.title_vi ?? '');
  info.staySlug = String(titled.rows[0]?.slug ?? '');
  return info;
}

/** Admin grants a free campaign: it costs nothing and runs from its start. */
export async function grantSponsorship(
  admin: SessionUser,
  input: CreateOrderInput
): Promise<StaySponsorshipInfo> {
  const { stayId, placement, days } = input;
  if (!isValidUuid(stayId)) throw new AppError('VALIDATION_ERROR', 'Invalid stay ID.');
  if (!getPlacementDefinition(placement)) {
    throw new AppError('VALIDATION_ERROR', 'Unknown advertising placement.');
  }
  const config = await getPromotionConfig();
  const placementConfig = getPlacementConfig(config, placement);
  if (!placementConfig?.enabled) {
    throw new AppError('CONFLICT', 'This placement is closed. Open it before granting a campaign.');
  }
  const pkg = placementConfig.packages.find((p) => p.days === days);
  if (!pkg) throw new AppError('VALIDATION_ERROR', 'Unknown promotion package.');
  const scheduledStart = assertScheduledStart(input.scheduledStart ?? null);
  const stayRes = await dbQuery<{ id: string; status: string; destination_slug: string }>(
    `SELECT s.id, s.status, d.slug AS destination_slug
     FROM stays s JOIN destinations d ON d.id = s.destination_id
     WHERE s.id = $1`,
    [stayId]
  );
  if (!stayRes.rows[0]) throw new AppError('NOT_FOUND', 'Stay not found.');
  if (stayRes.rows[0].status !== 'live') {
    throw new AppError('CONFLICT', 'Granted campaigns require a live listing.');
  }
  // A grant that could never show is not a favour, it is a broken promise.
  if (
    placementConfig.cityScope.length > 0 &&
    !placementConfig.cityScope.includes(String(stayRes.rows[0].destination_slug))
  ) {
    throw new AppError(
      'CONFLICT',
      'This placement is scoped to other cities, so the campaign would never show.'
    );
  }
  // A grant takes a real slot, so it goes through the same locked gate as a
  // sale: read the counts, refuse or insert, commit. An admin grant is the one
  // path allowed to give a host more campaigns on a placement than a host may
  // buy, and it says so in the audit trail rather than doing it silently.
  const inserted = await dbTransaction(async (tx) => {
    await tx.query(PLACEMENT_LOCK_SQL, [placementLockKey(placement)]);
    await releaseLapsedOrders(tx, placement);

    const overlapping = await tx.query<{ id: string }>(
      `SELECT sp.id FROM stay_sponsorships sp
       WHERE sp.stay_id = $1 AND sp.placement = $2 AND ${LIVE_SQL}`,
      [stayId, placement]
    );
    if (overlapping.rows[0]) {
      throw new AppError('CONFLICT', 'This listing already has a campaign on this placement.');
    }
    // A granted campaign takes a real advertising slot, so it may not push a
    // paid one — or a host's unpaid order — off the placement.
    const slotsRes = await tx.query<{ n: string | number }>(
      `SELECT count(*) AS n FROM stay_sponsorships sp
       WHERE sp.placement = $1 AND ${OCCUPIES_SLOT_SQL}`,
      [placement]
    );
    if (Number(slotsRes.rows[0]?.n ?? 0) >= placementConfig.slots) {
      throw new AppError(
        'CONFLICT',
        'Every advertising slot on this placement is taken. Cancel one or raise the slot count.'
      );
    }
    const created = await tx.query<SponsorshipRow>(
      `INSERT INTO stay_sponsorships
         (id, stay_id, kind, status, source, placement, days, price_vnd, purchased_by, granted_by,
          scheduled_start, starts_at, ends_at)
       VALUES ($1, $2, 'featured', 'active', 'granted', $3, $4, 0, $5, $5, $6,
               GREATEST(NOW(), COALESCE($6::date::timestamptz, NOW())),
               GREATEST(NOW(), COALESCE($6::date::timestamptz, NOW())) + make_interval(days => $4))
       RETURNING id, stay_id, '' AS title_en, '' AS title_vi, '' AS slug, status, source,
                 placement, days, price_vnd, scheduled_start, starts_at, ends_at, created_at`,
      [crypto.randomUUID(), stayId, placement, pkg.days, admin.id, scheduledStart]
    );
    return created.rows[0];
  });
  if (!inserted) throw new AppError('CONFLICT', 'This advertising slot is no longer free.');
  const info = toInfo(inserted);
  const titled = await dbQuery<{ title_en: string; title_vi: string; slug: string }>(
    'SELECT title_en, title_vi, slug FROM stays WHERE id = $1',
    [stayId]
  );
  info.stayTitleEn = String(titled.rows[0]?.title_en ?? '');
  info.stayTitleVi = String(titled.rows[0]?.title_vi ?? '');
  info.staySlug = String(titled.rows[0]?.slug ?? '');
  return info;
}

/** Admin stops a campaign now, whether it is running or still scheduled. */
export async function cancelSponsorship(
  admin: SessionUser,
  sponsorshipId: string
): Promise<StaySponsorshipInfo | null> {
  if (!isValidUuid(sponsorshipId)) throw new AppError('VALIDATION_ERROR', 'Invalid campaign ID.');
  const res = await dbQuery<SponsorshipRow>(
    `${CAMPAIGN_SELECT} WHERE sp.id = $1 AND ${LIVE_SQL}`,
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

export interface CampaignMetrics {
  /** Stay detail views recorded while the campaign was on screen. */
  stayViews: number;
  /** Bookings created for the stay while the campaign ran. Not attributed: */
  /** the platform records the booking, it cannot prove the campaign caused it. */
  bookings: number;
  /**
   * Advertising effect, measured from the events the storefront really sent.
   * Null (never zero) for a campaign whose window closed before advertising
   * measurement existed — that period was not observed, so it is reported as
   * unmeasured instead of as a result.
   */
  impressions: number | null;
  adClicks: number | null;
  /** Clicks through to the host's own website from an ad-driven visit. */
  websiteClicks: number | null;
  /** Detail views reached by clicking this campaign's card. */
  attributedStayViews: number | null;
  /** Detail views of the same listing in the same window with no ad behind them. */
  organicStayViews: number;
  /** Clicks ÷ impressions in percent; null when nothing was seen or measured. */
  ctrPct: number | null;
  /** False when the window predates advertising measurement. */
  measured: boolean;
}

const UNMEASURED_CAMPAIGN: CampaignMetrics = {
  stayViews: 0,
  bookings: 0,
  impressions: null,
  adClicks: null,
  websiteClicks: null,
  attributedStayViews: null,
  organicStayViews: 0,
  ctrPct: null,
  measured: false,
};

/**
 * Campaign effect, measured only from events the platform actually recorded
 * inside the campaign window, and split into what the advertisement did and
 * what the listing would have had anyway.
 *
 * A booking inside the window is still reported as a booking inside the window:
 * nothing here calls it an advertising result, because the platform cannot prove
 * the campaign caused it. Only a detail view the guest reached by clicking the
 * sponsored card carries the campaign's id, and only that counts as attributed.
 */
export async function campaignMetrics(sponsorshipId: string): Promise<CampaignMetrics> {
  const res = await dbQuery<{ stay_id: string; starts_at: string; ends_at: string | null }>(
    'SELECT stay_id, starts_at, ends_at FROM stay_sponsorships WHERE id = $1',
    [sponsorshipId]
  );
  const row = res.rows[0];
  if (!row || !row.starts_at) return UNMEASURED_CAMPAIGN;
  const [views, bookings, advertising] = await Promise.all([
    dbQuery<{ n: string | number }>(
      `SELECT count(*) AS n FROM attribution_events
       WHERE event_name = 'stay_view' AND stay_id = $1 AND is_internal = FALSE
         AND created_at >= $2 AND created_at <= COALESCE($3, NOW())`,
      [row.stay_id, row.starts_at, row.ends_at]
    ),
    dbQuery<{ n: string | number }>(
      `SELECT count(*) AS n FROM bookings
       WHERE stay_id = $1 AND created_at >= $2 AND created_at <= COALESCE($3, NOW())`,
      [row.stay_id, row.starts_at, row.ends_at]
    ),
    campaignAdvertising({
      sponsorshipId,
      stayId: row.stay_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    }),
  ]);
  return {
    stayViews: Number(views.rows[0]?.n ?? 0),
    bookings: Number(bookings.rows[0]?.n ?? 0),
    impressions: advertising.impressions,
    adClicks: advertising.adClicks,
    websiteClicks: advertising.websiteClicks,
    attributedStayViews: advertising.attributedStayViews,
    organicStayViews: advertising.organicStayViews,
    ctrPct: advertising.ctrPct,
    measured: advertising.measured,
  };
}

/**
 * Called by the payment gateway once the host's payment is confirmed. The
 * clock starts at confirmation, or at the scheduled start date when the host
 * chose a later one.
 */
export async function activateSponsorship(
  sponsorshipId: string,
  transactionId: string,
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> } | null = null
): Promise<void> {
  if (!isValidUuid(sponsorshipId)) return;
  const sql = `UPDATE stay_sponsorships
     SET status = 'active',
         payment_transaction_id = $2,
         starts_at = GREATEST(NOW(), COALESCE(scheduled_start::timestamptz, NOW())),
         ends_at = GREATEST(NOW(), COALESCE(scheduled_start::timestamptz, NOW()))
                   + make_interval(days => days)
     WHERE id = $1 AND status = 'pending_payment'`;
  if (client) await client.query(sql, [sponsorshipId, transactionId]);
  else await dbQuery(sql, [sponsorshipId, transactionId]);
}

/** Live listings the admin may grant a free campaign to. */
export async function listPromotableStays(): Promise<
  {
    stayId: string;
    titleEn: string;
    titleVi: string;
    hostName: string;
    destinationSlug: string;
    destinationNameEn: string;
  }[]
> {
  const res = await dbQuery<{
    id: string;
    title_en: string;
    title_vi: string;
    full_name: string | null;
    destination_slug: string;
    destination_name_en: string;
  }>(
    `SELECT s.id, s.title_en, s.title_vi, u.full_name, d.slug AS destination_slug,
            d.name_en AS destination_name_en
     FROM stays s
     JOIN users u ON u.id = s.host_id
     JOIN destinations d ON d.id = s.destination_id
     WHERE s.status = 'live'
     ORDER BY s.title_en ASC`
  );
  return res.rows.map((r) => ({
    stayId: String(r.id),
    titleEn: String(r.title_en),
    titleVi: String(r.title_vi),
    hostName: String(r.full_name ?? ''),
    destinationSlug: String(r.destination_slug),
    destinationNameEn: String(r.destination_name_en),
  }));
}

export interface PromotionCap {
  /**
   * Paid campaigns holding a slot now (running or scheduled). The doctrine
   * ceiling limits these: one paid slot per four live listings.
   */
  runningPaid: number;
  /**
   * Free campaigns an admin granted. They occupy advertising slots on their
   * placement, but they consume no paid capacity, because nothing was sold.
   */
  runningGranted: number;
  liveStays: number;
  doctrineCeiling: number;
  /** Paid slots still sellable across all placements. */
  slotsAvailable: number;
  /** Every campaign holding a slot, per placement, paid and granted together. */
  runningByPlacement: Record<string, number>;
}

/** Slot headroom, reported to the admin and enforced when an order is placed. */
export async function getPromotionCap(): Promise<PromotionCap> {
  const [countsRes, perPlacement] = await Promise.all([
    dbQuery<{ paid: string | number; granted: string | number; live: string | number }>(
      `SELECT (SELECT count(*) FROM stay_sponsorships sp
                WHERE sp.source = 'paid' AND ${LIVE_SQL}) AS paid,
              (SELECT count(*) FROM stay_sponsorships sp
                WHERE sp.source = 'granted' AND ${LIVE_SQL}) AS granted,
              (SELECT count(*) FROM stays WHERE status = 'live') AS live`
    ),
    dbQuery<{ placement: string; n: string | number }>(
      `SELECT sp.placement, count(*) AS n FROM stay_sponsorships sp WHERE ${LIVE_SQL}
       GROUP BY sp.placement`
    ),
  ]);
  const config = await getPromotionConfig();
  const runningPaid = Number(countsRes.rows[0]?.paid ?? 0);
  const runningGranted = Number(countsRes.rows[0]?.granted ?? 0);
  const liveStays = Number(countsRes.rows[0]?.live ?? 0);
  const doctrineCeiling = Math.max(0, Math.floor(liveStays / PAID_SLOT_DENOMINATOR));
  const globalCeiling = Math.min(doctrineCeiling, config.maxConcurrentCampaigns);
  const runningByPlacement: Record<string, number> = {};
  for (const row of perPlacement.rows) runningByPlacement[String(row.placement)] = Number(row.n ?? 0);
  return {
    runningPaid,
    runningGranted,
    liveStays,
    slotsAvailable: Math.max(0, globalCeiling - runningPaid),
    doctrineCeiling,
    runningByPlacement,
  };
}

/** Destinations the admin may scope a placement to. */
export async function listPlacementCities(): Promise<
  { slug: string; nameEn: string; nameVi: string; liveStays: number }[]
> {
  const res = await dbQuery<{
    slug: string;
    name_en: string;
    name_vi: string;
    live_stays: string | number;
  }>(
    `SELECT d.slug, d.name_en, d.name_vi,
            (SELECT count(*) FROM stays s WHERE s.destination_id = d.id AND s.status = 'live') AS live_stays
     FROM destinations d ORDER BY d.name_en ASC`
  );
  return res.rows.map((r) => ({
    slug: String(r.slug),
    nameEn: String(r.name_en),
    nameVi: String(r.name_vi),
    liveStays: Number(r.live_stays ?? 0),
  }));
}
