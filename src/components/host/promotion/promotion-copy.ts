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
  not_complete: {
    vi: 'Chưa khai báo diện tích và chi phí sinh hoạt.',
    en: 'Area and living costs are not declared yet.',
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
  host_limit_full: {
    vi: 'Bạn đã đạt số chiến dịch tối đa cho vị trí này.',
    en: 'You already hold the maximum number of campaigns on this placement.',
  },
};

/**
 * The advertising measurements, named the same way on every screen.
 *
 * Each one is a count of events the storefront really sent: a card seen in the
 * viewport, a click on it, a click through to the host's own website, a detail
 * view reached from the card. A campaign whose window closed before measurement
 * began has none of them, and then the console says so instead of showing a
 * zero nobody observed.
 */
export const MEASURED_METRICS: { key: string; vi: string; en: string }[] = [
  { key: 'impressions', vi: 'Lượt hiển thị quảng cáo', en: 'Ad impressions' },
  { key: 'adClicks', vi: 'Lượt nhấp vào thẻ tài trợ', en: 'Clicks on the sponsored card' },
  { key: 'ctr', vi: 'Tỷ lệ nhấp (CTR)', en: 'Click-through rate' },
  { key: 'websiteClicks', vi: 'Lượt truy cập website chủ nhà', en: 'Clicks to your own website' },
  {
    key: 'attributedStayViews',
    vi: 'Lượt xem chi tiết từ quảng cáo',
    en: 'Detail views from the ad',
  },
];

/**
 * Kept under its original name because it is the state a screen falls back to:
 * the metric exists, this campaign's window does not have measurements for it.
 */
export const UNMEASURED_METRICS = MEASURED_METRICS;

export const UNMEASURED_NOTE = {
  vi: 'Hệ thống chưa ghi nhận chỉ số này trong thời gian chiến dịch chạy. Không có số liệu nào được ước lượng.',
  en: 'The platform recorded none of this while the campaign ran. No figure is estimated.',
};

/**
 * How an impression is counted, stated where the number is shown so a host can
 * check it against what they were sold.
 */
export const IMPRESSION_RULE = {
  vi: 'Chỉ tính khi thẻ tài trợ thực sự hiện ra trên màn hình của khách (ít nhất một nửa thẻ, trong một giây). Lượt trả về từ API không được tính.',
  en: 'Counted only when the sponsored card really appears on a guest screen (at least half of it, for one second). Results an API returns are not counted.',
};

/** What the platform refuses to claim about bookings. */
export const ATTRIBUTION_RULE = {
  vi: 'Đơn đặt trong thời gian chiến dịch được ghi nhận là đơn trong thời gian đó, không phải đơn do quảng cáo tạo ra. Chỉ lượt xem chi tiết đi từ thẻ tài trợ mới được tính là từ quảng cáo.',
  en: 'A booking made while the campaign ran is reported as a booking in that window, not as a booking the ad caused. Only a detail view reached from the sponsored card counts as ad-driven.',
};

/** Internal traffic is out of every advertising number. */
export const INTERNAL_TRAFFIC_RULE = {
  vi: 'Không tính lượt xem của chính bạn, của nhân viên Stayora, hay của bản xem trước trong trang quản trị.',
  en: 'Your own views, Stayora staff, and the console preview are not counted.',
};

/**
 * What a delivery alert means, per cause. The wording names the fact observed
 * and says plainly that nothing about the campaign was changed automatically:
 * pausing, extending and refunding are decisions, not side effects.
 */
export const DELIVERY_CAUSE_LABEL: Record<string, { vi: string; en: string }> = {
  host_stopped_showing: {
    vi: 'Chỗ ở không còn được đăng nên quảng bá không hiển thị với khách.',
    en: 'The listing is not published, so the promotion is not showing to guests.',
  },
  suspended_for_violation: {
    vi: 'Chỗ ở bị hạ khỏi sàn do vi phạm nên quảng bá không hiển thị.',
    en: 'The listing was taken down for a violation, so the promotion is not showing.',
  },
  no_room_or_package: {
    vi: 'Chỗ ở không còn phòng hoặc gói nào đang bán nên không thể xuất hiện trong kết quả.',
    en: 'No room or package is on sale, so the listing cannot appear in guest results.',
  },
  placement_discontinued: {
    vi: 'Vị trí quảng cáo này đã ngừng bán nên chiến dịch không thể chạy.',
    en: 'This advertising placement has been closed, so the campaign cannot run.',
  },
  placement_scope_changed: {
    vi: 'Vị trí này không còn áp dụng cho thành phố của chỗ ở.',
    en: 'This placement no longer covers the city of the listing.',
  },
  campaign_not_applied: {
    vi: 'Lỗi từ Stayora: chỗ ở hiển thị nhưng không ở vị trí tài trợ đã mua.',
    en: 'A Stayora fault: the listing shows but not in the sponsored position you bought.',
  },
  platform_error: {
    vi: 'Lỗi từ Stayora: chỗ ở đủ điều kiện nhưng không xuất hiện trên vị trí đã mua.',
    en: 'A Stayora fault: the listing qualifies but does not appear on the placement bought.',
  },
};

/** Said wherever an alert is shown, because it is the part a host worries about. */
export const DELIVERY_NO_AUTOMATIC_CHANGE = {
  vi: 'Stayora không tự động tạm dừng, không tự cộng hay trừ ngày và không tự hoàn tiền. Bộ phận vận hành đã được báo và sẽ xử lý theo chính sách được duyệt.',
  en: 'Stayora did not pause this campaign, add or remove any day, or refund anything automatically. Operations has been alerted and will act under the approved policy.',
};
