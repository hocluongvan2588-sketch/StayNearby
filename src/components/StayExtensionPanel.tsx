'use client';

import { useMemo, useState } from 'react';
import { CalendarPlus, Loader2 } from 'lucide-react';
import { localizeGuestError } from '@/lib/error-copy';
import { addDaysIso } from '@/lib/dates';
import { formatStayDateLabel } from '@/lib/i18n';
import { computeLivingCostSummary } from '@/lib/living-costs';
import type { StayPolicyInput } from '@/lib/stay-policy';
import { StayPolicyButton } from './StayPolicyGroups';
import { GatewayCheckoutPanel } from './GatewayCheckoutPanel';
import { usePreferences } from './PreferencesProvider';

/**
 * My Trips — "Gia hạn kỳ lưu trú" (P5B).
 *
 * Mobile-first, inside the trip card. The panel only mirrors server rules:
 * the quote comes from `GET /api/bookings/[id]/extension/quote`, the request is
 * created by `POST /api/bookings/[id]/extension`, and payment happens through the
 * existing gateway panel with `purpose='stay_extension_fee'`.
 *
 * The guest always sees: extra nights, extra rent, platform fee, total, and the
 * fact that only the platform fee is paid online (rent goes to the host).
 */

export interface StayExtensionSummary {
  id: string;
  status: 'pending_host' | 'awaiting_payment' | 'confirmed' | 'rejected' | 'cancelled' | 'expired';
  oldCheckOut: string;
  requestedCheckOut: string;
  nights: number;
  nightlyRateVnd: number;
  rentVnd: number;
  feeVnd: number;
  totalVnd: number;
  quoteConfirmedAt: string | null;
  hostResponseDueAt: string | null;
  holdExpiresAt: string | null;
  guestNote: string;
  hostNote: string;
  refundRequired: boolean;
  createdAt: string;
  settledAt: string | null;
  paymentOpen: boolean;
}

interface QuoteResponse {
  quote: { nights: number; rentVnd: number; feeVnd: number; totalVnd: number; nightlyRateVnd: number };
  available: boolean;
  unavailableDates: string[];
  oldCheckOut: string;
}

const STATUS_COPY: Record<
  StayExtensionSummary['status'],
  { en: string; vi: string; tone: string }
> = {
  pending_host: {
    en: 'Waiting for the host to reply',
    vi: 'Đang chờ chủ nhà phản hồi',
    tone: 'border-[#A67C2E]/40 bg-[#FBF6E7] text-[#7A5A16]',
  },
  awaiting_payment: {
    en: 'Host approved — confirm the price and pay the platform fee',
    vi: 'Chủ nhà đã duyệt — xác nhận giá và thanh toán phí nền tảng',
    tone: 'border-[#C25E28]/40 bg-[#FDF1E9] text-[#8A3D14]',
  },
  confirmed: {
    en: 'Extension confirmed',
    vi: 'Đã xác nhận gia hạn',
    tone: 'border-[#164E3F]/30 bg-[#EDF5F1] text-[#164E3F]',
  },
  rejected: {
    en: 'Host declined this request',
    vi: 'Chủ nhà đã từ chối yêu cầu',
    tone: 'border-[#E5DFD3] bg-[#FAF8F3] text-[#53635D]',
  },
  cancelled: {
    en: 'Request cancelled',
    vi: 'Yêu cầu đã hủy',
    tone: 'border-[#E5DFD3] bg-[#FAF8F3] text-[#53635D]',
  },
  expired: {
    en: 'Request expired — no changes to your booking',
    vi: 'Yêu cầu hết hạn — booking giữ nguyên',
    tone: 'border-[#E5DFD3] bg-[#FAF8F3] text-[#53635D]',
  },
};

const fmtDate = formatStayDateLabel;

