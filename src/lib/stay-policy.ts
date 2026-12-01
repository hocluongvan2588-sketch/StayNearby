import { formatCancellationPolicyLabel, formatNightsLabel, type Locale } from '@/lib/i18n';
import type { PartyComposition } from '@/lib/party';
import {
  ASSET_RESPONSIBILITY_CLAUSES,
  computeLivingCostSummary,
  hasDeclaredCosts,
  EMPTY_LIVING_COSTS,
  parseLivingCosts,
  serializeLivingCosts,
  type AssetResponsibilityClause,
  type DepositLine,
  type LivingCostSummary,
  type LivingCosts,
} from '@/lib/living-costs';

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
  /** Declared living costs + deposit (empty = host never declared anything). */
  livingCosts?: LivingCosts;
  /** Selected nights/guests — needed to total fixed fees for this stay. */
  nights?: number;
  guests?: number;
  /**
   * Who is coming, when the guest declared it. A frozen snapshot carries it so
   * the host's declared pet fee is totalled against the pets that actually
   * arrive; a live policy page leaves it out and shows the declared rate.
   */
  party?: PartyComposition;
  /**
   * Only set on snapshots. 1 = captured before living costs were required
   * (i.e. the historical cost record cannot be reconstructed).
   */
  policyVersion?: number;
}

export interface StayPolicySnapshot extends StayPolicyInput {
  /** ISO timestamp of the moment the booking was created. */
  capturedAt: string;
  /** Bumped whenever the accepted-terms shape changes. */
  policyVersion: number;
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

/**
 * P8 — bookings snapshotted before the living-cost declaration existed keep
 * their frozen rules, but the costs can never be reconstructed. We say so
 * instead of showing today's listing (which would silently rewrite history).
 */
export const LEGACY_POLICY_NOTICE = {
  en: 'This booking was confirmed before costs had to be declared, so its historical cost record is not available. Nothing on this page has been filled in from today’s listing.',
  vi: 'Đơn này được xác nhận trước khi các khoản chi phí bắt buộc phải khai báo, nên dữ liệu chi phí lịch sử của đơn không khả dụng. Trang này không tự điền từ listing hiện tại.',
} as const;

export const isLegacyPolicySnapshot = (policy: { policyVersion?: number }): boolean =>
  policy.policyVersion === 1;

export interface PolicyGroups {
  rules: PolicyRow[];
  conditions: PolicyRow[];
  /** Cancellation & payment is prose, not a checklist. */
  payment: { heading: string; policyLabel: string; paragraphs: string[] };
  /** Refundable deposit, kept separate from every total. */
  deposit: DepositLine | null;
  /** Platform-wide asset care clauses shown inside House rules. */
  assetClauses: AssetResponsibilityClause[];
  /** Totals for this specific stay (nights/guests already applied). */
  costSummary: LivingCostSummary;
  /** True when anything at all was declared (drives the checkout checkbox). */
  hasDeclaredCosts: boolean;
  /** Nothing declared at all — say so instead of inventing "free". */
  costsUndeclared: boolean;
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
  };
}

/** Current shape of the accepted-terms record. */
export const POLICY_SNAPSHOT_VERSION = 2;

export function buildPolicySnapshot(input: StayPolicyInput, capturedAt = new Date()): StayPolicySnapshot {
  const livingCosts = parseLivingCosts(serializeLivingCosts(input.livingCosts ?? EMPTY_LIVING_COSTS));
  return {
    houseRules: parseHouseRules(serializeHouseRules(input.houseRules)),
    petFriendly: Boolean(input.petFriendly),
    checkinFrom: input.checkinFrom,
    checkoutBefore: input.checkoutBefore,
    minNights: Math.max(1, Math.round(input.minNights || 1)),
    cancellationPolicy: input.cancellationPolicy,
    ...(input.payment ? { payment: input.payment } : {}),
    livingCosts,
    ...(input.nights ? { nights: Math.round(input.nights) } : {}),
    ...(input.guests ? { guests: Math.round(input.guests) } : {}),
    ...(input.party
      ? {
          party: {
            adultsCount: Math.max(0, Math.round(input.party.adultsCount || 0)),
            childrenCount: Math.max(0, Math.round(input.party.childrenCount || 0)),
            infantsCount: Math.max(0, Math.round(input.party.infantsCount || 0)),
            petsCount: Math.max(0, Math.round(input.party.petsCount || 0)),
          },
        }
      : {}),
    policyVersion: POLICY_SNAPSHOT_VERSION,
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
  const partyObj = asObject(obj.party);
  const party: PartyComposition | undefined =
    partyObj.adultsCount !== undefined ||
    partyObj.childrenCount !== undefined ||
    partyObj.infantsCount !== undefined ||
    partyObj.petsCount !== undefined
      ? {
          adultsCount: Math.max(0, Math.round(Number(partyObj.adultsCount) || 0)),
          childrenCount: Math.max(0, Math.round(Number(partyObj.childrenCount) || 0)),
          infantsCount: Math.max(0, Math.round(Number(partyObj.infantsCount) || 0)),
          petsCount: Math.max(0, Math.round(Number(partyObj.petsCount) || 0)),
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
    livingCosts: parseLivingCosts(obj.livingCosts),
    ...(obj.nights !== undefined ? { nights: Math.max(1, Math.round(Number(obj.nights) || 1)) } : {}),
    ...(obj.guests !== undefined ? { guests: Math.max(1, Math.round(Number(obj.guests) || 1)) } : {}),
    ...(party ? { party } : {}),
    policyVersion: Math.max(1, Math.round(Number(obj.policyVersion) || 1)),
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

  // Living costs come from the structured declaration only — never from prose.
  const costSummary = computeLivingCostSummary(
    policy.livingCosts ?? EMPTY_LIVING_COSTS,
    {
      nights: policy.nights ?? policy.minNights,
      guests: policy.guests ?? 1,
      // Only a snapshot knows how many pets arrive; without one the declared
      // rate is shown instead of a quantity nobody stated.
      ...(policy.party ? { pets: policy.party.petsCount } : {}),
    },
    locale
  );
  for (const line of costSummary.lines) {
    if (line.kind === 'not_applicable') continue;
    conditions.push({
      key: `cost:${line.key}`,
      label: isVi ? line.labelVi : line.labelEn,
      ...(line.detailEn || line.detailVi ? { detail: isVi ? line.detailVi : line.detailEn } : {}),
      ...(line.kind === 'usage' ? { long: isVi ? line.detailVi : line.detailEn } : {}),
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

  return {
    rules,
    conditions,
    payment,
    deposit: costSummary.deposit,
    assetClauses: ASSET_RESPONSIBILITY_CLAUSES,
    costSummary,
    hasDeclaredCosts: hasDeclaredCosts(policy.livingCosts ?? EMPTY_LIVING_COSTS),
    costsUndeclared: policy.livingCosts ? !hasDeclaredCosts(policy.livingCosts) : true,
  };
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
