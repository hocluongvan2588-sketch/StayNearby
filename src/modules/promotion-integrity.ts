import { dbQuery } from '@/lib/db';
import { maybeSendResendEmail } from '@/modules/notifications';
import { isValidUuid } from '@/lib/dates';
import { searchStays } from '@/modules/catalog';
import {
  getPlacementConfig,
  getPromotionConfig,
  PLACEMENT_KEYS,
  type PlacementKey,
} from '@/modules/platform-settings';

/**
 * Campaign delivery integrity (owner plan 2026-12-06, item 2).
 *
 * A host bought a placement for a listing. This module answers one question
 * about every campaign that is supposed to be running: can that listing appear
 * on that placement right now? When it cannot, the reason is recorded with the
 * facts that show it — the listing's status, its moderation reason, its rooms
 * and listed packages, the placement's own state — and the host and the admin
 * are told.
 *
 * What this module never does: pause a campaign, extend it, or refund it. Those
 * are money decisions and they wait for the owner's approval of
 * docs/PROMOTION_LIFECYCLE_PROPOSAL.md. An alert here changes no campaign row.
 *
 * A listing that is simply sold out for the dates a guest searched is not a
 * delivery problem, so it is never an alert: the probe below is deliberately
 * undated, which asks "could this listing appear at all" instead of "is it free
 * on the 14th".
 */

export type DeliveryAlertCause =
  | 'host_stopped_showing'
  | 'suspended_for_violation'
  | 'no_room_or_package'
  | 'placement_discontinued'
  | 'placement_scope_changed'
  | 'campaign_not_applied'
  | 'platform_error';

/** Statuses that mean moderation took the listing off the marketplace. */
const MODERATION_STATUSES = new Set(['suspended', 'limited', 'rejected']);

/** Statuses that mean the listing is not on the guest-facing marketplace. */
const OFF_MARKET_STATUSES = new Set([
  'draft',
  'pending_review',
  'paused',
  'archived',
  'suspended',
  'limited',
  'rejected',
]);

export interface DeliveryAlert {
  id: string;
  sponsorshipId: string;
  cause: DeliveryAlertCause;
  detailEn: string;
  detailVi: string;
  stayStatus: string;
  placement: string;
  rooms: number;
  listedPackages: number;
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
  hostNotifiedAt: string | null;
  adminNotifiedAt: string | null;
  /** Present when the alert was written by this run. */
  stayTitleEn?: string;
  stayTitleVi?: string;
  hostEmail?: string;
}

export interface DeliveryAuditResult {
  campaignsChecked: number;
  delivering: number;
  alertsRaised: DeliveryAlert[];
  alertsResolved: number;
}

interface CampaignFacts {
  city_scope: string[] | null;
  sponsorship_id: string;
  placement: string;
  stay_id: string;
  title_en: string;
  title_vi: string;
  host_id: string;
  host_email: string;
  stay_status: string;
  moderation_reason: string;
  destination_slug: string;
  rooms: string | number;
  listed_packages: string | number;
}

