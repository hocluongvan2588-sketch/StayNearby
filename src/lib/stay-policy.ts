import { formatCancellationPolicyLabel, formatNightsLabel, type Locale } from '@/lib/i18n';

/**
 * Stay policies ("Những điều cần biết" on the stay detail page).
 *
 * Single source of truth for the house-rule / rental-condition vocabulary
 * shared by the Host Editor, the Host Wizard, the stay detail page, checkout,
 * My Trips and Booking 360. Pure helpers only (no DB), so both server modules
 * and client components can import it.
 *
 * Storage stays `stays.house_rules JSONB` — the keys below are additive. A
 * field the host never filled in stays `null` / `''` / `0` and is simply not
 * rendered: the guest UI never invents a policy.
 */

/** Tri-state rule: null = chưa đặt / not stated. */
export type RuleFlag = boolean | null;

export interface HostHouseRules {
  quietHours: string;
  smokingAllowed: boolean;
  partiesAllowed: boolean;
  petsNote: string;
  extraGuestNote: string;
  /** Guests visiting during the day — null when the host never said. */
  visitorsAllowed: RuleFlag;
  /** Guests staying overnight — null when the host never said. */
  overnightGuestsAllowed: RuleFlag;
  /** Free-text rules shown in full inside the group modal. */
  additionalRules: string;
  /** Electricity & water bundled into the rent? null = not stated. */
  utilitiesIncluded: RuleFlag;
  /** e.g. "Điện 4.000đ/kWh, nước 25.000đ/m³". */
  utilitiesNote: string;
  /** Refundable security deposit in VND; 0 = not stated. */
  securityDepositVnd: number;
  depositNote: string;
  /** e.g. "Hàng tuần", "2 lần/tuần". */
  cleaningSchedule: string;
}

/**
 * Real money split for this booking. Only known once a quote exists, so the
 * detail page omits it and the payment group simply does not print amounts.
 */
export interface StayPolicyPayment {
  onlineVnd: number;
  atCheckinVnd: number;
}

/** Everything a guest is agreeing to, either live (detail page) or frozen (booking). */
export interface StayPolicyInput {
  houseRules: HostHouseRules;
  petFriendly: boolean;
  checkinFrom: string;
  checkoutBefore: string;
  minNights: number;
  cancellationPolicy: string;
  payment?: StayPolicyPayment;
}

export interface StayPolicySnapshot extends StayPolicyInput {
  /** ISO timestamp of the moment the booking was created. */
  capturedAt: string;
}

/** One rendered line inside a policy group. */
export interface PolicyRow {
  key: string;
  label: string;
  /** Optional second line (limit, rate, conditions…). */
  detail?: string;
  /** Full text kept for the group modal (falls back to label + detail). */
  long?: string;
}

export interface PolicyGroups {
  rules: PolicyRow[];
  conditions: PolicyRow[];
  /** Cancellation & payment is prose, not a checklist. */
  payment: { heading: string; policyLabel: string; paragraphs: string[] };
}

const asObject = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
};

const text = (raw: unknown): string => (typeof raw === 'string' ? raw.trim() : '');

/** true/false when the key exists, null when the host never set it. */
const flag = (raw: unknown): RuleFlag => {
  if (raw === true || raw === false) return raw;
  return null;
};

const money = (raw: unknown): number => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

export function parseHouseRules(raw: unknown): HostHouseRules {
  const obj = asObject(raw);
  return {
    // No fallback: a stay without quiet hours must not display an invented one.
    quietHours: text(obj.quietHours),
    smokingAllowed: Boolean(obj.smokingAllowed),
    partiesAllowed: Boolean(obj.partiesAllowed),
    petsNote: text(obj.petsNote),
    extraGuestNote: text(obj.extraGuestNote),
    visitorsAllowed: flag(obj.visitorsAllowed),
    overnightGuestsAllowed: flag(obj.overnightGuestsAllowed),
    additionalRules: text(obj.additionalRules),
    utilitiesIncluded: flag(obj.utilitiesIncluded),
    utilitiesNote: text(obj.utilitiesNote),
    securityDepositVnd: money(obj.securityDepositVnd),
    depositNote: text(obj.depositNote),
    cleaningSchedule: text(obj.cleaningSchedule),
  };
}

/** Only the keys the host actually filled in — used when persisting a patch. */
export function serializeHouseRules(rules: HostHouseRules): Record<string, unknown> {
  return {
    ...(rules.quietHours ? { quietHours: rules.quietHours } : {}),
    smokingAllowed: rules.smokingAllowed,
    partiesAllowed: rules.partiesAllowed,
    ...(rules.petsNote ? { petsNote: rules.petsNote } : {}),
    ...(rules.extraGuestNote ? { extraGuestNote: rules.extraGuestNote } : {}),
    ...(rules.visitorsAllowed === null ? {} : { visitorsAllowed: rules.visitorsAllowed }),
    ...(rules.overnightGuestsAllowed === null
      ? {}
      : { overnightGuestsAllowed: rules.overnightGuestsAllowed }),
    ...(rules.additionalRules ? { additionalRules: rules.additionalRules } : {}),
    ...(rules.utilitiesIncluded === null ? {} : { utilitiesIncluded: rules.utilitiesIncluded }),
    ...(rules.utilitiesNote ? { utilitiesNote: rules.utilitiesNote } : {}),
    ...(rules.securityDepositVnd > 0 ? { securityDepositVnd: rules.securityDepositVnd } : {}),
    ...(rules.depositNote ? { depositNote: rules.depositNote } : {}),
    ...(rules.cleaningSchedule ? { cleaningSchedule: rules.cleaningSchedule } : {}),
  };
}

