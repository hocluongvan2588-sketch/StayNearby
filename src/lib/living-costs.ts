import type { Locale } from '@/lib/i18n';

/**
 * Living costs & security deposit — the money a guest pays the HOST directly.
 *
 * Nothing in this file touches the platform fee: VietNomad charges 12% on the
 * accommodation rent only (see `src/lib/pricing.ts`), never on utilities, the
 * refundable deposit or optional services. These helpers exist so the guest
 * sees the same, exact numbers on Stay Detail, Checkout, My Trips, the host
 * reservation drawer and Booking 360.
 *
 * Six states matter and are never conflated:
 *   undeclared (host never said) · included · free · usage-based ·
 *   fixed fee · not applicable
 * Only `fixed` (and `per_month` with a published rule) can be totalled;
 * usage-based amounts are shown separately and never guessed.
 */

export const LIVING_COST_KEYS = [
  'electricity',
  'water',
  'internet',
  'cleaningPeriodic',
  'cleaningCheckout',
  'parking',
  'pets',
  'extraGuest',
] as const;

export type LivingCostKey = (typeof LIVING_COST_KEYS)[number];

/**
 * Declarations that must be decided before a listing is submitted for review
 * and again before it goes live: electricity, water, internet, and whether a
 * refundable security deposit is required.
 *
 * "Must be declared" never means "must be charged": included/free are valid
 * answers for the utilities, and `deposit.required = false` is a valid answer
 * for the deposit. Other mandatory fees, when the host charges any, still have
 * to be published (amount + unit + pay-when) before a guest can book.
 */
export const ESSENTIAL_LIVING_COST_KEYS: LivingCostKey[] = [
  'electricity',
  'water',
  'internet',
];

/** The deposit is its own block, not one of the eight per-service lines. */
export type EssentialLivingKey = LivingCostKey | 'deposit';

export const ESSENTIAL_DECLARATIONS: EssentialLivingKey[] = [
  ...ESSENTIAL_LIVING_COST_KEYS,
  'deposit',
];

export type LivingCostMode =
  | 'undeclared'
  | 'included'
  | 'free'
  | 'usage'
  | 'fixed'
  | 'not_applicable';

/** `per_month` items must publish a rule — we never guess with ceil(nights/30). */
export type MonthlyRule = 'prorate_days' | 'per_full_month';

export type LivingCostUnit =
  | 'per_stay'
  | 'per_night'
  | 'per_person_night'
  | 'per_pet_stay'
  | 'per_month'
  | 'per_vehicle_month'
  | 'kwh'
  | 'm3'
  | 'per_visit';

export const LIVING_COST_UNITS: LivingCostUnit[] = [
  'per_stay',
  'per_night',
  'per_person_night',
  'per_pet_stay',
  'per_month',
  'per_vehicle_month',
  'kwh',
  'm3',
  'per_visit',
];

/** Usage units may only be paired with `mode = usage`. */
export const USAGE_UNITS: LivingCostUnit[] = ['kwh', 'm3', 'per_visit'];

export type PayWhen = 'at_checkin' | 'during_stay' | 'at_checkout';

export const PAY_WHEN_OPTIONS: PayWhen[] = ['at_checkin', 'during_stay', 'at_checkout'];

export type DepositMethod = 'cash' | 'bank_transfer' | 'momo' | 'other';

export const DEPOSIT_METHODS: DepositMethod[] = ['cash', 'bank_transfer', 'momo', 'other'];

export interface LivingCostItem {
  mode: LivingCostMode;
  /** Fixed fee in whole VND — required for `mode = fixed`. */
  amountVnd: number | null;
  unit: LivingCostUnit | null;
  /** Usage rate in whole VND per unit (kWh, m³, visit). */
  rateVnd: number | null;
  /** How a usage fee is calculated, when the host charges by meter reading. */
  calcNoteEn: string;
  calcNoteVi: string;
  payWhen: PayWhen | null;
  /** Only for `unit = per_month`: how the monthly fee is applied. */
  monthRule: MonthlyRule | null;
  /** Only for the `extraGuest` item: guests already covered by the rent. */
  includedGuests: number | null;
}