const CAUSE_COPY: Record<DeliveryAlertCause, { en: string; vi: string }> = {
  host_stopped_showing: {
    en: 'The listing is not published, so the campaign cannot be shown to guests.',
    vi: 'Chỗ ở đang không được đăng, nên chiến dịch không thể hiển thị với khách.',
  },
  suspended_for_violation: {
    en: 'The listing was taken off the marketplace by moderation, so the campaign cannot be shown.',
    vi: 'Chỗ ở đã bị hạ khỏi sàn bởi bộ phận kiểm duyệt, nên chiến dịch không thể hiển thị.',
  },
  no_room_or_package: {
    en: 'The listing has no room or no package on sale, so it cannot appear in guest results.',
    vi: 'Chỗ ở không còn phòng hoặc gói nào đang bán, nên không thể xuất hiện trong kết quả tìm kiếm.',
  },
  placement_discontinued: {
    en: 'This advertising placement is closed or has no slot, so the campaign cannot be delivered.',
    vi: 'Vị trí quảng cáo này đã đóng hoặc không còn slot, nên chiến dịch không thể chạy.',
  },
  placement_scope_changed: {
    en: 'This placement no longer covers the city of the listing, so the campaign cannot be delivered.',
    vi: 'Vị trí này không còn áp dụng cho thành phố của chỗ ở, nên chiến dịch không thể chạy.',
  },
  campaign_not_applied: {
    en: 'The listing appears in guest results but without its sponsored position. This is a Stayora fault.',
    vi: 'Chỗ ở có xuất hiện trong kết quả nhưng không ở vị trí tài trợ. Đây là lỗi của Stayora.',
  },
  platform_error: {
    en: 'The listing should be showing and is not, and no setting explains it. This is a Stayora fault.',
    vi: 'Chỗ ở lẽ ra đang hiển thị nhưng không thấy, và không có thiết lập nào giải thích được. Đây là lỗi của Stayora.',
  },
};

/**
 * Inspects every campaign that is meant to be running and records what blocks
 * the ones that are not. `sponsorshipId` narrows the audit to one campaign,
 * which is what the console does when a host opens a single campaign.
 */