export function buildPolicySnapshot(input: StayPolicyInput, capturedAt = new Date()): StayPolicySnapshot {
  return {
    houseRules: parseHouseRules(serializeHouseRules(input.houseRules)),
    petFriendly: Boolean(input.petFriendly),
    checkinFrom: input.checkinFrom,
    checkoutBefore: input.checkoutBefore,
    minNights: Math.max(1, Math.round(input.minNights || 1)),
    cancellationPolicy: input.cancellationPolicy,
    ...(input.payment ? { payment: input.payment } : {}),
    capturedAt: capturedAt.toISOString(),
  };
}

/** Bookings created before snapshot support carry `{}` — treat as "no snapshot". */
export function parsePolicySnapshot(raw: unknown): StayPolicySnapshot | null {
  const obj = asObject(raw);
  if (!obj.capturedAt && !obj.houseRules) return null;
  const houseRules = parseHouseRules(obj.houseRules);
  const paymentObj = asObject(obj.payment);
  const payment: StayPolicyPayment | undefined =
    paymentObj.onlineVnd !== undefined || paymentObj.atCheckinVnd !== undefined
      ? {
          onlineVnd: Math.max(0, Number(paymentObj.onlineVnd) || 0),
          atCheckinVnd: Math.max(0, Number(paymentObj.atCheckinVnd) || 0),
        }
      : undefined;
  return {
    houseRules,
    petFriendly: Boolean(obj.petFriendly),
    checkinFrom: text(obj.checkinFrom),
    checkoutBefore: text(obj.checkoutBefore),
    minNights: Math.max(1, Math.round(Number(obj.minNights) || 1)),
    cancellationPolicy: text(obj.cancellationPolicy) || 'flexible',
    ...(payment ? { payment } : {}),
    capturedAt: text(obj.capturedAt) || '',
  };
}

/** Cancellation tier explained in plain language (shared by every surface). */
export function describeCancellationPolicy(policy: string, locale: Locale): string {
  const isVi = locale === 'vi';
  if (policy === 'flexible') {
    return isVi
      ? 'Hoàn phí dịch vụ linh hoạt khi hủy sớm trước ngày nhận phòng.'
      : 'Flexible cancellation terms before check-in.';
  }
  if (policy === 'strict') {
    return isVi
      ? 'Áp dụng điều khoản hủy chặt chẽ cho phí giữ phòng.'
      : 'Strict cancellation terms apply to the online reservation fee.';
  }
  return isVi
    ? 'Hoàn hủy theo tiêu chuẩn trước thời hạn quy định.'
    : 'Standard refund terms apply before the stated deadline.';
}

const formatDeposit = (amountVnd: number, locale: Locale): string =>
  `${Math.round(amountVnd).toLocaleString(locale === 'vi' ? 'vi-VN' : 'en-US')} ₫`;

const yesNo = (value: RuleFlag, locale: Locale, yes: string, no: string): string | null => {
  if (value === null) return null;
  if (value) return yes;
  return no;
};

/**
 * Build the three rendered groups from a policy (live stay or frozen snapshot).
 * Rows are only emitted when the underlying field carries real information.
 */