export interface OtherCostItem extends LivingCostItem {
  id: string;
  labelEn: string;
  labelVi: string;
}

export interface DepositPolicy {
  required: boolean | null;
  amountVnd: number | null;
  payWhen: PayWhen | null;
  method: DepositMethod | null;
  deductionNoteEn: string;
  deductionNoteVi: string;
  refundWithinDays: number | null;
}

export interface LivingCosts {
  version: 1;
  items: Partial<Record<LivingCostKey, LivingCostItem>>;
  other: OtherCostItem[];
  deposit: DepositPolicy;
  /** ISO timestamp of the last host edit — shown in the admin drawer. */
  updatedAt?: string;
}

export const EMPTY_DEPOSIT: DepositPolicy = {
  required: null,
  amountVnd: null,
  payWhen: null,
  method: null,
  deductionNoteEn: '',
  deductionNoteVi: '',
  refundWithinDays: null,
};

export const EMPTY_LIVING_COSTS: LivingCosts = {
  version: 1,
  items: {},
  other: [],
  deposit: EMPTY_DEPOSIT,
};

export const EMPTY_ITEM: LivingCostItem = {
  mode: 'undeclared',
  amountVnd: null,
  unit: null,
  rateVnd: null,
  calcNoteEn: '',
  calcNoteVi: '',
  payWhen: null,
  monthRule: null,
  includedGuests: null,
};