export async function auditCampaignDelivery(
  opts: { sponsorshipId?: string | null } = {}
): Promise<DeliveryAuditResult> {
  const config = await getPromotionConfig();
  const scope = opts.sponsorshipId && isValidUuid(opts.sponsorshipId) ? opts.sponsorshipId : null;

  const campaigns = await dbQuery<CampaignFacts & { [key: string]: unknown }>(
    `SELECT sp.id AS sponsorship_id, sp.placement, sp.city_scope,
            s.id AS stay_id, s.title_en, s.title_vi,
            s.host_id, u.email AS host_email, s.status AS stay_status,
            s.moderation_reason, d.slug AS destination_slug,
            (SELECT count(*) FROM stay_rooms sr WHERE sr.stay_id = s.id) AS rooms,
            (SELECT count(*) FROM stay_packages sp2
              WHERE sp2.stay_id = s.id AND sp2.is_listed = TRUE) AS listed_packages
     FROM stay_sponsorships sp
     JOIN stays s ON s.id = sp.stay_id
     JOIN users u ON u.id = s.host_id
     JOIN destinations d ON d.id = s.destination_id
     -- Only campaigns whose window has really begun. A scheduled campaign is
     -- meant to be invisible until its start, so auditing it would report the
     -- platform for behaving exactly as it was sold.
     WHERE sp.status = 'active' AND sp.starts_at <= NOW() AND sp.ends_at > NOW()
       AND ($1::uuid IS NULL OR sp.id = $1::uuid)`,
    [scope]
  );

  const raised: DeliveryAlert[] = [];
  const healthy: string[] = [];
  // One undated probe per placement, shared by every campaign on it: the probe
  // asks what the surface really returns, which is the only honest answer to
  // "is this campaign being delivered".
  const surfaces = new Map<PlacementKey, Awaited<ReturnType<typeof searchStays>>>();

  for (const row of campaigns.rows) {
    const placement = (PLACEMENT_KEYS.includes(row.placement as PlacementKey)
      ? row.placement
      : null) as PlacementKey | null;
    const rooms = Number(row.rooms ?? 0);
    const listedPackages = Number(row.listed_packages ?? 0);
    const placementConfig = placement ? getPlacementConfig(config, placement) : null;

    let cause: DeliveryAlertCause | null = null;
    let detailEn = '';
    let detailVi = '';

    if (!placement) {
      cause = 'platform_error';
      detailEn = `Unknown placement "${row.placement}" on a running campaign.`;
      detailVi = `Vị trí "${row.placement}" không xác định trên một chiến dịch đang chạy.`;
    } else if (!config.enabled || !placementConfig?.enabled || (placementConfig?.slots ?? 0) <= 0) {
      cause = 'placement_discontinued';
      detailEn = !config.enabled
        ? 'Promotion sales are closed platform-wide.'
        : !placementConfig?.enabled
          ? `Placement "${placement}" is switched off.`
          : `Placement "${placement}" has 0 slots.`;
      detailVi = !config.enabled
        ? 'Toàn bộ dịch vụ quảng bá đang đóng.'
        : !placementConfig?.enabled
          ? `Vị trí "${placement}" đang tắt.`
          : `Vị trí "${placement}" có 0 slot.`;
    } else if (!scopeCovers(row, placementConfig?.cityScope ?? [])) {
      // Two scopes decide this, and the storefront applies both: the cities the
      // placement is sold for today, and the cities recorded on the campaign
      // when it was sold. A listing outside either one cannot be shown.
      const campaignScope = Array.isArray(row.city_scope) ? row.city_scope.map(String) : [];
      const soldFor = campaignScope.length > 0 ? campaignScope : (placementConfig?.cityScope ?? []);
      cause = 'placement_scope_changed';
      detailEn = `This placement is sold for ${soldFor.join(', ')}; the listing is in ${String(row.destination_slug)}.`;
      detailVi = `Vị trí này được bán cho ${soldFor.join(', ')}; chỗ ở đang ở ${String(row.destination_slug)}.`;
    } else if (MODERATION_STATUSES.has(row.stay_status)) {
      cause = 'suspended_for_violation';
      detailEn = `Listing status "${row.stay_status}"${row.moderation_reason ? `: ${row.moderation_reason}` : '.'}`;
      detailVi = `Trạng thái chỗ ở "${row.stay_status}"${row.moderation_reason ? `: ${row.moderation_reason}` : '.'}`;
    } else if (OFF_MARKET_STATUSES.has(row.stay_status)) {
      cause = 'host_stopped_showing';
      detailEn = `Listing status "${row.stay_status}".`;
      detailVi = `Trạng thái chỗ ở "${row.stay_status}".`;
    } else if (rooms === 0 || listedPackages === 0) {
      cause = 'no_room_or_package';
      detailEn = `${rooms} room(s), ${listedPackages} package(s) on sale.`;
      detailVi = `${rooms} phòng, ${listedPackages} gói đang bán.`;
    } else {
      // Everything a setting could explain is fine, so ask the surface itself.
      let surface = surfaces.get(placement);
      if (!surface) {
        surface = await searchStays({ sort: 'featured', surface: placement });
        surfaces.set(placement, surface);
      }
      const card = surface.find((item) => item.id === String(row.stay_id));
      if (!card) {
        cause = 'platform_error';
        detailEn = `The listing is live with ${rooms} room(s) and ${listedPackages} package(s) on sale, but the ${placement} surface does not return it.`;
        detailVi = `Chỗ ở đang đăng với ${rooms} phòng và ${listedPackages} gói đang bán, nhưng bề mặt ${placement} không trả về nó.`;
      } else if (!card.sponsored || card.sponsoredId !== String(row.sponsorship_id)) {
        cause = 'campaign_not_applied';
        detailEn = `The ${placement} surface returns the listing without this campaign's sponsored position.`;
        detailVi = `Bề mặt ${placement} trả về chỗ ở nhưng không kèm vị trí tài trợ của chiến dịch này.`;
      }
    }

    if (!cause) {
      healthy.push(String(row.sponsorship_id));
      continue;
    }

    const alert = await upsertAlert({
      sponsorshipId: String(row.sponsorship_id),
      cause,
      detailEn: detailEn || CAUSE_COPY[cause].en,
      detailVi: detailVi || CAUSE_COPY[cause].vi,
      stayStatus: String(row.stay_status),
      placement: String(row.placement),
      rooms,
      listedPackages,
    });
    raised.push({
      ...alert,
      stayTitleEn: String(row.title_en ?? ''),
      stayTitleVi: String(row.title_vi ?? ''),
      hostEmail: String(row.host_email ?? ''),
    });
  }

  // A campaign that delivers again closes its alerts, so the consoles show the
  // present and not a history of fixed problems.
  let resolved = 0;
  for (const sponsorshipId of healthy) {
    const res = await dbQuery<{ id: string }>(
      `UPDATE promotion_delivery_alerts
       SET resolved_at = NOW()
       WHERE sponsorship_id = $1 AND resolved_at IS NULL
       RETURNING id`,
      [sponsorshipId]
    );
    resolved += res.rows.length;
  }

  // A campaign that is no longer running has no delivery to protect, so its
  // open alerts are history: close them instead of leaving a console showing a
  // problem that has already gone away with the campaign.
  const lapsed = await dbQuery<{ id: string }>(
    `UPDATE promotion_delivery_alerts pda
     SET resolved_at = NOW()
     FROM stay_sponsorships sp
     WHERE sp.id = pda.sponsorship_id
       AND pda.resolved_at IS NULL
       AND (sp.status <> 'active' OR sp.ends_at <= NOW())
     RETURNING pda.id`
  );
  resolved += lapsed.rows.length;

  return {
    campaignsChecked: campaigns.rows.length,
    delivering: healthy.length,
    alertsRaised: raised,
    alertsResolved: resolved,
  };
}

