/**
 * Trip stage classification for My Trips (P2).
 *
 * The stage comes from the explicit journey state written by
 * `booking-lifecycle.ts`, never from the calendar date alone. A stay does not
 * become "in stay" because today >= check-in, and does not become "completed"
 * because today > check-out: the guest/host confirm those transitions.
 */

export type TripStage = 'upcoming' | 'in_stay' | 'completed';

export type TripAction =
  | 'pay_fee'
  | 'confirm_checkin'
  | 'update_arrival'
  | 'stay_extras'
  | 'message_host'
  | 'local_guide'
  | 'community'
  | 'support'
  | 'checkout_help'
  | 'review'
  | 'book_again'
  | 'cancel';

export interface TripStageInput {
  status: string;
  bookingStatus?: string | null;
  stayStatus?: string | null;
}

const CANCELLED_LEGACY = ['cancelled', 'REFUNDED_WIFI_MISMATCH'];
const CANCELLED_AXIS = ['cancelled', 'expired'];

export function isCancelledTrip(booking: TripStageInput): boolean {
  return (
    CANCELLED_LEGACY.includes(booking.status) ||
    CANCELLED_AXIS.includes(String(booking.bookingStatus ?? ''))
  );
}

export function isPendingPaymentTrip(booking: TripStageInput): boolean {
  return (
    booking.status === 'PENDING_PAYMENT' ||
    String(booking.bookingStatus ?? '') === 'pending_payment'
  );
}

/**
 * Three guest-facing buckets:
 * - `upcoming`: booking exists but the guest has not been checked in yet
 *   (includes awaiting-fee bookings).
 * - `in_stay`: check-in confirmed on at least one side (checked_in/in_house).
 * - `completed`: checked out, no-show, or cancelled/refunded history.
 */
export function classifyTripStage(booking: TripStageInput): TripStage {
  const stayStatus = String(booking.stayStatus ?? 'upcoming');
  if (stayStatus === 'checked_out' || stayStatus === 'no_show') return 'completed';
  if (booking.status === 'CHECKED_IN_COMPLETED' || booking.status === 'completed') {
    return 'completed';
  }
  if (stayStatus === 'checked_in' || stayStatus === 'in_house') return 'in_stay';
  if (isCancelledTrip(booking)) return 'completed';
  return 'upcoming';
}

export function tripActionsFor(
  stage: TripStage,
  flags: {
    guestConfirmed?: boolean;
    pendingPayment?: boolean;
    cancelled?: boolean;
    noShow?: boolean;
    /** True when the stay was checked out (legacy completed rows included). */
    completedStay?: boolean;
  } = {}
): TripAction[] {
  const {
    guestConfirmed = false,
    pendingPayment = false,
    cancelled = false,
    noShow = false,
    completedStay,
  } = flags;

  // A cancelled or no-show booking never counts as a completed stay, so it can
  // never offer a review: only support and a new booking.
  if (cancelled || noShow) {
    return ['support', 'book_again'];
  }

  if (stage === 'upcoming') {
    if (pendingPayment) return ['pay_fee', 'support', 'cancel'];
    return [
      ...(guestConfirmed ? [] : (['confirm_checkin'] as TripAction[])),
      'update_arrival',
      'stay_extras',
      'message_host',
      'local_guide',
      'support',
      'cancel',
    ];
  }

  if (stage === 'in_stay') {
    return [
      ...(guestConfirmed ? [] : (['confirm_checkin'] as TripAction[])),
      'stay_extras',
      'local_guide',
      'community',
      'message_host',
      'support',
      'checkout_help',
    ];
  }

  // Review invitations require an actually completed stay (checkout confirmed).
  if (completedStay === false) return ['support', 'book_again'];
  return ['review', 'support', 'book_again'];
}

export const TRIP_STAGE_LABEL: Record<TripStage, { en: string; vi: string }> = {
  upcoming: { en: 'Upcoming', vi: 'Sắp tới' },
  in_stay: { en: 'In stay', vi: 'Đang lưu trú' },
  completed: { en: 'Completed', vi: 'Đã hoàn thành' },
};

export const TRIP_STAGE_HINT: Record<TripStage, { en: string; vi: string }> = {
  upcoming: {
    en: 'Prepare your trip: confirm arrival, book extras, meet your host.',
    vi: 'Chuẩn bị cho chuyến đi: xác nhận giờ đến, đặt dịch vụ, liên hệ chủ nhà.',
  },
  in_stay: {
    en: 'You are on the ground: local guide, community events and support are one tap away.',
    vi: 'Bạn đang ở địa phương: hướng dẫn quanh đây, sự kiện cộng đồng và hỗ trợ ngay tại đây.',
  },
  completed: {
    en: 'Wrap up: leave a review, keep the receipt, or book the same stay again.',
    vi: 'Kết thúc kỳ lưu trú: để lại đánh giá, lưu biên nhận hoặc đặt lại chỗ này.',
  },
};
