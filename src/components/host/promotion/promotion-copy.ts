/**
 * Shared copy for the promotion module. Kept in one place so the four views
 * name a campaign phase, a placement or a missing measurement the same way.
 * Wording follows docs/CONTENT_VOICE.md: factual, short, no promises.
 */
import type { CampaignPhase, IneligibilityReason } from '@/modules/sponsorships';
import type { PlacementAvailability } from '@/modules/sponsorships';

export const PHASE_LABEL: Record<CampaignPhase, { vi: string; en: string }> = {
  awaiting_payment: { vi: 'Chờ thanh toán', en: 'Waiting for payment' },
  scheduled: { vi: 'Đã lên lịch', en: 'Scheduled' },
  running: { vi: 'Đang chạy', en: 'Running' },
  ended: { vi: 'Đã kết thúc', en: 'Ended' },
  cancelled: { vi: 'Đã hủy', en: 'Cancelled' },
};

export const STAY_REASON_LABEL: Record<IneligibilityReason, { vi: string; en: string }> = {
  sales_closed: { vi: 'Đăng ký quảng bá đang đóng.', en: 'Promotion registration is closed.' },
  not_live: { vi: 'Chưa được duyệt hiển thị.', en: 'Not approved and published yet.' },
  no_room: { vi: 'Chưa có phòng nào.', en: 'No room configured yet.' },
  not_quality: {
    vi: 'Cần Wi-Fi đã xác minh hoặc không gian làm việc sẵn sàng.',
    en: 'Needs verified Wi-Fi or a work-ready workspace.',
  },
};

export const PLACEMENT_BLOCK_LABEL: Record<
  NonNullable<PlacementAvailability['reason']>,
  { vi: string; en: string }
> = {
  placement_closed: { vi: 'Vị trí này đang đóng.', en: 'This placement is closed.' },
  slots_full: { vi: 'Đã hết slot quảng cáo.', en: 'Every advertising slot is taken.' },
  concurrency_full: {
    vi: 'Đã đạt giới hạn chiến dịch bán đồng thời.',
    en: 'The concurrent campaign limit is reached.',
  },
};

/**
 * Measurements the platform does not record yet. Listed so the console can say
 * so plainly instead of showing a number nobody measured.
 */
export const UNMEASURED_METRICS: { key: string; vi: string; en: string }[] = [
  { key: 'impressions', vi: 'Lượt hiển thị quảng cáo', en: 'Ad impressions' },
  { key: 'ctr', vi: 'Tỷ lệ nhấp (CTR)', en: 'Click-through rate' },
  { key: 'websiteClicks', vi: 'Lượt truy cập website chủ nhà', en: 'Clicks to your own website' },
];

export const UNMEASURED_NOTE = {
  vi: 'Hệ thống chưa ghi nhận chỉ số này. Không có số liệu nào được ước lượng.',
  en: 'The platform does not record this yet. No figure is estimated.',
};