/** True when every scope that applies to this campaign covers the listing's city. */
function scopeCovers(
  row: CampaignFacts & { [key: string]: unknown },
  placementScope: string[]
): boolean {
  const city = String(row.destination_slug ?? '');
  const campaignScope = Array.isArray(row.city_scope) ? row.city_scope.map(String) : [];
  if (placementScope.length > 0 && !placementScope.includes(city)) return false;
  if (campaignScope.length > 0 && !campaignScope.includes(city)) return false;
  return true;
}

async function upsertAlert(params: {
  sponsorshipId: string;
  cause: DeliveryAlertCause;
  detailEn: string;
  detailVi: string;
  stayStatus: string;
  placement: string;
  rooms: number;
  listedPackages: number;
}): Promise<DeliveryAlert> {
  const res = await dbQuery<DeliveryAlertRow>(
    `INSERT INTO promotion_delivery_alerts AS pda
       (sponsorship_id, cause, detail_en, detail_vi, stay_status, placement, rooms, listed_packages)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (sponsorship_id, cause) WHERE resolved_at IS NULL
     DO UPDATE SET
       detail_en = EXCLUDED.detail_en,
       detail_vi = EXCLUDED.detail_vi,
       stay_status = EXCLUDED.stay_status,
       placement = EXCLUDED.placement,
       rooms = EXCLUDED.rooms,
       listed_packages = EXCLUDED.listed_packages,
       occurrences = pda.occurrences + 1,
       last_seen_at = NOW()
     RETURNING id, sponsorship_id, cause, detail_en, detail_vi, stay_status, placement,
               rooms, listed_packages, occurrences, first_seen_at, last_seen_at,
               host_notified_at, admin_notified_at`,
    [
      params.sponsorshipId,
      params.cause,
      params.detailEn.slice(0, 1000),
      params.detailVi.slice(0, 1000),
      params.stayStatus.slice(0, 40),
      params.placement.slice(0, 32),
      params.rooms,
      params.listedPackages,
    ]
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error('delivery alert was not recorded');
  }
  return toAlert(row);
}

interface DeliveryAlertRow {
  [key: string]: unknown;
  id: string;
  sponsorship_id: string;
  cause: string;
  detail_en: string;
  detail_vi: string;
  stay_status: string;
  placement: string;
  rooms: string | number;
  listed_packages: string | number;
  occurrences: string | number;
  first_seen_at: string | Date;
  last_seen_at: string | Date;
  host_notified_at: string | Date | null;
  admin_notified_at: string | Date | null;
}