function fmtDateTime(iso: string | null, locale: 'vi' | 'en'): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function StayExtensionPanel({
  bookingId,
  bookingCode,
  checkOut,
  extensions,
  canRequest,
  policy,
  guests = 1,
  onChanged,
}: {
  bookingId: string;
  bookingCode: string;
  checkOut: string;
  extensions: StayExtensionSummary[];
  canRequest: boolean;
  /** P8 — the policy agreed on the original booking (from its snapshot). */
  policy?: StayPolicyInput | null;
  guests?: number;
  onChanged: () => void;
}) {
  const { locale, formatMoney } = usePreferences();
  const isVi = locale === 'vi';

  const active = useMemo(
    () =>
      extensions.find((e) => e.status === 'pending_host' || e.status === 'awaiting_payment') ??
      extensions.find((e) => e.status === 'confirmed') ??
      null,
    [extensions],
  );
  const lastClosed = useMemo(
    () => extensions.find((e) => ['rejected', 'cancelled', 'expired'].includes(e.status)) ?? null,
    [extensions],
  );

  const [open, setOpen] = useState(false);
  const [newCheckOut, setNewCheckOut] = useState(() => addDaysIso(checkOut, 2));
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'quote' | 'submit' | 'confirm' | 'cancel' | null>(null);
  const [error, setError] = useState('');
  // P8 — re-confirmation is explicit and never pre-ticked.
  const [policyAck, setPolicyAck] = useState(false);

  async function loadQuote() {
    setBusy('quote');
    setError('');
    try {
      const res = await fetch(
        `/api/bookings/${bookingId}/extension/quote?checkOut=${encodeURIComponent(newCheckOut)}`,
      );
      const json = await res.json();
      if (!json.ok) {
        setError(localizeGuestError(json.error?.message, locale));
        setQuote(null);
        return;
      }
      setQuote(json as QuoteResponse);
    } finally {
      setBusy(null);
    }
  }

  async function submitRequest() {
    if (!policyAck) {
      setError(
        isVi
          ? 'Vui lòng đọc và tích xác nhận chi phí, nội quy và điều kiện cho những đêm gia hạn.'
          : 'Please tick the box confirming the costs, rules and terms for the extra nights.',
      );
      return;
    }
    setBusy('submit');
    setError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/extension`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestedCheckOut: newCheckOut,
          guestNote: note,
          acceptedPolicy: true,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(localizeGuestError(json.error?.message, locale));
        return;
      }
      setOpen(false);
      setNote('');
      setQuote(null);
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  async function confirmPrice(extensionId: string) {
    setBusy('confirm');
    setError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/extension/${extensionId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(localizeGuestError(json.error?.message, locale));
        return;
      }
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  async function cancelRequest(extensionId: string) {
    setBusy('cancel');
    setError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/extension/${extensionId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'guest_cancelled' }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(localizeGuestError(json.error?.message, locale));
        return;
      }
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  const statusCopy = active ? STATUS_COPY[active.status] : null;

  return (
    <div
      data-stay-extension={bookingId}
      data-booking-code={bookingCode}
      className="rounded-2xl border border-[#E5DFD3] bg-white p-3.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-[#17221E]">
          <CalendarPlus className="h-4 w-4 text-[#164E3F]" />
          {isVi ? 'Gia hạn kỳ lưu trú' : 'Extend this stay'}
        </div>
        <span className="text-[11px] text-[#53635D]">
          {isVi ? 'Trả phòng hiện tại' : 'Current check-out'} {fmtDate(checkOut, locale)}
        </span>
      </div>

      {active && statusCopy && (
        <div className="mt-3 space-y-2" data-extension-id={active.id} data-extension-status={active.status}>
          <p className={`rounded-xl border px-3 py-2 font-semibold ${statusCopy.tone}`}>
            {isVi ? statusCopy.vi : statusCopy.en}
          </p>
          <dl className="grid grid-cols-2 gap-2 rounded-xl bg-[#FAF8F3] p-3 sm:grid-cols-4">
            <div>
              <dt className="text-[#53635D]">{isVi ? 'Ngày trả phòng mới' : 'New check-out'}</dt>
              <dd className="font-semibold text-[#17221E]">{fmtDate(active.requestedCheckOut, locale)}</dd>
            </div>
            <div>
              <dt className="text-[#53635D]">{isVi ? 'Số đêm gia hạn' : 'Extra nights'}</dt>
              <dd className="font-semibold text-[#17221E]">{active.nights}</dd>
            </div>
            <div>
              <dt className="text-[#53635D]">{isVi ? 'Tiền thuê bổ sung' : 'Extra rent'}</dt>
              <dd className="font-semibold text-[#17221E]">{formatMoney(active.rentVnd)}</dd>
            </div>
            <div>
              <dt className="text-[#53635D]">{isVi ? 'Phí nền tảng' : 'Platform fee'}</dt>
              <dd className="font-semibold text-[#164E3F]">{formatMoney(active.feeVnd)}</dd>
            </div>
          </dl>
          <p className="text-[11px] text-[#53635D]">
            {isVi
              ? `Tổng ${formatMoney(active.totalVnd)}: phí nền tảng thanh toán online, tiền thuê bổ sung trả trực tiếp chủ nhà.`
              : `Total ${formatMoney(active.totalVnd)}: platform fee paid online, extra rent paid directly to the host.`}
          </p>
          {active.status === 'pending_host' && active.hostResponseDueAt && (
            <p className="text-[11px] text-[#53635D]">
              {isVi ? 'Chủ nhà phản hồi trước' : 'Host replies by'} {fmtDateTime(active.hostResponseDueAt, locale)}
            </p>
          )}
          {active.status === 'awaiting_payment' && active.holdExpiresAt && (
            <p className="text-[11px] text-[#8A3D14]">
              {isVi ? 'Phòng được giữ đến' : 'Room held until'} {fmtDateTime(active.holdExpiresAt, locale)}
            </p>
          )}
          {active.status === 'confirmed' && (
            <p className="text-[11px] text-[#164E3F]">
              {isVi
                ? 'Booking đã được cập nhật. Thông báo trả phòng và đánh giá đã dời theo ngày mới.'
                : 'Your booking is updated. Check-out reminders and the review request moved to the new date.'}
            </p>
          )}

          {active.status === 'awaiting_payment' && active.paymentOpen && (
            <div className="space-y-2">
              {!active.quoteConfirmedAt ? (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => confirmPrice(active.id)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-[#164E3F] px-4 py-2 font-bold text-white disabled:opacity-60"
                >
                  {busy === 'confirm' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {isVi ? 'Xác nhận mức giá cuối cùng' : 'Confirm the final price'}
                </button>
              ) : (
                <GatewayCheckoutPanel
                  purpose="stay_extension_fee"
                  extensionRequestId={active.id}
                  bookingId={bookingId}
                  amountVnd={active.feeVnd}
                  title={isVi ? `Phí nền tảng gia hạn (${active.nights} đêm)` : `Extension platform fee (${active.nights} nights)`}
                  subtitle={
                    isVi
                      ? 'Thanh toán phí nền tảng để xác nhận gia hạn. Tiền thuê bổ sung trả trực tiếp chủ nhà.'
                      : 'Pay the platform fee to confirm the extension. Extra rent goes directly to the host.'
                  }
                  onPaid={() => onChanged()}
                />
              )}
            </div>
          )}

          {(active.status === 'pending_host' || active.status === 'awaiting_payment') && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => cancelRequest(active.id)}
              className="min-h-[36px] rounded-xl border border-[#E5DFD3] px-3 py-1.5 font-semibold text-[#53635D] disabled:opacity-60"
            >
              {isVi ? 'Hủy yêu cầu gia hạn' : 'Cancel extension request'}
            </button>
          )}
        </div>
      )}

      {!active && lastClosed && (
        <p className="mt-2 rounded-xl bg-[#FAF8F3] px-3 py-2 text-[11px] text-[#53635D]">
          {isVi ? STATUS_COPY[lastClosed.status].vi : STATUS_COPY[lastClosed.status].en}
          {' · '}
          {fmtDate(lastClosed.requestedCheckOut, locale)}
        </p>
      )}

      {canRequest && !active && (
        <div className="mt-3">
          {!open ? (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#164E3F]/30 bg-[#EDF5F1] px-3.5 py-2 font-semibold text-[#164E3F]"
            >
              {isVi ? 'Chọn ngày trả phòng mới' : 'Pick a new check-out date'}
            </button>
          ) : (
            <div className="space-y-2">
              <label className="block font-semibold text-[#17221E]" htmlFor={`ext-${bookingId}`}>
                {isVi ? 'Ngày trả phòng mới' : 'New check-out'}
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id={`ext-${bookingId}`}
                  type="date"
                  value={newCheckOut}
                  min={addDaysIso(checkOut, 1)}
                  onChange={(e) => {
                    setNewCheckOut(e.target.value);
                    setQuote(null);
                  }}
                  className="min-h-[40px] rounded-xl border border-[#E5DFD3] px-3 py-2"
                />
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={loadQuote}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#164E3F] px-4 py-2 font-bold text-white disabled:opacity-60"
                >
                  {busy === 'quote' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {isVi ? 'Kiểm tra phòng & giá' : 'Check room & price'}
                </button>
              </div>

              {quote && (
                <div className="space-y-2 rounded-xl bg-[#FAF8F3] p-3">
                  {quote.available ? (
                    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div>
                        <dt className="text-[#53635D]">{isVi ? 'Số đêm' : 'Nights'}</dt>
                        <dd className="font-semibold text-[#17221E]">{quote.quote.nights}</dd>
                      </div>
                      <div>
                        <dt className="text-[#53635D]">{isVi ? 'Tiền thuê bổ sung' : 'Extra rent'}</dt>
                        <dd className="font-semibold text-[#17221E]">{formatMoney(quote.quote.rentVnd)}</dd>
                      </div>
                      <div>
                        <dt className="text-[#53635D]">{isVi ? 'Phí nền tảng' : 'Platform fee'}</dt>
                        <dd className="font-semibold text-[#164E3F]">{formatMoney(quote.quote.feeVnd)}</dd>
                      </div>
                      <div>
                        <dt className="text-[#53635D]">{isVi ? 'Tổng' : 'Total'}</dt>
                        <dd className="font-semibold text-[#17221E]">{formatMoney(quote.quote.totalVnd)}</dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="font-semibold text-[#8A3D14]">
                      {isVi
                        ? `Phòng đã có khách đặt từ ${fmtDate(quote.unavailableDates[0] ?? '', locale)}. Chọn ngày khác.`
                        : `The room is already taken from ${fmtDate(quote.unavailableDates[0] ?? '', locale)}. Pick another date.`}
                    </p>
                  )}
                  {quote.available && (
                    <>
                      <p className="text-[11px] text-[#53635D]">
                        {isVi
                          ? 'Phí nền tảng chỉ tính trên tiền thuê phát sinh; booking hiện tại chưa thay đổi.'
                          : 'The platform fee only applies to the extra rent; your current booking is unchanged for now.'}
                      </p>
                      <textarea
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        maxLength={500}
                        rows={2}
                        placeholder={isVi ? 'Ghi chú cho chủ nhà (không bắt buộc)' : 'Note for the host (optional)'}
                        className="w-full rounded-xl border border-[#E5DFD3] px-3 py-2"
                      />
                      <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3 text-[11px] text-[#53635D]">
                        <div className="font-semibold text-[#17221E]">
                          {isVi ? 'Chi phí áp dụng cho kỳ lưu trú mới' : 'Costs for the extended stay'}
                        </div>
                        <p className="mt-1">
                          {isVi
                            ? 'Các khoản bắt buộc và nội quy của đơn gốc vẫn áp dụng, tính lại theo tổng số đêm mới. Kỳ lưu trú đã xác nhận không bị sửa hồi tố.'
                            : 'The original booking’s mandatory fees and house rules still apply, recalculated on the new total nights. Nothing already confirmed is changed retroactively.'}
                        </p>
                        {policy ? (
                          <>
                            <ul className="mt-2 space-y-1">
                              {computeLivingCostSummary(
                                policy.livingCosts ?? { version: 1, items: {}, other: [], deposit: { required: null, amountVnd: null, payWhen: null, method: null, deductionNoteEn: '', deductionNoteVi: '', refundWithinDays: null } },
                                {
                                  nights: quote?.quote.nights ? quote.quote.nights : 1,
                                  guests,
                                  // The extension reuses the original party, so a
                                  // declared pet fee keeps counting the same pets.
                                  ...(policy.party ? { pets: policy.party.petsCount } : {}),
                                },
                                locale,
                              )
                                .lines.filter((line) => line.kind !== 'not_applicable')
                                .map((line) => (
                                  <li key={line.key}>
                                    <span className="font-medium text-[#17221E]">
                                      {isVi ? line.labelVi : line.labelEn}
                                    </span>
                                    {' · '}
                                    {isVi ? line.detailVi : line.detailEn}
                                  </li>
                                ))}
                            </ul>
                            <div className="mt-1.5">
                              <StayPolicyButton
                                policy={policy}
                                locale={locale}
                                label={isVi ? 'Xem nội quy & điều kiện đầy đủ' : 'Read the full rules & terms'}
                              />
                            </div>
                          </>
                        ) : null}
                        <label className="mt-2 flex items-start gap-2 font-medium text-[#17221E]">
                          <input
                            type="checkbox"
                            checked={policyAck}
                            onChange={(event) => setPolicyAck(event.target.checked)}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-[#164E3F]"
                            data-testid="extension-policy-ack"
                          />
                          <span>
                            {isVi
                              ? 'Tôi đã đọc và đồng ý với nội quy, điều kiện thuê và các khoản chi phí cho những đêm gia hạn.'
                              : 'I have read and agree to the house rules, rental terms and costs for the extra nights.'}
                          </span>
                        </label>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy !== null || !policyAck}
                          onClick={submitRequest}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#C25E28] px-4 py-2 font-bold text-white disabled:opacity-60"
                        >
                          {busy === 'submit' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          {isVi ? 'Gửi yêu cầu gia hạn' : 'Send extension request'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            setQuote(null);
                          }}
                          className="min-h-[40px] rounded-xl border border-[#E5DFD3] px-3 py-2 font-semibold text-[#53635D]"
                        >
                          {isVi ? 'Đóng' : 'Close'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-2 text-[11px] font-semibold text-[#A3401F]">{error}</p>}
    </div>
  );
}