export function buildPolicyGroups(policy: StayPolicyInput, locale: Locale): PolicyGroups {
  const isVi = locale === 'vi';
  const r = policy.houseRules;
  const rules: PolicyRow[] = [];

  if (policy.checkinFrom) {
    rules.push({
      key: 'checkin',
      label: isVi ? `Nhận phòng từ ${policy.checkinFrom}` : `Check-in after ${policy.checkinFrom}`,
    });
  }
  if (policy.checkoutBefore) {
    rules.push({
      key: 'checkout',
      label: isVi
        ? `Trả phòng trước ${policy.checkoutBefore}`
        : `Check-out before ${policy.checkoutBefore}`,
    });
  }
  rules.push({
    key: 'smoking',
    label: r.smokingAllowed
      ? isVi
        ? 'Cho phép hút thuốc'
        : 'Smoking allowed'
      : isVi
        ? 'Không hút thuốc trong nhà'
        : 'No smoking indoors',
  });
  rules.push({
    key: 'parties',
    label: r.partiesAllowed
      ? isVi
        ? 'Cho phép tụ họp nhỏ'
        : 'Small gatherings allowed'
      : isVi
        ? 'Không tổ chức tiệc tùng'
        : 'No parties or events',
  });

  const pets = policy.petFriendly
    ? isVi
      ? 'Cho phép mang thú cưng'
      : 'Pets allowed'
    : isVi
      ? 'Không mang thú cưng'
      : 'No pets';
  rules.push({
    key: 'pets',
    label: pets,
    ...(r.petsNote ? { detail: r.petsNote } : {}),
  });

  const visitors = yesNo(
    r.visitorsAllowed,
    locale,
    isVi ? 'Được phép có khách đến thăm' : 'Day visitors allowed',
    isVi ? 'Không nhận khách đến thăm' : 'No day visitors',
  );
  if (visitors) rules.push({ key: 'visitors', label: visitors });

  const overnight = yesNo(
    r.overnightGuestsAllowed,
    locale,
    isVi ? 'Được phép có khách ở qua đêm' : 'Overnight guests allowed',
    isVi ? 'Không nhận khách qua đêm' : 'No overnight guests',
  );
  if (overnight) rules.push({ key: 'overnight', label: overnight });

  if (r.quietHours) {
    rules.push({
      key: 'quiet',
      label: isVi ? `Giờ yên tĩnh: ${r.quietHours}` : `Quiet hours: ${r.quietHours}`,
    });
  }

  if (r.additionalRules) {
    rules.push({
      key: 'additional',
      label: isVi ? 'Nội quy bổ sung' : 'Additional rules',
      long: r.additionalRules,
    });
  }

  const conditions: PolicyRow[] = [];
  conditions.push({
    key: 'minNights',
    label: isVi
      ? `Thời gian thuê tối thiểu ${formatNightsLabel(policy.minNights, locale)}`
      : `Minimum stay ${formatNightsLabel(policy.minNights, locale)}`,
  });

  if (r.utilitiesIncluded !== null) {
    conditions.push({
      key: 'utilities',
      label: r.utilitiesIncluded
        ? isVi
          ? 'Điện & nước đã bao gồm trong giá thuê'
          : 'Electricity & water included in the rent'
        : isVi
          ? 'Điện & nước tính riêng'
          : 'Electricity & water billed separately',
      ...(r.utilitiesNote ? { detail: r.utilitiesNote } : {}),
    });
  } else if (r.utilitiesNote) {
    conditions.push({
      key: 'utilities',
      label: isVi ? 'Điện & nước' : 'Electricity & water',
      detail: r.utilitiesNote,
    });
  }

  if (r.securityDepositVnd > 0) {
    conditions.push({
      key: 'deposit',
      label: isVi
        ? `Tiền cọc hoàn lại ${formatDeposit(r.securityDepositVnd, locale)}`
        : `Refundable deposit ${formatDeposit(r.securityDepositVnd, locale)}`,
      ...(r.depositNote ? { detail: r.depositNote } : {}),
    });
  }

  if (r.cleaningSchedule) {
    conditions.push({
      key: 'cleaning',
      label: isVi ? 'Vệ sinh định kỳ' : 'Regular cleaning',
      detail: r.cleaningSchedule,
    });
  }

  if (r.extraGuestNote) {
    conditions.push({
      key: 'extraGuest',
      label: isVi ? 'Khách thêm' : 'Extra guests',
      detail: r.extraGuestNote,
    });
  }

  const paragraphs = [describeCancellationPolicy(policy.cancellationPolicy, locale)];
  const split = policy.payment;
  if (split && (split.onlineVnd > 0 || split.atCheckinVnd > 0)) {
    paragraphs.push(
      isVi
        ? `Bạn trả ${formatDeposit(split.onlineVnd, locale)} phí dịch vụ online khi đặt, ${formatDeposit(
            split.atCheckinVnd,
            locale
          )} tiền thuê thanh toán cho chủ nhà khi nhận phòng.`
        : `Pay ${formatDeposit(split.onlineVnd, locale)} in service fees online now and settle ${formatDeposit(
            split.atCheckinVnd,
            locale
          )} of stay rent with your host at check-in.`
    );
  } else {
    paragraphs.push(
      isVi
        ? 'Phí dịch vụ được thanh toán online để giữ phòng; tiền thuê còn lại thanh toán cho chủ nhà khi nhận phòng.'
        : 'The service fee is paid online to lock your dates; the remaining rent is settled with your host at check-in.'
    );
  }

  const payment = {
    heading: isVi ? 'Chính sách hủy & Thanh toán' : 'Cancellation & payment',
    policyLabel: formatCancellationPolicyLabel(policy.cancellationPolicy, locale),
    paragraphs,
  };

  return { rules, conditions, payment };
}

/** Headings for the three groups (kept next to the builders so copy can't drift). */
export function policyGroupHeadings(locale: Locale) {
  const isVi = locale === 'vi';
  return {
    rules: isVi ? 'Nội quy chỗ ở' : 'House rules',
    conditions: isVi ? 'Điều kiện thuê dài ngày' : 'Long-stay rental conditions',
    payment: isVi ? 'Chính sách hủy & Thanh toán' : 'Cancellation & payment',
  };
}