function toAlert(row: DeliveryAlertRow): DeliveryAlert {
  return {
    id: String(row.id),
    sponsorshipId: String(row.sponsorship_id),
    cause: row.cause as DeliveryAlertCause,
    detailEn: String(row.detail_en ?? ''),
    detailVi: String(row.detail_vi ?? ''),
    stayStatus: String(row.stay_status ?? ''),
    placement: String(row.placement ?? ''),
    rooms: Number(row.rooms ?? 0),
    listedPackages: Number(row.listed_packages ?? 0),
    occurrences: Number(row.occurrences ?? 1),
    firstSeenAt: toIso(row.first_seen_at),
    lastSeenAt: toIso(row.last_seen_at),
    hostNotifiedAt: row.host_notified_at ? toIso(row.host_notified_at) : null,
    adminNotifiedAt: row.admin_notified_at ? toIso(row.admin_notified_at) : null,
  };
}

function toIso(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/** Open alerts, newest first, for one host or for the whole platform. */
export async function listOpenDeliveryAlerts(
  opts: { hostId?: string | null } = {}
): Promise<DeliveryAlert[]> {
  const hostId = opts.hostId ?? null;
  const res = await dbQuery<DeliveryAlertRow>(
    `SELECT pda.id, pda.sponsorship_id, pda.cause, pda.detail_en, pda.detail_vi, pda.stay_status,
            pda.placement, pda.rooms, pda.listed_packages, pda.occurrences,
            pda.first_seen_at, pda.last_seen_at, pda.host_notified_at, pda.admin_notified_at
     FROM promotion_delivery_alerts pda
     JOIN stay_sponsorships sp ON sp.id = pda.sponsorship_id
     JOIN stays s ON s.id = sp.stay_id
     WHERE pda.resolved_at IS NULL
       AND ($1::uuid IS NULL OR s.host_id = $1::uuid)
     ORDER BY pda.last_seen_at DESC`,
    [hostId]
  );
  return res.rows.map(toAlert);
}

export { CAUSE_COPY as DELIVERY_CAUSE_COPY };

/* ------------------------------------------------------------------------- *
 * Telling the host and the admin
 *
 * Detection is worthless if nobody reads it, so an alert that has not been
 * announced yet is announced once — to the host who paid for the placement and
 * to the platform's admins — and the announcement is recorded on the alert so
 * the same problem is never sent twice while it stays open.
 * ------------------------------------------------------------------------- */

export interface DeliveryNotificationResult {
  hostEmailsSent: number;
  adminEmailsSent: number;
}

const CAUSE_SUBJECT: Record<DeliveryAlertCause, { en: string; vi: string }> = {
  host_stopped_showing: {
    en: 'Your promotion is not showing: the listing is not published',
    vi: 'Quảng bá của bạn đang không hiển thị: chỗ ở chưa được đăng',
  },
  suspended_for_violation: {
    en: 'Your promotion is not showing: the listing was taken down by moderation',
    vi: 'Quảng bá của bạn đang không hiển thị: chỗ ở bị hạ bởi kiểm duyệt',
  },
  no_room_or_package: {
    en: 'Your promotion is not showing: nothing is on sale for this listing',
    vi: 'Quảng bá của bạn đang không hiển thị: chỗ ở không còn gì đang bán',
  },
  placement_discontinued: {
    en: 'Your promotion is not showing: this advertising placement is closed',
    vi: 'Quảng bá của bạn đang không hiển thị: vị trí quảng cáo đã đóng',
  },
  placement_scope_changed: {
    en: 'Your promotion is not showing: this placement no longer covers your city',
    vi: 'Quảng bá của bạn đang không hiển thị: vị trí này không còn áp dụng cho thành phố của bạn',
  },
  campaign_not_applied: {
    en: 'Your promotion is not showing: a Stayora fault we are fixing',
    vi: 'Quảng bá của bạn đang không hiển thị: lỗi của Stayora, chúng tôi đang xử lý',
  },
  platform_error: {
    en: 'Your promotion is not showing: a Stayora fault we are fixing',
    vi: 'Quảng bá của bạn đang không hiển thị: lỗi của Stayora, chúng tôi đang xử lý',
  },
};

/** Our fault, not the host's: these go to the admins first. */
const PLATFORM_CAUSES: DeliveryAlertCause[] = ['campaign_not_applied', 'platform_error'];

export async function notifyDeliveryAlerts(
  alerts: DeliveryAlert[]
): Promise<DeliveryNotificationResult> {
  let hostEmailsSent = 0;
  let adminEmailsSent = 0;

  const pendingHost = alerts.filter((alert) => !alert.hostNotifiedAt && alert.hostEmail);
  for (const alert of pendingHost) {
    const subject = CAUSE_SUBJECT[alert.cause];
    const html = `
      <p>${subject.en}.</p>
      <p><strong>${escapeHtml(alert.stayTitleEn || 'Listing')}</strong> — ${escapeHtml(alert.detailEn)}</p>
      <p>${alert.detailVi ? escapeHtml(alert.detailVi) : ''}</p>
      <p>Open <em>Host console → Promote your property</em> to see the current state. The campaign
         itself has not been changed by this notice: no day was added or removed and nothing was
         charged or refunded automatically.</p>
      <p>Quảng bá của bạn đang không hiển thị. Hệ thống đã ghi nhận nguyên nhân và báo cho bộ phận
         vận hành. Chiến dịch chưa bị thay đổi tự động.</p>`;
    await maybeSendResendEmail(String(alert.hostEmail), subject.en, html);
    await dbQuery(
      `UPDATE promotion_delivery_alerts SET host_notified_at = NOW() WHERE id = $1`,
      [alert.id]
    );
    hostEmailsSent += 1;
  }

  const pendingAdmin = alerts.filter((alert) => !alert.adminNotifiedAt);
  if (pendingAdmin.length > 0) {
    const admins = await dbQuery<{ email: string }>(
      `SELECT u.email FROM users u
       WHERE u.role = 'admin'
       ORDER BY u.created_at ASC
       LIMIT 5`
    );
    const lines = pendingAdmin
      .map(
        (alert) =>
          `<li><strong>${alert.cause}</strong> — campaign ${alert.sponsorshipId}, placement ${alert.placement}, listing status "${alert.stayStatus}", ${alert.rooms} room(s), ${alert.listedPackages} package(s) on sale, seen ${alert.occurrences}×.<br/>${escapeHtml(alert.detailEn)}</li>`
      )
      .join('');
    const platformFault = pendingAdmin.some((alert) => PLATFORM_CAUSES.includes(alert.cause));
    const subject = platformFault
      ? `Stayora fault: ${pendingAdmin.length} promotion campaign(s) not being delivered`
      : `${pendingAdmin.length} promotion campaign(s) cannot be delivered`;
    const html = `
      <p>Campaigns that are paid for and running but cannot be shown on the placement that was
         bought. No campaign was paused, extended or refunded by this check — that needs a human
         decision (docs/PROMOTION_LIFECYCLE_PROPOSAL.md).</p>
      <ul>${lines}</ul>`;
    for (const admin of admins.rows) {
      await maybeSendResendEmail(String(admin.email), subject, html);
    }
    const ids = pendingAdmin.map((alert) => alert.id);
    await dbQuery(
      `UPDATE promotion_delivery_alerts SET admin_notified_at = NOW() WHERE id = ANY($1::uuid[])`,
      [ids]
    );
    adminEmailsSent = ids.length;
  }

  return { hostEmailsSent, adminEmailsSent };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Audit, then announce. This is the whole job the scheduler runs. */
export async function runDeliveryIntegrityJob(): Promise<
  DeliveryAuditResult & DeliveryNotificationResult
> {
  const audit = await auditCampaignDelivery();
  const notified = await notifyDeliveryAlerts(audit.alertsRaised);
  return { ...audit, ...notified };
}
