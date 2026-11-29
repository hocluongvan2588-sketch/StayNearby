'use client';

import { AlertCircle, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import {
  DEPOSIT_METHODS,
  EMPTY_ITEM,
  ESSENTIAL_LIVING_COST_KEYS,
  LIVING_COST_KEYS,
  PAY_WHEN_OPTIONS,
  USAGE_UNITS,
  depositMethodLabel,
  hasDeclaredCosts,
  essentialLabel,
  livingCostLabel,
  livingCostUnitLabel,
  missingEssentialCosts,
  payWhenLabel,
  validateLivingCosts,
  type DepositMethod,
  type LivingCostItem,
  type LivingCostKey,
  type LivingCostMode,
  type LivingCostUnit,
  type LivingCosts,
  type PayWhen,
} from '@/lib/living-costs';
import type { Locale } from '@/lib/i18n';
import { ListingHint, ListingInput, ListingSelect } from '@/components/listing-form';

const MODE_LABELS: Record<LivingCostMode, { en: string; vi: string }> = {
  undeclared: { en: 'Not declared yet', vi: 'Chưa khai báo' },
  included: { en: 'Included in rent', vi: 'Đã bao gồm trong giá thuê' },
  free: { en: 'Free of charge', vi: 'Miễn phí' },
  usage: { en: 'Charged by usage', vi: 'Theo mức sử dụng' },
  fixed: { en: 'Fixed fee', vi: 'Thu cố định' },
  not_applicable: { en: 'Not applicable', vi: 'Không áp dụng' },
};

/** Units allowed for a fixed fee (meter units belong to `usage`). */
const FIXED_UNITS: LivingCostUnit[] = [
  'per_stay',
  'per_night',
  'per_person_night',
  'per_pet_stay',
  'per_month',
  'per_vehicle_month',
];

const numberOrNull = (raw: string): number | null => {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : null;
};

/**
 * P8 — one editor for the ten living-cost lines, the refundable deposit and any
 * host-defined extra fee. Shared by the listing Editor and the create Wizard so
 * the two forms cannot drift, and it calls the same validator as the server.
 */
export function LivingCostsEditor({
  value,
  onChange,
  locale,
  areaHint,
}: {
  value: LivingCosts;
  onChange: (next: LivingCosts) => void;
  locale: Locale;
  areaHint?: React.ReactNode;
}) {
  const isVi = locale === 'vi';
  const missing = missingEssentialCosts(value);
  const issues = validateLivingCosts(value);
  const declared = hasDeclaredCosts(value);

  const patch = (next: Partial<LivingCosts>) => onChange({ ...value, ...next });

  const setItem = (key: LivingCostKey, itemPatch: Partial<LivingCostItem>) => {
    const current = value.items[key] ?? EMPTY_ITEM;
    const next: LivingCostItem = { ...current, ...itemPatch };
    // Mode changes reset fields that no longer apply — never leave a stale price.
    if (itemPatch.mode && itemPatch.mode !== current.mode) {
      next.amountVnd = null;
      next.rateVnd = null;
      next.unit = null;
      next.payWhen = null;
      next.monthRule = null;
      if (itemPatch.mode === 'included' || itemPatch.mode === 'free') {
        next.rateVnd = null;
      }
      if (itemPatch.mode !== 'usage') next.calcNoteEn = next.calcNoteVi = '';
      if (key !== 'extraGuest') next.includedGuests = null;
    }
    patch({ items: { ...value.items, [key]: next } });
  };

  const setDeposit = (depositPatch: Partial<LivingCosts['deposit']>) =>
    patch({ deposit: { ...value.deposit, ...depositPatch } });

  const setOther = (index: number, itemPatch: Partial<LivingCosts['other'][number]>) => {
    const other = value.other.map((row, i) => (i === index ? { ...row, ...itemPatch } : row));
    patch({ other });
  };

  const addOther = () =>
    patch({
      other: [
        ...value.other,
        {
          ...EMPTY_ITEM,
          id: `other-${Date.now()}`,
          labelEn: '',
          labelVi: '',
        },
      ],
    });

  const removeOther = (index: number) =>
    patch({ other: value.other.filter((_, i) => i !== index) });

  const renderItem = (key: LivingCostKey, item: LivingCostItem, label: string) => {
    const essential = ESSENTIAL_LIVING_COST_KEYS.includes(key);
    const isMissing = missing.includes(key);
    const mode = item.mode;
    const unitOptions =
      mode === 'usage'
        ? USAGE_UNITS
        : FIXED_UNITS;

    return (
      <div
        key={key}
        className="rounded-xl border border-[#E5DFD3] bg-white p-3"
        data-testid={`living-cost-${key}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[#1F2A26]">
            {label}
            {essential ? (
              <span className="ml-1.5 rounded bg-[#F1EFE7] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#53635D]">
                {isVi ? 'thiết yếu' : 'required'}
              </span>
            ) : null}
          </span>
          {isMissing ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#A3552B]">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden />
              {isVi ? 'Chưa khai báo' : 'Not declared'}
            </span>
          ) : null}
        </div>

        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <ListingSelect
            label={isVi ? 'Chế độ' : 'Mode'}
            value={mode}
            onChange={(v) => setItem(key, { mode: v as LivingCostMode })}
            options={LIVING_COST_KEYS.length
              ? (
                  [
                    'undeclared',
                    'included',
                    'free',
                    'usage',
                    'fixed',
                    'not_applicable',
                  ] as LivingCostMode[]
                ).map((m) => ({ value: m, label: MODE_LABELS[m][locale] }))
              : []}
          />
          {mode === 'fixed' ? (
            <ListingInput
              type="number"
              min={0}
              step={1000}
              label={isVi ? 'Số tiền (VND)' : 'Amount (VND)'}
              value={item.amountVnd === null ? '' : String(item.amountVnd)}
              onChange={(v) => setItem(key, { amountVnd: numberOrNull(v) })}
            />
          ) : null}
          {mode === 'usage' ? (
            <ListingInput
              type="number"
              min={0}
              step={100}
              label={isVi ? 'Đơn giá / đơn vị (VND)' : 'Rate / unit (VND)'}
              value={item.rateVnd === null ? '' : String(item.rateVnd)}
              onChange={(v) => setItem(key, { rateVnd: numberOrNull(v) })}
            />
          ) : null}
        </div>

        {mode === 'fixed' || mode === 'usage' ? (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <ListingSelect
              label={isVi ? 'Đơn vị tính' : 'Unit'}
              value={item.unit ?? ''}
              onChange={(v) => setItem(key, { unit: (v || null) as LivingCostUnit | null })}
              options={[
                { value: '', label: isVi ? 'Chọn đơn vị' : 'Select a unit' },
                ...unitOptions.map((u) => ({
                  value: u,
                  label: livingCostUnitLabel(u, locale),
                })),
              ]}
            />
            <ListingSelect
              label={isVi ? 'Trả khi nào' : 'Paid when'}
              value={item.payWhen ?? ''}
              onChange={(v) => setItem(key, { payWhen: (v || null) as PayWhen | null })}
              options={[
                { value: '', label: isVi ? 'Chọn thời điểm' : 'Select when' },
                ...PAY_WHEN_OPTIONS.map((p) => ({
                  value: p,
                  label: payWhenLabel(p, locale),
                })),
              ]}
            />
            {item.unit === 'per_month' && mode === 'fixed' ? (
              <ListingSelect
                label={isVi ? 'Quy tắc theo tháng' : 'Monthly rule'}
                value={item.monthRule ?? ''}
                onChange={(v) =>
                  setItem(key, {
                    monthRule: (v || null) as LivingCostItem['monthRule'],
                  })
                }
                options={[
                  { value: '', label: isVi ? 'Chọn quy tắc' : 'Select a rule' },
                  {
                    value: 'prorate_days',
                    label: isVi ? 'Tính theo số ngày ở' : 'Prorated by days stayed',
                  },
                  {
                    value: 'per_full_month',
                    label: isVi ? 'Mỗi tháng trọn (không chia lẻ)' : 'Per full month only',
                  },
                ]}
              />
            ) : null}
            {mode === 'usage' ? (
              <>
                <ListingInput
                  label={isVi ? 'Cách tính (EN)' : 'How it is calculated (EN)'}
                  value={item.calcNoteEn}
                  onChange={(v) => setItem(key, { calcNoteEn: v })}
                />
                <ListingInput
                  label={isVi ? 'Cách tính (VI)' : 'How it is calculated (VI)'}
                  value={item.calcNoteVi}
                  onChange={(v) => setItem(key, { calcNoteVi: v })}
                />
              </>
            ) : null}
          </div>
        ) : null}

        {key === 'extraGuest' && (mode === 'fixed' || mode === 'usage') ? (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <ListingInput
              type="number"
              min={0}
              max={20}
              label={
                isVi
                  ? 'Số khách đã gồm trong giá thuê'
                  : 'Guests already included in the rent'
              }
              value={item.includedGuests === null ? '' : String(item.includedGuests)}
              onChange={(v) => setItem(key, { includedGuests: numberOrNull(v) })}
            />
            <ListingHint>
              {isVi
                ? 'Phụ phí tính tự động theo số khách thực tế khi đặt.'
                : 'The fee is applied automatically to the actual guest count at booking.'}
            </ListingHint>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-4" data-testid="living-costs-editor">
      <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3">
        <p className="text-sm text-[#3C4A44]">
          {isVi
            ? 'Khai báo từng khoản cho rõ: đã bao gồm, miễn phí, thu cố định hay theo mức sử dụng. Khoản bắt buộc phải có số tiền, đơn vị và thời điểm trả — không dùng câu “liên hệ để biết giá”. Bạn có thể lưu nháp, nhưng phải khai báo đủ các khoản thiết yếu trước khi mở đặt phòng.'
            : 'Declare every fee explicitly: included, free, fixed or by usage. A mandatory fee needs an amount, a unit and when it is paid — “contact us for the price” is not allowed. You can save a draft at any time, but the essential lines must be declared before the listing can be opened for booking.'}
        </p>
        {areaHint ? <div className="mt-2">{areaHint}</div> : null}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold">
          {missing.length === 0 ? (
            <span className="inline-flex items-center gap-1 text-[#164E3F]">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
              {isVi ? 'Đã khai báo đủ khoản thiết yếu' : 'All essential lines declared'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[#A3552B]">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden />
              {isVi
                ? `Còn thiếu: ${missing.map((k) => essentialLabel(k, locale)).join(', ')}`
                : `Still missing: ${missing.map((k) => essentialLabel(k, locale)).join(', ')}`}
            </span>
          )}
          {!declared ? (
            <span className="text-[#53635D]">
              {isVi ? '· Chưa khai báo khoản nào' : '· Nothing declared yet'}
            </span>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        {LIVING_COST_KEYS.map((key) =>
          renderItem(key, value.items[key] ?? EMPTY_ITEM, livingCostLabel(key, locale))
        )}
      </div>

      {/* Host-defined extra fee — capped at 5, never a substitute for the 10 lines. */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold text-[#1F2A26]">
            {isVi ? 'Khoản khác' : 'Other fees'}
          </h4>
          <button
            type="button"
            onClick={addOther}
            disabled={value.other.length >= 5}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white px-2 py-1 text-xs font-semibold text-[#164E3F] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {isVi ? 'Thêm khoản' : 'Add fee'}
          </button>
        </div>
        {value.other.map((row, index) => (
          <div key={row.id} className="rounded-xl border border-[#E5DFD3] bg-white p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <ListingInput
                label={isVi ? 'Tên khoản (EN)' : 'Fee name (EN)'}
                value={row.labelEn}
                onChange={(v) => setOther(index, { labelEn: v })}
              />
              <ListingInput
                label={isVi ? 'Tên khoản (VI)' : 'Fee name (VI)'}
                value={row.labelVi}
                onChange={(v) => setOther(index, { labelVi: v })}
              />
              <ListingSelect
                label={isVi ? 'Chế độ' : 'Mode'}
                value={row.mode}
                onChange={(v) => setOther(index, { mode: v as LivingCostMode })}
                options={(['included', 'free', 'usage', 'fixed', 'not_applicable'] as LivingCostMode[]).map(
                  (m) => ({ value: m, label: MODE_LABELS[m][locale] })
                )}
              />
              {row.mode === 'fixed' || row.mode === 'usage' ? (
                <>
                  <ListingInput
                    type="number"
                    min={0}
                    step={1000}
                    label={isVi ? 'Số tiền (VND)' : 'Amount (VND)'}
                    value={
                      row.mode === 'usage'
                        ? row.rateVnd === null
                          ? ''
                          : String(row.rateVnd)
                        : row.amountVnd === null
                          ? ''
                          : String(row.amountVnd)
                    }
                    onChange={(v) =>
                      setOther(
                        index,
                        row.mode === 'usage'
                          ? { rateVnd: numberOrNull(v) }
                          : { amountVnd: numberOrNull(v) }
                      )
                    }
                  />
                  <ListingSelect
                    label={isVi ? 'Đơn vị tính' : 'Unit'}
                    value={row.unit ?? ''}
                    onChange={(v) =>
                      setOther(index, { unit: (v || null) as LivingCostUnit | null })
                    }
                    options={[
                      { value: '', label: isVi ? 'Chọn đơn vị' : 'Select a unit' },
                      ...(row.mode === 'usage' ? USAGE_UNITS : FIXED_UNITS).map((u) => ({
                        value: u,
                        label: livingCostUnitLabel(u, locale),
                      })),
                    ]}
                  />
                  <ListingSelect
                    label={isVi ? 'Trả khi nào' : 'Paid when'}
                    value={row.payWhen ?? ''}
                    onChange={(v) =>
                      setOther(index, { payWhen: (v || null) as PayWhen | null })
                    }
                    options={[
                      { value: '', label: isVi ? 'Chọn thời điểm' : 'Select when' },
                      ...PAY_WHEN_OPTIONS.map((p) => ({
                        value: p,
                        label: payWhenLabel(p, locale),
                      })),
                    ]}
                  />
                </>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => removeOther(index)}
              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[#A3552B]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              {isVi ? 'Xoá khoản này' : 'Remove this fee'}
            </button>
          </div>
        ))}
      </div>

      {/* Refundable deposit — never part of any total. */}
      <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3">
        <h4 className="text-sm font-semibold text-[#1F2A26]">
          {isVi ? 'Cọc tài sản (hoàn lại)' : 'Security deposit (refundable)'}
        </h4>
        <ListingHint>
          {isVi
            ? 'Cọc được hoàn lại và không tính vào tổng chi phí thuê. Nêu rõ mức cọc, cách trả, điều kiện khấu trừ và thời hạn hoàn.'
            : 'The deposit is refunded and is never counted in the rental total. State the amount, how it is paid, the deduction rules and the refund window.'}
        </ListingHint>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <ListingSelect
            label={isVi ? 'Có yêu cầu cọc?' : 'Deposit required?'}
            value={value.deposit.required === null ? '' : value.deposit.required ? 'yes' : 'no'}
            onChange={(v) =>
              setDeposit({ required: v === 'yes' ? true : v === 'no' ? false : null })
            }
            options={[
              { value: '', label: isVi ? 'Chưa quy định' : 'Not stated' },
              { value: 'yes', label: isVi ? 'Có' : 'Yes' },
              { value: 'no', label: isVi ? 'Không' : 'No' },
            ]}
          />
          {value.deposit.required ? (
            <>
              <ListingInput
                type="number"
                min={0}
                step={50000}
                label={isVi ? 'Mức cọc (VND)' : 'Deposit amount (VND)'}
                value={
                  value.deposit.amountVnd === null ? '' : String(value.deposit.amountVnd)
                }
                onChange={(v) => setDeposit({ amountVnd: numberOrNull(v) })}
              />
              <ListingSelect
                label={isVi ? 'Trả khi nào' : 'Paid when'}
                value={value.deposit.payWhen ?? ''}
                onChange={(v) => setDeposit({ payWhen: (v || null) as PayWhen | null })}
                options={[
                  { value: '', label: isVi ? 'Chọn thời điểm' : 'Select when' },
                  ...PAY_WHEN_OPTIONS.map((p) => ({
                    value: p,
                    label: payWhenLabel(p, locale),
                  })),
                ]}
              />
              <ListingSelect
                label={isVi ? 'Hình thức trả' : 'Payment method'}
                value={value.deposit.method ?? ''}
                onChange={(v) =>
                  setDeposit({ method: (v || null) as DepositMethod | null })
                }
                options={[
                  { value: '', label: isVi ? 'Chọn hình thức' : 'Select a method' },
                  ...DEPOSIT_METHODS.map((m) => ({
                    value: m,
                    label: depositMethodLabel(m, locale),
                  })),
                ]}
              />
              <ListingInput
                type="number"
                min={0}
                max={90}
                label={isVi ? 'Hoàn trong (ngày)' : 'Refund within (days)'}
                value={
                  value.deposit.refundWithinDays === null
                    ? ''
                    : String(value.deposit.refundWithinDays)
                }
                onChange={(v) => setDeposit({ refundWithinDays: numberOrNull(v) })}
              />
              <ListingInput
                label={isVi ? 'Điều kiện khấu trừ (EN)' : 'Deduction rules (EN)'}
                value={value.deposit.deductionNoteEn}
                onChange={(v) => setDeposit({ deductionNoteEn: v })}
              />
              <ListingInput
                label={isVi ? 'Điều kiện khấu trừ (VI)' : 'Deduction rules (VI)'}
                value={value.deposit.deductionNoteVi}
                onChange={(v) => setDeposit({ deductionNoteVi: v })}
              />
            </>
          ) : null}
        </div>
      </div>

      {issues.length > 0 ? (
        <ul className="space-y-1 rounded-xl border border-[#E7C9B4] bg-[#FDF4EE] p-3 text-xs text-[#8A4A22]">
          {issues.map((issue) => (
            <li key={issue.field} className="flex gap-1.5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{isVi ? issue.vi : issue.en}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
