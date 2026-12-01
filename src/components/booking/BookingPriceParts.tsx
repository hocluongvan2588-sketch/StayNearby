'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Info, Minus, Plus } from 'lucide-react';
import { POLICY_MIN_NIGHTS, STAY_PACKAGE_TIERS, type StayPackageTier } from '@/lib/business-rules';
import { getTodayIsoVietnam } from '@/lib/dates';
import { formatCountNoun, formatStayDateLabel } from '@/lib/i18n';
import { formatPartyShort } from '@/lib/party';
import { calculateStayQuote } from '@/lib/pricing';
import { usePreferences } from '../PreferencesProvider';
import { PartyRows, PartySummary } from './PartyPicker';
import type { BookingSelectionController } from './useBookingSelection';

/**
 * Price/selection blocks shared by the stay-page widget and the checkout page.
 * One definition each — the two surfaces differ only in what they surround
 * these blocks with, never in what they say.
 */

const FIELD_LABEL = 'block text-[10px] font-semibold uppercase tracking-wider text-[#53635D]';

export function SelectionFields({
  ctl,
  showRoomSelect = true,
  dense = false,
}: {
  ctl: BookingSelectionController;
  showRoomSelect?: boolean;
  dense?: boolean;
}) {
  const { locale, formatMoney, isVi } = ctl;
  const { platformConfig } = usePreferences();
  const field = dense ? 'px-3 py-2' : 'px-3.5 py-2.5';
  const text = dense ? 'text-[12px]' : 'text-[13px]';

  // "Who's coming" opens under the grid, full width: a floating panel would be
  // clipped by the phone sheet's scroll area. Clicking anywhere else — or
  // Escape — closes it again, the way the Airbnb panel does.
  const [partyOpen, setPartyOpen] = useState(false);
  const partyRoot = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!partyOpen) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!partyRoot.current?.contains(event.target as Node)) setPartyOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPartyOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [partyOpen]);

  return (
    <div className="space-y-2.5" ref={partyRoot}>
      {showRoomSelect && ctl.stay.rooms.length > 1 && (
        <label className="block">
          <span className={FIELD_LABEL}>{isVi ? 'Loại phòng' : 'Room option'}</span>
          <select
            value={ctl.roomId}
            onChange={(e) => ctl.setRoomId(e.target.value)}
            className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D4CEC2] bg-white px-3 text-[13px] font-medium text-[#17221E] outline-none focus:border-[#164E3F]"
          >
            {ctl.stay.rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {isVi ? r.nameVi : r.nameEn} (
                {formatCountNoun(r.maxGuests, 'guest', 'guests', 'khách', locale)})
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-[#D4CEC2] bg-white">
        <label className={`block border-b border-r border-[#D4CEC2] ${field}`}>
          <span className={FIELD_LABEL}>{isVi ? 'Nhận phòng' : 'Check-in'}</span>
          {/* A native date input cannot grey single days out, so the calendar
              refuses them instead: a date whose contiguous free run is shorter
              than the minimum is snapped to the nearest bookable one, and the
              reason is printed right here. */}
          <input
            type="date"
            min={getTodayIsoVietnam()}
            value={ctl.checkIn}
            onChange={(e) => ctl.setCheckIn(e.target.value)}
            title={
              isVi
                ? `Chỉ chọn được ngày còn trống liền mạch từ ${ctl.minNights} đêm trở lên.`
                : `Only dates with at least ${ctl.minNights} free nights in a row can be selected.`
            }
            aria-invalid={!ctl.isValidCheckIn(ctl.checkIn)}
            className={`mt-0.5 w-full bg-transparent font-semibold text-[#17221E] outline-none ${text}`}
          />
        </label>

        <div className={`border-b border-[#D4CEC2] ${field}`}>
          <span className={FIELD_LABEL}>{isVi ? 'Trả phòng' : 'Check-out'}</span>
          <p className={`mt-0.5 truncate font-semibold text-[#17221E] ${text}`}>
            {formatStayDateLabel(ctl.checkOut, locale)}
          </p>
          <p className="text-[11px] text-[#53635D]">
            {formatCountNoun(ctl.totalNights, 'night', 'nights', 'đêm', locale)}
          </p>
        </div>

        <label className={`block border-r border-[#D4CEC2] ${field}`}>
          <span className={FIELD_LABEL}>{isVi ? 'Kỳ lưu trú' : 'Stay length'}</span>
          <select
            value={ctl.baseTier}
            onChange={(e) => ctl.setBaseTier(Number(e.target.value) as StayPackageTier)}
            className={`mt-0.5 w-full bg-transparent font-semibold text-[#17221E] outline-none ${text}`}
          >
            {STAY_PACKAGE_TIERS.map((tier) => {
              const tierQuote = calculateStayQuote({
                pkg: ctl.selectedPkg!,
                nights: Math.max(tier, ctl.minNights),
                serviceFeeRate: platformConfig.serviceFeeRate,
                vatDiscountRate: platformConfig.vatDiscountRate,
                premiumRewardRate: platformConfig.premiumRewardRate,
              });
              return (
                <option key={tier} value={tier}>
                  {isVi ? `${tier} đêm` : `${tier} nights`}
                  {dense ? '' : ` · ${formatMoney(tierQuote.totalStayVnd)}`}
                </option>
              );
            })}
          </select>
          {ctl.minNights > POLICY_MIN_NIGHTS && (
            <p className="text-[11px] text-[#164E3F]">
              {isVi ? `Tối thiểu ${ctl.minNights} đêm` : `Minimum ${ctl.minNights} nights`}
            </p>
          )}
        </label>

        <PartySummary
          ctl={ctl}
          dense={dense}
          open={partyOpen}
          onToggle={() => setPartyOpen((v) => !v)}
          summary={formatPartyShort(
            {
              adultsCount: ctl.adultsCount,
              childrenCount: ctl.childrenCount,
              infantsCount: ctl.infantsCount,
              petsCount: ctl.petsCount,
            },
            locale
          )}
        />
      </div>

      {partyOpen && <PartyRows ctl={ctl} />}

      {/* Why the calendar moved, or why nothing is bookable. Full width under
          the grid on purpose: inside the narrow check-in cell these sentences
          wrap into a tall column on phones and stretch the row. */}
      {ctl.dateNotice && (
        <p className="rounded-xl bg-[#FAEDE5] px-3.5 py-2 text-[12px] leading-snug text-[#C25E28]">
          {ctl.dateNotice}
        </p>
      )}

      {/* The selected length may be longer than the free run behind the current
          check-in — offer the soonest date that fits instead of letting the
          guest discover it at checkout. */}
      {ctl.suggestedCheckIn && (
        <button
          type="button"
          onClick={() => ctl.setCheckIn(ctl.suggestedCheckIn!)}
          className="w-full rounded-xl bg-[#FAEDE5] px-3.5 py-2 text-left text-[12px] font-medium leading-snug text-[#C25E28] transition hover:bg-[#f6e2d6]"
        >
          {isVi
            ? `Kỳ ${ctl.totalNights} đêm chỉ đặt được từ ${formatStayDateLabel(
                ctl.suggestedCheckIn,
                locale
              )} — chạm để chuyển sang ngày này`
            : `A ${ctl.totalNights}-night stay is possible from ${formatStayDateLabel(
                ctl.suggestedCheckIn,
                locale
              )} at the earliest — tap to move to that date`}
        </button>
      )}

      <div className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF8F3] px-3.5 py-2">
        <span className="text-xs font-medium text-[#53635D]">
          {isVi ? 'Thêm đêm lẻ' : 'Extra nights'}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => ctl.setExtraNights((n) => Math.max(ctl.extraNightsFloor, n - 1))}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#D4CEC2] bg-white text-[#53635D] transition hover:text-[#17221E]"
            aria-label={isVi ? 'Giảm đêm lẻ' : 'Decrease extra nights'}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="w-8 text-center text-[13px] font-semibold tabular-nums text-[#17221E]">
            +{ctl.effectiveExtraNights}
          </span>
          <button
            type="button"
            onClick={() => ctl.setExtraNights((n) => Math.min(60, n + 1))}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#D4CEC2] bg-white text-[#53635D] transition hover:text-[#17221E]"
            aria-label={isVi ? 'Tăng đêm lẻ' : 'Increase extra nights'}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** The payment split — stated once per surface, never repeated. */
export function PaymentSplitBlock({
  ctl,
  className = '',
}: {
  ctl: BookingSelectionController;
  className?: string;
}) {
  const { formatMoney, isVi } = ctl;
  // Guests asked two things about this row: what the deposit actually gets
  // them, and why it sometimes reads 0 ₫. So the label stays its own link —
  // the answer opens right here instead of navigating away from the money
  // moment — and it now leads with the guarantees the code really implements
  // (nights locked, 48h cooling-off, full refund when the host declines, credit
  // back on a later cancellation) instead of restating mechanics. A zero is
  // never left bare either: reward credit or a VietNomad-funded promo can cover
  // the fee in full, and an unexplained "0 ₫" reads as a bug, not as good news.
  const [holdExplained, setHoldExplained] = useState(false);
  if (!ctl.quote) return null;
  const { costSummary, quote } = ctl;

  const policy = ctl.checkoutPolicy?.cancellationPolicy ?? 'moderate';
  const strict = policy === 'strict';
  const nothingDue = quote.feeOnlineVnd === 0;
  const creditCovered = nothingDue && quote.rewardCreditUsedVnd > 0;
  const promoCovered = nothingDue && !creditCovered && quote.promoFeeDiscountVnd > 0;
  // Moderate asks one full day of notice per booked night (pricing.ts:271-275).
  const noticeLabel =
    policy === 'flexible'
      ? isVi
        ? '48 giờ'
        : '48 hours'
      : isVi
        ? `${ctl.totalNights} ngày`
        : `${ctl.totalNights} days`;

  const holdBenefits: Array<{ text: string; caution?: boolean }> = [
    {
      text: isVi
        ? 'Giữ đêm ngay lập tức — không ai đặt được chỗ này.'
        : 'Held instantly — nobody else can book these nights.',
    },
    strict
      ? {
          caution: true,
          text: isVi
            ? 'Huỷ chặt chẽ: cọc không hoàn lại.'
            : 'Strict cancellation: the deposit is non-refundable.',
        }
      : {
          text: isVi
            ? 'Đổi ý trong 48 giờ đầu: hoàn 100%.'
            : 'Change your mind within 48 hours: full refund.',
        },
    {
      text: isVi
        ? 'Chủ nhà từ chối: hoàn 100%.'
        : 'Host declines: full refund.',
    },
    ...(strict
      ? []
      : [
          {
            text: isVi
              ? `Báo trước ${noticeLabel}: hoàn 100% bằng tiền thưởng.`
              : `Cancel with ${noticeLabel} notice: 100% back as credit.`,
          },
        ]),
    {
      text: isVi
        ? 'Giá chốt lúc đặt; tiền thuê trả khi nhận phòng.'
        : 'Price locked at booking; rent is paid at check-in.',
    },
  ];

  return (
    <div
      className={`space-y-1.5 rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-3 text-[13px] ${className}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <button
          type="button"
          onClick={() => setHoldExplained((v) => !v)}
          aria-expanded={holdExplained}
          className="inline-flex items-center gap-1 text-left text-[#53635D] underline decoration-[#C9C2B4] decoration-dotted underline-offset-4 transition hover:text-[#17221E]"
        >
          {isVi ? 'Đặt cọc giữ chỗ' : 'Hold deposit today'}
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </button>
        <strong className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-[#164E3F]">
          {formatMoney(quote.feeOnlineVnd)}
        </strong>
      </div>
      {nothingDue && (
        <p className="text-[11px] leading-relaxed text-[#164E3F]">
          {creditCovered
            ? isVi
              ? 'Tiền thưởng đã trả khoản này — hôm nay không phải thanh toán.'
              : 'Covered by your reward credit — nothing due today.'
            : promoCovered
              ? isVi
                ? `Mã ${quote.promotionCode} đã miễn khoản này — hôm nay không phải thanh toán.`
                : `Code ${quote.promotionCode} waives this — nothing due today.`
              : isVi
                ? 'Chỗ ở này không thu cọc — trả toàn bộ khi nhận phòng.'
                : 'No deposit on this stay — pay everything at check-in.'}
        </p>
      )}
      {holdExplained && (
        <div className="space-y-1 pt-0.5">
          <p className="text-[11px] font-semibold text-[#17221E]">
            {isVi ? 'Cọc này bảo vệ bạn:' : 'What your deposit covers:'}
          </p>
          <ul className="space-y-1">
            {holdBenefits.map((benefit) => (
              <li key={benefit.text} className="flex items-start gap-1.5 text-[11px] leading-relaxed">
                {benefit.caution ? (
                  <Info className="mt-0.5 h-3 w-3 shrink-0 text-[#C25E28]" aria-hidden />
                ) : (
                  <Check className="mt-0.5 h-3 w-3 shrink-0 text-[#164E3F]" aria-hidden />
                )}
                <span className={benefit.caution ? 'text-[#C25E28]' : 'text-[#53635D]'}>
                  {benefit.text}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[#53635D]">
          {isVi ? 'Trả chủ nhà khi nhận phòng' : 'Pay host at check-in'}
        </span>
        <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-[#17221E]">
          {formatMoney(ctl.dueAtCheckinTotalVnd)}
        </span>
      </div>
      {costSummary.fixedTotalVnd > 0 && (
        <p className="text-[11px] text-[#53635D]">
          {isVi
            ? `Đã gồm ${formatMoney(costSummary.fixedTotalVnd)} phí bắt buộc.`
            : `Includes ${formatMoney(costSummary.fixedTotalVnd)} of mandatory fees.`}
        </p>
      )}
      {costSummary.hasUsage && (
        <p className="text-[11px] text-[#53635D]">
          {isVi
            ? 'Điện, nước… tính theo đồng hồ thực tế khi trả phòng.'
            : 'Electricity, water… metered at check-out.'}
        </p>
      )}
      {costSummary.deposit && (
        <p className="text-[11px] text-[#53635D]">
          {isVi
            ? `Cọc hoàn lại ${formatMoney(costSummary.deposit.amountVnd)}, không nằm trong tổng trên.`
            : `Refundable deposit ${formatMoney(costSummary.deposit.amountVnd)}, not part of the totals above.`}
        </p>
      )}
    </div>
  );
}

/** Full itemised breakdown (rent, fees, discounts, mandatory + usage, deposit). */
export function PriceBreakdownBlock({
  ctl,
  className = '',
}: {
  ctl: BookingSelectionController;
  className?: string;
}) {
  const { formatMoney, isVi } = ctl;
  const { quote, costSummary } = ctl;
  if (!quote) return null;

  // Gross platform fee: rent + fee − promo − VAT − credit = the printed total.
  // Quotes stored before baseBookingFeeVnd existed still net out correctly.
  const grossFeeVnd =
    quote.baseBookingFeeVnd ??
    quote.serviceFeeVnd + quote.vatDiscountVnd + quote.promoFeeDiscountVnd;

  return (
    <div
      className={`space-y-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3.5 text-[13px] ${className}`}
    >
      <div className="flex items-center justify-between gap-3 text-[#53635D]">
        <span>
          {isVi
            ? `Tiền thuê (${ctl.totalNights} đêm)`
            : `Rent (${ctl.totalNights} nights)`}
        </span>
        <span className="shrink-0 whitespace-nowrap tabular-nums text-[#17221E]">{formatMoney(quote.wholesaleTotalVnd)}</span>
      </div>

      {/* The fee is printed GROSS so every deduction below is counted exactly
          once: serviceFeeVnd is already net of the VAT waiver and the fee-side
          promo (pricing.ts:151,188), so listing it next to those rows subtracted
          the same money twice and the rows no longer summed to the total. */}
      <div className="flex items-center justify-between gap-3 text-[#53635D]">
        <span>{isVi ? 'Phí dịch vụ VietNomad' : 'VietNomad service fee'}</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums text-[#17221E]">{formatMoney(grossFeeVnd)}</span>
      </div>

      {quote.promotionDiscountVnd > 0 && (
        <div className="flex items-center justify-between gap-3 font-medium text-[#164E3F]">
          <span>
            {isVi ? `Mã ưu đãi ${quote.promotionCode}` : `Promo ${quote.promotionCode}`}
          </span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">-{formatMoney(quote.promotionDiscountVnd)}</span>
        </div>
      )}

      {quote.vatDiscountVnd > 0 && (
        <div className="flex items-center justify-between gap-3 font-medium text-[#164E3F]">
          <span>{isVi ? 'Giảm VAT hội viên' : 'VAT-free savings'}</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">-{formatMoney(quote.vatDiscountVnd)}</span>
        </div>
      )}

      {quote.rewardCreditUsedVnd > 0 && (
        <div className="flex items-center justify-between gap-3 font-medium text-[#C25E28]">
          {/* A totals row is a noun, not a control: the verb phrase "Dùng tiền
              thưởng …" belongs to the single tick in checkout's Offers section. */}
          <span>{isVi ? 'Tiền thưởng' : 'Reward credit'}</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">-{formatMoney(quote.rewardCreditUsedVnd)}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-[#E5DFD3] pt-2 font-semibold text-[#17221E]">
        <span>{isVi ? 'Tiền thuê + phí VietNomad' : 'Rent + VietNomad fee'}</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums">{formatMoney(quote.totalStayVnd)}</span>
      </div>

      {costSummary.lines
        .filter((line) => line.kind === 'fixed' && line.amountVnd && line.amountVnd > 0)
        .map((line) => (
          <div key={line.key} className="flex items-start justify-between gap-3 text-[#53635D]">
            <span>
              {isVi ? line.labelVi : line.labelEn}
              <span className="block text-[11px] text-[#6B7A73]">
                {isVi ? line.detailVi : line.detailEn}
              </span>
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">{formatMoney(line.amountVnd ?? 0)}</span>
          </div>
        ))}

      <div className="flex items-center justify-between gap-3 border-t border-[#E5DFD3] pt-2 font-semibold text-[#17221E]">
        <span>
          {costSummary.hasUsage
            ? isVi
              ? 'Tổng xác định trước'
              : 'Predetermined total'
            : isVi
              ? 'Tổng chi phí kỳ lưu trú'
              : 'Total stay cost'}
        </span>
        <span className="shrink-0 whitespace-nowrap tabular-nums">
          {formatMoney(ctl.predeterminedTotalVnd)}
        </span>
      </div>

      {costSummary.hasUsage && (
        <p className="text-[11px] leading-relaxed text-[#53635D]">
          {isVi
            ? 'Chưa gồm các khoản theo mức sử dụng (điện, nước…). Bạn trả theo đồng hồ thực tế khi trả phòng.'
            : 'Excludes usage-based charges (electricity, water…). You pay those on the actual meter reading at check-out.'}
        </p>
      )}

      {costSummary.usageLines.length > 0 && (
        <div className="rounded-lg border border-[#E5DFD3] bg-white p-2.5 text-[11px]">
          <div className="font-semibold text-[#17221E]">
            {isVi ? 'Khoản theo mức sử dụng' : 'Usage-based charges'}
          </div>
          <ul className="mt-1 space-y-0.5 text-[#53635D]">
            {costSummary.usageLines.map((line) => (
              <li key={line.key}>
                <span className="font-medium text-[#17221E]">
                  {isVi ? line.labelVi : line.labelEn}
                </span>
                {' · '}
                {isVi ? line.detailVi : line.detailEn}
              </li>
            ))}
          </ul>
        </div>
      )}

      {costSummary.deposit && (
        <div className="rounded-lg border border-[#E5DFD3] bg-white p-2.5 text-[11px]">
          <div className="flex items-center justify-between gap-3 font-semibold text-[#17221E]">
            <span>{isVi ? 'Cọc hoàn lại' : 'Refundable deposit'}</span>
            <span>{formatMoney(costSummary.deposit.amountVnd)}</span>
          </div>
          <p className="mt-0.5 text-[#53635D]">
            {isVi
              ? 'Không nằm trong tổng trên, được hoàn lại sau khi trả phòng.'
              : 'Not part of the totals above; refunded after check-out.'}
          </p>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 rounded-lg bg-[#E7F1EC] px-3 py-2 font-semibold text-[#164E3F]">
        <span>{isVi ? 'Chuẩn bị khi nhận phòng' : 'Prepare at check-in'}</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums">
          {formatMoney(ctl.prepareAtCheckinVnd)}
        </span>
      </div>

      <p className="text-[11px] leading-relaxed text-[#53635D]">
        {/* The row above is labelled a hold deposit, so this footnote must not
            contradict it — but the substance stays: it is the platform fee and
            it is never deducted from the rent the host collects at check-in. */}
        {isVi
          ? 'Cọc là phí nền tảng, không trừ vào tiền thuê — tiền thuê trả đủ cho chủ nhà khi nhận phòng.'
          : 'The deposit is our platform fee, never deducted from your rent — rent is paid in full at check-in.'}
      </p>

      {quote.rewardCreditEarnedVnd > 0 && (
        <p className="text-[11px] font-medium text-[#A67C2E]">
          + {formatMoney(quote.rewardCreditEarnedVnd)}{' '}
          {isVi
            ? `tiền thưởng (${ctl.premiumRewardPct}%) sau khi xác nhận`
            : `earned in ${ctl.premiumRewardPct}% reward credit`}
        </p>
      )}
    </div>
  );
}