const text = (raw: unknown): string => (typeof raw === 'string' ? raw.trim() : '');
const num = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : null;
};
const asObject = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
const asArray = (raw: unknown): unknown[] => {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const MODES: LivingCostMode[] = [
  'undeclared',
  'included',
  'free',
  'usage',
  'fixed',
  'not_applicable',
];

const modeOf = (raw: unknown): LivingCostMode =>
  MODES.includes(raw as LivingCostMode) ? (raw as LivingCostMode) : 'undeclared';

const unitOf = (raw: unknown): LivingCostUnit | null =>
  LIVING_COST_UNITS.includes(raw as LivingCostUnit) ? (raw as LivingCostUnit) : null;

const payWhenOf = (raw: unknown): PayWhen | null =>
  PAY_WHEN_OPTIONS.includes(raw as PayWhen) ? (raw as PayWhen) : null;

const monthRuleOf = (raw: unknown): MonthlyRule | null =>
  raw === 'prorate_days' || raw === 'per_full_month' ? raw : null;

const methodOf = (raw: unknown): DepositMethod | null =>
  DEPOSIT_METHODS.includes(raw as DepositMethod) ? (raw as DepositMethod) : null;

export function parseLivingCostItem(raw: unknown): LivingCostItem {
  const obj = asObject(raw);
  return {
    mode: modeOf(obj.mode),
    amountVnd: num(obj.amountVnd),
    unit: unitOf(obj.unit),
    rateVnd: num(obj.rateVnd),
    calcNoteEn: text(obj.calcNoteEn),
    calcNoteVi: text(obj.calcNoteVi),
    payWhen: payWhenOf(obj.payWhen),
    monthRule: monthRuleOf(obj.monthRule),
    includedGuests: num(obj.includedGuests),
  };
}

export function parseLivingCosts(raw: unknown): LivingCosts {
  const obj = asObject(raw);
  const rawItems = asObject(obj.items);
  const items: Partial<Record<LivingCostKey, LivingCostItem>> = {};
  for (const key of LIVING_COST_KEYS) {
    if (rawItems[key] === undefined) continue;
    const parsed = parseLivingCostItem(rawItems[key]);
    // "undeclared" is stored explicitly by the editor but means "no data":
    // keeping it out of `items` makes every downstream check unambiguous.
    if (parsed.mode !== 'undeclared') items[key] = parsed;
  }

  const other: OtherCostItem[] = asArray(obj.other)
    .map((entry, index) => {
      const item = parseLivingCostItem(entry);
      const rec = asObject(entry);
      return {
        ...item,
        id: text(rec.id) || `other-${index + 1}`,
        labelEn: text(rec.labelEn),
        labelVi: text(rec.labelVi),
      };
    })
    .filter((entry) => entry.mode !== 'undeclared' && (entry.labelEn || entry.labelVi));

  const rawDeposit = asObject(obj.deposit);
  const deposit: DepositPolicy = {
    required:
      rawDeposit.required === true ? true : rawDeposit.required === false ? false : null,
    amountVnd: num(rawDeposit.amountVnd),
    payWhen: payWhenOf(rawDeposit.payWhen),
    method: methodOf(rawDeposit.method),
    deductionNoteEn: text(rawDeposit.deductionNoteEn),
    deductionNoteVi: text(rawDeposit.deductionNoteVi),
    refundWithinDays: num(rawDeposit.refundWithinDays),
  };

  return {
    version: 1,
    items,
    other,
    deposit,
    ...(text(obj.updatedAt) ? { updatedAt: text(obj.updatedAt) } : {}),
  };
}

/** Round-trip for persistence: drops every empty field so the JSON stays small. */
export function serializeLivingCosts(costs: LivingCosts): Record<string, unknown> {
  const items: Record<string, unknown> = {};
  for (const key of LIVING_COST_KEYS) {
    const item = costs.items[key];
    if (!item || item.mode === 'undeclared') continue;
    items[key] = serializeItem(item);
  }
  const deposit: Record<string, unknown> = {};
  if (costs.deposit.required !== null) deposit.required = costs.deposit.required;
  if (costs.deposit.required === true) {
    if (costs.deposit.amountVnd) deposit.amountVnd = costs.deposit.amountVnd;
    if (costs.deposit.payWhen) deposit.payWhen = costs.deposit.payWhen;
    if (costs.deposit.method) deposit.method = costs.deposit.method;
    if (costs.deposit.deductionNoteEn) deposit.deductionNoteEn = costs.deposit.deductionNoteEn;
    if (costs.deposit.deductionNoteVi) deposit.deductionNoteVi = costs.deposit.deductionNoteVi;
    if (costs.deposit.refundWithinDays) deposit.refundWithinDays = costs.deposit.refundWithinDays;
  }
  return {
    version: 1,
    items,
    other: costs.other
      .filter((entry) => entry.mode !== 'undeclared' && (entry.labelEn || entry.labelVi))
      .map((entry) => ({
        ...serializeItem(entry),
        id: entry.id,
        labelEn: entry.labelEn,
        labelVi: entry.labelVi,
      })),
    deposit,
    ...(costs.updatedAt ? { updatedAt: costs.updatedAt } : {}),
  };
}

function serializeItem(item: LivingCostItem): Record<string, unknown> {
  const out: Record<string, unknown> = { mode: item.mode };
  if (item.mode === 'fixed') {
    if (item.amountVnd !== null) out.amountVnd = item.amountVnd;
    if (item.unit) out.unit = item.unit;
    if (item.unit === 'per_month' && item.monthRule) out.monthRule = item.monthRule;
    if (item.payWhen) out.payWhen = item.payWhen;
    if (item.includedGuests !== null) out.includedGuests = item.includedGuests;
  }
  if (item.mode === 'usage') {
    if (item.rateVnd !== null) out.rateVnd = item.rateVnd;
    if (item.unit) out.unit = item.unit;
    if (item.calcNoteEn) out.calcNoteEn = item.calcNoteEn;
    if (item.calcNoteVi) out.calcNoteVi = item.calcNoteVi;
    if (item.payWhen) out.payWhen = item.payWhen;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Display labels                                                             */
/* -------------------------------------------------------------------------- */

const KEY_LABELS: Record<LivingCostKey, { en: string; vi: string }> = {
  electricity: { en: 'Electricity', vi: 'Tiền điện' },
  water: { en: 'Water', vi: 'Tiền nước' },
  internet: { en: 'Internet', vi: 'Internet' },
  cleaningPeriodic: { en: 'Regular cleaning', vi: 'Vệ sinh định kỳ' },
  cleaningCheckout: { en: 'Cleaning at check-out', vi: 'Vệ sinh khi trả phòng' },
  parking: { en: 'Parking', vi: 'Phí gửi xe' },
  pets: { en: 'Pet fee', vi: 'Phụ phí thú cưng' },
  extraGuest: { en: 'Extra guest fee', vi: 'Phụ phí khách ở thêm' },
};

export function livingCostLabel(key: LivingCostKey, locale: Locale): string {
  return locale === 'vi' ? KEY_LABELS[key].vi : KEY_LABELS[key].en;
}

const UNIT_LABELS: Record<LivingCostUnit, { en: string; vi: string }> = {
  per_stay: { en: 'per stay', vi: 'mỗi kỳ lưu trú' },
  per_night: { en: 'per night', vi: 'mỗi đêm' },
  per_person_night: { en: 'per person / night', vi: 'mỗi khách / đêm' },
  per_pet_stay: { en: 'per pet / stay', vi: 'mỗi thú cưng / kỳ' },
  per_month: { en: 'per month', vi: 'mỗi tháng' },
  per_vehicle_month: { en: 'per vehicle / month', vi: 'mỗi xe / tháng' },
  kwh: { en: 'per kWh', vi: 'mỗi kWh' },
  m3: { en: 'per m³', vi: 'mỗi m³' },
  per_visit: { en: 'per visit', vi: 'mỗi lần' },
};

export function livingCostUnitLabel(unit: LivingCostUnit, locale: Locale): string {
  return locale === 'vi' ? UNIT_LABELS[unit].vi : UNIT_LABELS[unit].en;
}

export function payWhenLabel(when: PayWhen, locale: Locale): string {
  const isVi = locale === 'vi';
  if (when === 'at_checkin') return isVi ? 'khi nhận phòng' : 'at check-in';
  if (when === 'during_stay') return isVi ? 'trong thời gian ở' : 'during the stay';
  return isVi ? 'khi trả phòng' : 'at check-out';
}

export function depositMethodLabel(method: DepositMethod, locale: Locale): string {
  const isVi = locale === 'vi';
  if (method === 'cash') return isVi ? 'Tiền mặt' : 'Cash';
  if (method === 'bank_transfer') return isVi ? 'Chuyển khoản' : 'Bank transfer';
  if (method === 'momo') return isVi ? 'Ví MoMo' : 'MoMo wallet';
  return isVi ? 'Khác (thoả thuận với chủ nhà)' : 'Other (agreed with host)';
}

/* -------------------------------------------------------------------------- */
/* Validation                                                                 */
/* -------------------------------------------------------------------------- */

/** Wording that must never stand in for a mandatory price. */
export const VAGUE_FEE_PATTERNS = [
  'liên hệ',
  'lien he',
  'hỏi giá',
  'hoi gia',
  'thoả thuận',
  'thỏa thuận',
  'thoa thuan',
  'tùy thời điểm',
  'tuy thoi diem',
  'contact us',
  'contact the host',
  'ask the host',
  'by agreement',
  'tbd',
  'to be advised',
];

export function findVagueFeeWording(value: string): string | null {
  const lower = value.toLowerCase();
  for (const pattern of VAGUE_FEE_PATTERNS) {
    if (lower.includes(pattern)) return pattern;
  }
  return null;
}

export interface CostValidationIssue {
  field: string;
  en: string;
  vi: string;
}

/**
 * Server-side + form-side rules (one implementation, both callers).
 * Returns an empty array when the declaration is valid.
 */
export function validateLivingCosts(costs: LivingCosts): CostValidationIssue[] {
  const issues: CostValidationIssue[] = [];
  const entries: Array<{ field: string; label: string; item: LivingCostItem }> = [];
  for (const key of LIVING_COST_KEYS) {
    const item = costs.items[key];
    if (item) entries.push({ field: key, label: KEY_LABELS[key].en, item });
  }
  costs.other.forEach((entry, index) => {
    entries.push({
      field: `other.${index}`,
      label: entry.labelEn || entry.labelVi || `#${index + 1}`,
      item: entry,
    });
  });

  for (const { field, label, item } of entries) {
    if (item.mode === 'fixed') {
      if (!item.amountVnd || item.amountVnd <= 0) {
        issues.push({
          field,
          en: `${label}: a fixed fee needs an amount.`,
          vi: `${label}: khoản phí cố định phải có số tiền.`,
        });
      }
      if (!item.unit) {
        issues.push({
          field,
          en: `${label}: choose a billing unit.`,
          vi: `${label}: chọn đơn vị tính.`,
        });
      }
      if (!item.payWhen) {
        issues.push({
          field,
          en: `${label}: say when the guest pays it.`,
          vi: `${label}: cho biết thời điểm thanh toán.`,
        });
      }
      if (item.unit === 'per_month' && !item.monthRule) {
        issues.push({
          field,
          en: `${label}: publish how a monthly fee is calculated for shorter or longer stays.`,
          vi: `${label}: công bố quy tắc tính phí tháng cho kỳ lưu trú ngắn/dài hơn.`,
        });
      }
    }
    if (item.mode === 'usage') {
      if (!item.unit || !USAGE_UNITS.includes(item.unit)) {
        issues.push({
          field,
          en: `${label}: choose the usage unit (kWh, m³ or per visit).`,
          vi: `${label}: chọn đơn vị sử dụng (kWh, m³ hoặc mỗi lần).`,
        });
      }
      if (!item.rateVnd && !item.calcNoteEn.trim() && !item.calcNoteVi.trim()) {
        issues.push({
          field,
          en: `${label}: add the rate or explain exactly how it is calculated.`,
          vi: `${label}: nhập đơn giá hoặc giải thích rõ cách tính.`,
        });
      }
      if (!item.payWhen) {
        issues.push({
          field,
          en: `${label}: say when the guest pays it.`,
          vi: `${label}: cho biết thời điểm thanh toán.`,
        });
      }
    }
    if (item.mode === 'fixed' || item.mode === 'usage') {
      for (const note of [item.calcNoteEn, item.calcNoteVi]) {
        const vague = note ? findVagueFeeWording(note) : null;
        if (vague) {
          issues.push({
            field,
            en: `${label}: replace “${vague}” with a concrete amount or formula.`,
            vi: `${label}: thay “${vague}” bằng số tiền hoặc công thức cụ thể.`,
          });
        }
      }
    }
    if (
      (item.mode === 'included' || item.mode === 'free' || item.mode === 'not_applicable') &&
      (item.amountVnd || item.rateVnd)
    ) {
      issues.push({
        field,
        en: `${label}: a free/included item cannot carry a price.`,
        vi: `${label}: khoản miễn phí/đã bao gồm không được kèm giá.`,
      });
    }
  }

  const deposit = costs.deposit;
  if (deposit.required === true) {
    if (!deposit.amountVnd || deposit.amountVnd <= 0) {
      issues.push({
        field: 'deposit.amountVnd',
        en: 'Deposit: the amount is required.',
        vi: 'Tiền cọc: bắt buộc nhập số tiền.',
      });
    }
    if (!deposit.payWhen) {
      issues.push({
        field: 'deposit.payWhen',
        en: 'Deposit: say when it is collected.',
        vi: 'Tiền cọc: cho biết thời điểm thu.',
      });
    }
    if (!deposit.method) {
      issues.push({
        field: 'deposit.method',
        en: 'Deposit: choose the payment method.',
        vi: 'Tiền cọc: chọn phương thức thanh toán.',
      });
    }
    if (!deposit.deductionNoteEn.trim() && !deposit.deductionNoteVi.trim()) {
      issues.push({
        field: 'deposit.deductionNote',
        en: 'Deposit: state the deduction conditions.',
        vi: 'Tiền cọc: nêu rõ điều kiện khấu trừ.',
      });
    }
    if (!deposit.refundWithinDays || deposit.refundWithinDays <= 0) {
      issues.push({
        field: 'deposit.refundWithinDays',
        en: 'Deposit: state how many days the refund takes.',
        vi: 'Tiền cọc: nêu thời hạn hoàn trả (số ngày).',
      });
    }
  }

  return issues;
}

/**
 * Essentials still undecided. A line counts as declared as soon as the host
 * picked any mode (including `included` / `free`); the deposit counts as
 * declared only when the host answered yes or no — never by default.
 */
export function missingEssentialCosts(costs: LivingCosts): EssentialLivingKey[] {
  const missing: EssentialLivingKey[] = ESSENTIAL_LIVING_COST_KEYS.filter((key) => {
    const item = costs.items[key];
    return !item || item.mode === 'undeclared';
  });
  if (costs.deposit.required !== true && costs.deposit.required !== false) {
    missing.push('deposit');
  }
  return missing;
}

/** Label for any essential declaration (includes the deposit block). */
export function essentialLabel(key: EssentialLivingKey, locale: Locale): string {
  return key === 'deposit'
    ? locale === 'vi'
      ? 'Tiền đặt cọc tài sản'
      : 'Security deposit'
    : livingCostLabel(key, locale);
}

export function isLivingCostsComplete(costs: LivingCosts): boolean {
  return missingEssentialCosts(costs).length === 0 && validateLivingCosts(costs).length === 0;
}

/** True when the host published at least one cost line or a deposit. */
export function hasDeclaredCosts(costs: LivingCosts): boolean {
  return Object.keys(costs.items).length > 0 || costs.other.length > 0 || costs.deposit.required === true;
}

/* -------------------------------------------------------------------------- */
/* Summary used by every money surface                                        */
/* -------------------------------------------------------------------------- */

export interface LivingCostLine {
  key: string;
  labelEn: string;
  labelVi: string;
  /** Detail shown next to the label (amount, rate, rule…). */
  detailEn: string;
  detailVi: string;
  amountVnd: number | null;
  payWhen: PayWhen | null;
  kind: 'fixed' | 'usage' | 'included' | 'free' | 'not_applicable';
}

export interface DepositLine {
  amountVnd: number;
  method: DepositMethod;
  payWhen: PayWhen;
  deductionNoteEn: string;
  deductionNoteVi: string;
  refundWithinDays: number;
}

export interface LivingCostSummary {
  /** Every declared line, in a stable display order. */
  lines: LivingCostLine[];
  /** Deterministically known mandatory fees (already computed for this stay). */
  fixedTotalVnd: number;
  /** Usage-based lines — never added to a total. */
  usageLines: LivingCostLine[];
  /** Amount due at check-in: rent-at-check-in is added by the caller. */
  dueAtCheckinExtrasVnd: number;
  dueDuringStayVnd: number;
  dueAtCheckoutVnd: number;
  deposit: DepositLine | null;
  hasUsage: boolean;
  /** Nothing declared at all. */
  isEmpty: boolean;
}

const vnd = (amount: number, locale: Locale) =>
  `${Math.round(amount).toLocaleString(locale === 'vi' ? 'vi-VN' : 'en-US')} ₫`;

/**
 * Compute what the declaration means for one specific stay.
 * `nights` and `guests` come from the live quote selection.
 */
export function computeLivingCostSummary(
  costs: LivingCosts,
  /**
   * `pets` is optional on purpose: a booking selection passes the number the
   * guest declared, while the policy page and the host preview pass nothing and
   * get the declared rate shown instead of a made-up quantity.
   */
  params: { nights: number; guests: number; pets?: number },
  locale: Locale
): LivingCostSummary {
  const isVi = locale === 'vi';
  const nights = Math.max(1, Math.round(params.nights || 1));
  const guests = Math.max(1, Math.round(params.guests || 1));
  const lines: LivingCostLine[] = [];
  let fixedTotalVnd = 0;
  let dueAtCheckinExtrasVnd = 0;
  let dueDuringStayVnd = 0;
  let dueAtCheckoutVnd = 0;
  let hasUsage = false;

  const pushLine = (line: LivingCostLine) => {
    lines.push(line);
    if (line.kind === 'usage') {
      hasUsage = true;
      return;
    }
    if (!line.amountVnd || line.amountVnd <= 0) return;
    fixedTotalVnd += line.amountVnd;
    if (line.payWhen === 'at_checkin') dueAtCheckinExtrasVnd += line.amountVnd;
    else if (line.payWhen === 'during_stay') dueDuringStayVnd += line.amountVnd;
    else dueAtCheckoutVnd += line.amountVnd;
  };

  const allEntries: Array<{ key: string; item: LivingCostItem; labelEn: string; labelVi: string }> = [
    ...LIVING_COST_KEYS.map((key) => ({
      key,
      item: costs.items[key],
      labelEn: KEY_LABELS[key].en,
      labelVi: KEY_LABELS[key].vi,
    })),
    ...costs.other.map((entry) => ({
      key: `other:${entry.id}`,
      item: entry as LivingCostItem,
      labelEn: entry.labelEn || entry.labelVi,
      labelVi: entry.labelVi || entry.labelEn,
    })),
  ].filter((entry): entry is { key: string; item: LivingCostItem; labelEn: string; labelVi: string } =>
    Boolean(entry.item)
  );

  for (const { key, item, labelEn, labelVi } of allEntries) {
    if (item.mode === 'included') {
      pushLine({
        key,
        labelEn,
        labelVi,
        detailEn: 'Included in the rent',
        detailVi: 'Đã bao gồm trong giá thuê',
        amountVnd: null,
        payWhen: null,
        kind: 'included',
      });
      continue;
    }
    if (item.mode === 'free') {
      pushLine({
        key,
        labelEn,
        labelVi,
        detailEn: 'Free',
        detailVi: 'Miễn phí',
        amountVnd: null,
        payWhen: null,
        kind: 'free',
      });
      continue;
    }
    if (item.mode === 'not_applicable') {
      pushLine({
        key,
        labelEn,
        labelVi,
        detailEn: 'Not applicable',
        detailVi: 'Không áp dụng',
        amountVnd: null,
        payWhen: null,
        kind: 'not_applicable',
      });
      continue;
    }
    if (item.mode === 'usage') {
      const unit = item.unit && USAGE_UNITS.includes(item.unit) ? item.unit : null;
      const rate = item.rateVnd ?? 0;
      const note = isVi ? item.calcNoteVi || item.calcNoteEn : item.calcNoteEn || item.calcNoteVi;
      const rateText = rate > 0 && unit ? `${vnd(rate, locale)} ${livingCostUnitLabel(unit, locale)}` : '';
      pushLine({
        key,
        labelEn,
        labelVi,
        detailEn: [rateText, note].filter(Boolean).join(' · '),
        detailVi: [rateText, note].filter(Boolean).join(' · '),
        amountVnd: null,
        payWhen: item.payWhen,
        kind: 'usage',
      });
      continue;
    }
    if (item.mode === 'fixed') {
      const amount = item.amountVnd ?? 0;
      if (amount <= 0) continue;
      const unit = item.unit;
      let qty = 1;
      let computable = true;
      if (unit === 'per_night') qty = nights;
      else if (unit === 'per_stay') qty = 1;
      else if (unit === 'per_pet_stay') {
        // A pet fee is per pet the guest actually brings — never an assumed one.
        // Without a count (policy page, host preview) the declared rate is shown
        // instead of inventing a quantity; with zero pets there is no row at all.
        if (params.pets === undefined) {
          computable = false;
        } else {
          qty = Math.max(0, Math.round(params.pets));
          if (qty === 0) continue;
        }
      }
      else if (unit === 'per_person_night') {
        const included = item.includedGuests ?? guests;
        qty = Math.max(0, guests - included) * nights;
        if (qty === 0) continue; // no extra guests → nothing to pay, no row
      } else if (unit === 'per_month' || unit === 'per_vehicle_month') {
        // Never guess: the host published one of two exact rules.
        if (item.monthRule === 'prorate_days') {
          qty = nights / 30;
        } else if (item.monthRule === 'per_full_month') {
          const fullMonths = Math.floor(nights / 30);
          if (fullMonths === 0) continue;
          qty = fullMonths;
        } else {
          computable = false;
        }
      } else {
        computable = false;
      }

      if (!computable) {
        pushLine({
          key,
          labelEn,
          labelVi,
          detailEn: `${vnd(amount, locale)} ${unit ? livingCostUnitLabel(unit, locale) : ''}`.trim(),
          detailVi: `${vnd(amount, locale)} ${unit ? livingCostUnitLabel(unit, locale) : ''}`.trim(),
          amountVnd: null,
          payWhen: item.payWhen,
          kind: 'usage',
        });
        continue;
      }

      const total = Math.round(amount * qty);
      // Monthly rules are spelled out so nobody has to guess a rounding:
      // pro-rata shows the exact nights/30 ratio, per-full-month shows how many
      // 30-day blocks apply and that leftover nights are not charged.
      let ruleNote = '';
      if ((unit === 'per_month' || unit === 'per_vehicle_month') && item.monthRule === 'prorate_days') {
        ruleNote = isVi
          ? ` (${nights}/30 đêm, làm tròn tới đồng)`
          : ` (${nights}/30 nights, rounded to the đồng)`;
        if (isVi) ruleNote = ` (${nights}/30 đêm, làm tròn tới đồng)`;
      } else if (
        (unit === 'per_month' || unit === 'per_vehicle_month') &&
        item.monthRule === 'per_full_month'
      ) {
        const leftover = nights % 30;
        ruleNote = isVi
          ? ` (khối 30 ngày${leftover > 0 ? `, ${leftover} đêm còn lại không thu` : ''})`
          : ` (30-day blocks${leftover > 0 ? `, ${leftover} leftover night(s) not charged` : ''})`;
      }
      const detailEn = `${vnd(amount, locale)} ${unit ? livingCostUnitLabel(unit, locale) : ''}${
        qty !== 1 ? ` × ${Number(qty.toFixed(2))}` : ''
      }${ruleNote}`;
      pushLine({
        key,
        labelEn,
        labelVi,
        detailEn,
        detailVi: detailEn,
        amountVnd: total,
        payWhen: item.payWhen,
        kind: 'fixed',
      });
    }
  }

  const deposit =
    costs.deposit.required === true &&
    (costs.deposit.amountVnd ?? 0) > 0 &&
    costs.deposit.payWhen &&
    costs.deposit.method &&
    (costs.deposit.refundWithinDays ?? 0) > 0
      ? {
          amountVnd: costs.deposit.amountVnd as number,
          method: costs.deposit.method,
          payWhen: costs.deposit.payWhen,
          deductionNoteEn: costs.deposit.deductionNoteEn,
          deductionNoteVi: costs.deposit.deductionNoteVi,
          refundWithinDays: costs.deposit.refundWithinDays as number,
        }
      : null;

  return {
    lines,
    fixedTotalVnd,
    usageLines: lines.filter((line) => line.kind === 'usage'),
    dueAtCheckinExtrasVnd,
    dueDuringStayVnd,
    dueAtCheckoutVnd,
    deposit,
    hasUsage,
    isEmpty: lines.length === 0 && !deposit,
  };
}

/* -------------------------------------------------------------------------- */
/* Platform-wide asset responsibility (guest & host obligations)               */
/* -------------------------------------------------------------------------- */

export interface AssetResponsibilityClause {
  en: string;
  vi: string;
}

/**
 * Standard VietNomad terms attached to every booking. Not host-editable:
 * they describe how damage claims are handled platform-wide.
 */
export const ASSET_RESPONSIBILITY_CLAUSES: AssetResponsibilityClause[] = [
  {
    en: 'You take care of the furniture, fixtures and equipment and use them as intended.',
    vi: 'Bạn giữ gìn và sử dụng đúng cách đồ nội thất, trang thiết bị của chỗ ở.',
  },
  {
    en: 'Tell the host as soon as you notice any damage.',
    vi: 'Thông báo cho chủ nhà ngay khi phát hiện hư hỏng.',
  },
  {
    en: 'You are responsible for proven damage or loss caused by you or your guests.',
    vi: 'Bạn chịu trách nhiệm đối với thiệt hại thực tế có căn cứ do bạn hoặc người bạn mời đến gây ra.',
  },
  {
    en: 'The host is responsible for normal wear and tear, pre-existing damage and issues not caused by you.',
    vi: 'Chủ nhà chịu trách nhiệm đối với hao mòn tự nhiên, hư hỏng có sẵn và sự cố không do lỗi của khách.',
  },
  {
    en: 'Any claim must come with evidence (photos, messages, tickets) that establishes the loss.',
    vi: 'Yêu cầu bồi thường phải có bằng chứng (ảnh, tin nhắn, ticket) xác định được thiệt hại.',
  },
  {
    en: 'VietNomad helps coordinate a resolution but does not insure or compensate the guest by default.',
    vi: 'VietNomad hỗ trợ điều phối giải quyết tranh chấp nhưng không mặc định bảo lãnh hoặc bồi thường thay khách.',
  },
];
