'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  MessageSquare,
  Save,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  formatBookingStatusLabel,
  formatCancellationPolicyLabel,
  formatVndExact,
} from '@/lib/i18n';
import { usePreferences } from '@/components/PreferencesProvider';
import { ReservationExtrasPanel } from '@/components/host/ReservationExtrasPanel';
import { formatPartyLabel, partyFromCounts } from '@/lib/party';

export interface HostReservationItem {
  id: string;
  bookingCode: string;
  stayId: string;
  staySlug?: string;
  stayTitleEn: string;
  stayTitleVi: string;
  stayImage?: string;
  roomNameEn: string;
  roomNameVi: string;
  guestId?: string;
  guestName: string;
  guestEmail: string;
  guestPhone?: string;
  nationality: string;
  status: string;
  stayStatus?: string;
  guestCheckinConfirmedAt?: string | null;
  hostCheckinConfirmedAt?: string | null;
  checkoutConfirmedAt?: string | null;
  expectedArrivalTime?: string | null;
  checkIn: string;
  checkOut: string;
  nights: number;
  guestsCount: number;
  /** Who is coming; absent on bookings made before the composition existed. */
  adultsCount?: number;
  childrenCount?: number;
  infantsCount?: number;
  petsCount?: number;
  wholesaleTotalVnd: number;
  feeOnlineVnd: number;
  payAtCheckinVnd: number;
  guestTotalVnd: number;
  /** P8 — amounts the guest still owes the host, from the policy snapshot. */
  livingCostsSettled?: {
    source: 'snapshot' | 'legacy' | 'unavailable';
    fixedExtrasVnd: number;
    dueAtCheckinExtrasVnd: number;
    depositVnd: number;
    hasUsage: boolean;
    notice: string;
  };
  refundAmountVnd?: number;
  cancellationPolicy?: string;
  guestNote: string;
  hostInternalNote?: string;
  paymentProvider?: string;
  paidAt?: string | null;
  createdAt: string;
  conversationId?: string | null;
  events?: Array<{
    id: string;
    actorRole: string;
    eventType: string;
    summary: string;
    createdAt: string;
  }>;
}

export function ReservationSideDrawer({
  reservation,
  onClose,
  onUpdated,
}: {
  reservation: HostReservationItem | null;
  onClose: () => void;
  onUpdated: (msg: string) => void;
}) {
  const router = useRouter();
  const { locale, hostCommissionPct } = usePreferences();
  const isVi = locale === 'vi';

  const [note, setNote] = useState(reservation?.hostInternalNote ?? '');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  // In-drawer no-show form (no browser prompt): a reason is mandatory and the
  // consequences are spelled out before confirming.
  const [noShowOpen, setNoShowOpen] = useState(false);
  const [noShowNote, setNoShowNote] = useState('');
  const [noShowError, setNoShowError] = useState('');

  if (!reservation) return null;

  const isPendingHost = reservation.status === 'PENDING_HOST_APPROVAL';
  const stayStatus = reservation.stayStatus ?? 'upcoming';
  const isLocked =
    reservation.status === 'RESERVED_LOCKED' || reservation.status === 'confirmed';
  // Journey-stage actions: check-in and check-out are separate confirmations.
  const canHostCheckin = isLocked && stayStatus === 'upcoming';
  const canCheckout =
    isLocked && (stayStatus === 'checked_in' || stayStatus === 'in_house');
  const canNoShow = isLocked && stayStatus === 'upcoming';
  // Journey stage label. Check-in / check-out labels never merge: a delivered
  // property is "in house", a returned property is "checked out".
  const journeyLabel =
    stayStatus === 'upcoming'
      ? isVi
        ? 'Chưa nhận phòng'
        : 'Not checked in'
      : stayStatus === 'checked_in'
        ? isVi
          ? 'Đã bàn giao (chờ khách xác nhận)'
          : 'Handed over (awaiting guest)'
        : stayStatus === 'in_house'
          ? isVi
            ? 'Đang lưu trú'
            : 'In house'
          : stayStatus === 'checked_out'
            ? isVi
              ? 'Đã trả phòng'
              : 'Checked out'
            : isVi
              ? 'Không nhận phòng'
              : 'No show';
  const journeyTone =
    stayStatus === 'checked_out'
      ? 'border-[#E5DFD3] bg-[#FAF8F3] text-[#53635D]'
      : stayStatus === 'in_house' || stayStatus === 'checked_in'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : stayStatus === 'no_show'
          ? 'border-[#C25E28]/30 bg-[#FAEDE5] text-[#C25E28]'
          : 'border-[#E5DFD3] bg-white text-[#17221E]';

  async function postJourneyAction(path: string, body?: unknown, successMsg?: string) {
    if (!reservation) return;
    setBusy(true);
    setErrMsg('');
    try {
      const res = await fetch(`/api/bookings/${reservation.id}/${path}`, {
        method: 'POST',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      if (!json.ok) {
        setErrMsg(json.error?.message ?? 'Action failed.');
        return;
      }
      onUpdated(successMsg ?? 'Updated.');
      onClose();
    } finally {
      setBusy(false);
    }
  }

  function handleHostCheckin() {
    if (!reservation) return;
    void postJourneyAction(
      'checkin',
      { side: 'host' },
      isVi
        ? `Đã xác nhận bàn giao & thu tiền đơn ${reservation.bookingCode}.`
        : `Confirmed handover & rent received for ${reservation.bookingCode}.`,
    );
  }

  function handleCheckout() {
    if (!reservation) return;
    const msg = isVi
      ? `Xác nhận đã nhận lại phòng và hoàn thành kỳ lưu trú ${reservation.bookingCode}?`
      : `Confirm the property is back and complete the stay for ${reservation.bookingCode}?`;
    if (typeof window !== 'undefined' && !window.confirm(msg)) return;
    void postJourneyAction(
      'checkout',
      undefined,
      isVi
        ? `Đã xác nhận trả phòng đơn ${reservation.bookingCode}.`
        : `Checkout confirmed for ${reservation.bookingCode}.`,
    );
  }

  function openNoShowForm() {
    setNoShowOpen(true);
    setNoShowError('');
  }

  async function submitNoShow() {
    if (!reservation) return;
    const reason = noShowNote.trim();
    if (reason.length < 4) {
      setNoShowError(
        isVi
          ? 'Vui lòng ghi lý do cụ thể (ít nhất 4 ký tự) để đội ngũ đối soát khi cần.'
          : 'Please add a concrete reason (at least 4 characters) so the team can verify it later.',
      );
      return;
    }
    setNoShowError('');
    await postJourneyAction(
      'no-show',
      { note: reason },
      isVi
        ? `Đã ghi nhận không nhận phòng ${reservation.bookingCode}.`
        : `No-show recorded for ${reservation.bookingCode}.`,
    );
  }

  async function handleDecision(decision: 'approve' | 'decline') {
    if (!reservation) return;
    if (decision === 'decline') {
      const msg = isVi
        ? `Từ chối yêu cầu đặt phòng ${reservation.bookingCode}? Ngày sẽ được mở lại và khách được hoàn phí dịch vụ.`
        : `Decline booking request ${reservation.bookingCode}? The dates will reopen and the service fee will be refunded to the guest automatically.`;
      if (typeof window !== 'undefined' && !window.confirm(msg)) return;
    }
    setBusy(true);
    setErrMsg('');
    try {
      const res = await fetch(`/api/host/reservations/${reservation.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note }),
      });
      const json = await res.json();
      if (!json.ok) {
        setErrMsg(json.error?.message ?? 'Could not process request.');
        return;
      }
      onUpdated(
        decision === 'approve'
          ? isVi
            ? `Đã duyệt yêu cầu đặt phòng ${reservation.bookingCode}.`
            : `Approved booking request ${reservation.bookingCode}.`
          : isVi
            ? `Đã từ chối yêu cầu ${reservation.bookingCode} và hoàn phí dịch vụ cho khách.`
            : `Declined ${reservation.bookingCode} and refunded the service fee.`
      );
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveNote() {
    if (!reservation) return;
    setBusy(true);
    setErrMsg('');
    try {
      const res = await fetch(`/api/host/reservations/${reservation.id}/note`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      const json = await res.json();
      if (!json.ok) {
        setErrMsg(json.error?.message ?? 'Could not save note.');
        return;
      }
      onUpdated(isVi ? 'Đã lưu ghi chú nội bộ.' : 'Saved host note.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenMessage() {
    if (!reservation) return;
    setBusy(true);
    try {
      const res = await fetch('/api/host/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: reservation.id }),
      });
      const json = await res.json();
      if (json.ok && json.conversationId) {
        router.push(`/host/messages?c=${json.conversationId}`);
      } else {
        router.push('/host/messages');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-[#E5DFD3] bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5DFD3] px-6 py-4">
          <div>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-mono font-semibold text-[#164E3F]">
                {reservation.bookingCode}
              </span>
              <span className="rounded-md border border-[#E5DFD3] bg-[#FAF8F3] px-2 py-0.5 font-medium text-[#17221E]">
                {stayStatus === 'upcoming'
                  ? formatBookingStatusLabel(reservation.status, locale)
                  : journeyLabel}
              </span>
            </div>
            <h2 className="mt-1 text-lg font-semibold text-[#17221E]">
              {reservation.guestName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E5DFD3] p-1.5 text-[#53635D] hover:bg-[#FAF8F3] hover:text-[#17221E]"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5 text-sm">
          {errMsg && (
            <div className="rounded-lg border border-[#C25E28]/40 bg-[#FAEDE5] px-3.5 py-2.5 text-xs font-medium text-[#C25E28]">
              {errMsg}
            </div>
          )}

          {/* Primary Actions */}
          <div className="flex flex-wrap gap-2">
            {isPendingHost && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleDecision('approve')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#164E3F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0F392E] disabled:opacity-60"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {isVi ? 'Chấp nhận đặt phòng' : 'Approve request'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleDecision('decline')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#C25E28]/50 px-3.5 py-2 text-xs font-semibold text-[#C25E28] hover:bg-[#FAEDE5] disabled:opacity-60"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  {isVi ? 'Từ chối' : 'Decline'}
                </button>
              </>
            )}

            {(isLocked || stayStatus !== 'upcoming') && (
              <span
                className={`inline-flex items-center rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${journeyTone}`}
              >
                {journeyLabel}
              </span>
            )}
            {canHostCheckin && (
              <button
                type="button"
                disabled={busy}
                onClick={handleHostCheckin}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#164E3F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0F392E] disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                {isVi ? 'Xác nhận bàn giao & thu tiền' : 'Confirm handover & rent'}
              </button>
            )}
            {canCheckout && (
              <button
                type="button"
                disabled={busy}
                onClick={handleCheckout}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#164E3F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0F392E] disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                {isVi ? 'Xác nhận trả phòng' : 'Confirm check-out'}
              </button>
            )}
            {canNoShow && (
              <button
                type="button"
                disabled={busy}
                onClick={openNoShowForm}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#C25E28]/40 px-3.5 py-2 text-xs font-semibold text-[#C25E28] hover:bg-[#FAEDE5] disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                {isVi ? 'Báo không nhận phòng' : 'Report no-show'}
              </button>
            )}

            {noShowOpen && canNoShow && (
              <div className="w-full space-y-2.5 rounded-xl border border-[#C25E28]/40 bg-[#FAEDE5]/70 p-3.5 text-xs">
                <div className="font-semibold text-[#C25E28]">
                  {isVi ? 'Ghi nhận khách không nhận phòng' : 'Record a guest no-show'}
                </div>
                <ul className="list-disc space-y-1 pl-4 text-[11px] text-[#7A3D1B]">
                  <li>
                    {isVi
                      ? 'Kỳ lưu trú sẽ đóng ở trạng thái "Không nhận phòng", không tính là đã lưu trú.'
                      : 'The stay closes as "no show" and is not counted as a completed stay.'}
                  </li>
                  <li>
                    {isVi
                      ? 'Khách nhận email thông báo ngay; đội ngũ vận hành nhận được bản ghi để đối soát tranh chấp.'
                      : 'The guest is emailed immediately and operations get an audit record for dispute handling.'}
                  </li>
                  <li>
                    {isVi
                      ? 'Chỉ báo khi thực tế khách không đến. Không dùng thay cho việc xác nhận nhận phòng muộn.'
                      : 'Only report when the guest really did not arrive. Do not use this instead of a late check-in.'}
                  </li>
                </ul>
                <label className="block">
                  <span className="mb-1 block font-semibold text-[#17221E]">
                    {isVi ? 'Lý do (bắt buộc)' : 'Reason (required)'}
                  </span>
                  <textarea
                    value={noShowNote}
                    onChange={(e) => setNoShowNote(e.target.value)}
                    rows={3}
                    maxLength={500}
                    placeholder={
                      isVi
                        ? 'VD: khách không đến, không phản hồi tin nhắn, chìa khóa vẫn nguyên'
                        : 'e.g. guest never arrived, no reply to messages, keys untouched'
                    }
                    className="w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-2 text-xs"
                  />
                </label>
                {noShowError && <div className="font-medium text-[#C25E28]">{noShowError}</div>}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void submitNoShow()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#C25E28] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#ad5020] disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                    {isVi ? 'Xác nhận không nhận phòng' : 'Confirm no-show'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setNoShowOpen(false);
                      setNoShowError('');
                    }}
                    className="rounded-lg border border-[#E5DFD3] bg-white px-3.5 py-2 text-xs font-semibold text-[#53635D]"
                  >
                    {isVi ? 'Quay lại' : 'Cancel'}
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleOpenMessage}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white px-3.5 py-2 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
            >
              <MessageSquare className="h-3.5 w-3.5 text-[#53635D]" />
              {isVi ? 'Nhắn tin khách' : 'Message guest'}
            </button>
          </div>

          {/* Stay & Dates */}
          <div className="space-y-3 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-4">
            <div className="flex items-start gap-2.5">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#164E3F]" strokeWidth={1.75} />
              <div>
                <div className="font-semibold text-[#17221E]">
                  {isVi ? reservation.stayTitleVi : reservation.stayTitleEn}
                </div>
                <div className="text-xs text-[#53635D]">
                  {isVi ? reservation.roomNameVi : reservation.roomNameEn} ·{' '}
                  {formatPartyLabel(partyFromCounts(reservation), isVi ? 'vi' : 'en')}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2.5 border-t border-[#E5DFD3] pt-3">
              <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-[#164E3F]" strokeWidth={1.75} />
              <div className="grid w-full grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-[#53635D]">{isVi ? 'Nhận phòng' : 'Check-in'}</div>
                  <div className="font-semibold text-[#17221E]">{reservation.checkIn}</div>
                </div>
                <div>
                  <div className="text-[#53635D]">{isVi ? 'Trả phòng' : 'Check-out'}</div>
                  <div className="font-semibold text-[#17221E]">
                    {reservation.checkOut} ({reservation.nights} {isVi ? 'đêm' : 'nights'})
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Guest Info & Special Request */}
          <div className="space-y-2 rounded-xl border border-[#E5DFD3] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#53635D]">
              <User className="h-3.5 w-3.5" />
              {isVi ? 'Thông tin khách hàng' : 'Guest details'}
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs pt-1">
              <div>
                <span className="text-[#53635D]">{isVi ? 'Email:' : 'Email:'}</span>{' '}
                <span className="font-medium text-[#17221E]">{reservation.guestEmail}</span>
              </div>
              <div>
                <span className="text-[#53635D]">{isVi ? 'Quốc tịch:' : 'Nationality:'}</span>{' '}
                <span className="font-medium text-[#17221E]">{reservation.nationality}</span>
              </div>
              {reservation.guestPhone && (
                <div>
                  <span className="text-[#53635D]">{isVi ? 'Điện thoại:' : 'Phone:'}</span>{' '}
                  <span className="font-medium text-[#17221E]">{reservation.guestPhone}</span>
                </div>
              )}
              {reservation.cancellationPolicy && (
                <div>
                  <span className="text-[#53635D]">{isVi ? 'Chính sách hủy:' : 'Policy:'}</span>{' '}
                  <span className="font-medium text-[#17221E]">
                    {formatCancellationPolicyLabel(reservation.cancellationPolicy, locale)}
                  </span>
                </div>
              )}
            </div>
            {reservation.guestNote && (
              <div className="mt-2 rounded-lg bg-[#FAF8F3] p-3 text-xs">
                <div className="font-semibold text-[#17221E]">
                  {isVi ? 'Yêu cầu đặc biệt từ khách:' : 'Guest note:'}
                </div>
                <p className="mt-1 text-[#53635D]">{reservation.guestNote}</p>
              </div>
            )}
          </div>

          {/* Payment Breakdown */}
          <div className="space-y-2 rounded-xl border border-[#E5DFD3] p-4 text-xs">
            <div className="font-semibold uppercase tracking-wider text-[#53635D]">
              {isVi
                ? `Chi tiết thanh toán (${hostCommissionPct}% hoa hồng chủ nhà)`
                : `Payment breakdown (${hostCommissionPct}% host commission)`}
            </div>
            <div className="flex justify-between py-1">
              <span className="text-[#53635D]">
                {isVi ? 'Tổng khách thanh toán cho kỳ ở' : 'Total guest booking value'}
              </span>
              <span className="font-medium text-[#17221E]">
                {formatVndExact(reservation.guestTotalVnd)}
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-[#53635D]">
                {isVi
                  ? 'Phí dịch vụ (khách thanh toán online)'
                  : 'Online service fee'}
              </span>
              <span className="font-medium text-[#53635D]">
                {formatVndExact(reservation.feeOnlineVnd)}
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-[#53635D]">
                {isVi ? 'Hoa hồng chủ nhà' : 'Host commission'}
              </span>
              <span className="font-semibold text-[#164E3F]">0 ₫ ({hostCommissionPct}%)</span>
            </div>
            <div className="flex justify-between border-t border-[#E5DFD3] pt-2 text-sm font-semibold text-[#164E3F]">
              <span>
                {isVi ? 'Chủ nhà thu trực tiếp khi nhận phòng' : 'Host payout (collected at check-in)'}
              </span>
              <span>{formatVndExact(reservation.payAtCheckinVnd)}</span>
            </div>

            {/* P8 — fees agreed at booking, on top of the rent. */}
            {reservation.livingCostsSettled &&
            reservation.livingCostsSettled.source === 'snapshot' ? (
              <div className="space-y-1 border-t border-[#E5DFD3] pt-2 text-[#53635D]">
                {reservation.livingCostsSettled.fixedExtrasVnd > 0 && (
                  <div className="flex justify-between">
                    <span>{isVi ? 'Phí bắt buộc theo thoả thuận' : 'Agreed mandatory fees'}</span>
                    <span className="font-medium text-[#17221E]">
                      {formatVndExact(reservation.livingCostsSettled.fixedExtrasVnd)}
                    </span>
                  </div>
                )}
                {reservation.livingCostsSettled.dueAtCheckinExtrasVnd > 0 && (
                  <div className="flex justify-between">
                    <span>{isVi ? 'Trong đó thu khi nhận phòng' : 'Of which at check-in'}</span>
                    <span className="font-medium text-[#17221E]">
                      {formatVndExact(reservation.livingCostsSettled.dueAtCheckinExtrasVnd)}
                    </span>
                  </div>
                )}
                {reservation.livingCostsSettled.depositVnd > 0 && (
                  <div className="flex justify-between">
                    <span>{isVi ? 'Cọc hoàn lại (không tính vào tổng)' : 'Refundable deposit (excluded)'}</span>
                    <span className="font-medium text-[#17221E]">
                      {formatVndExact(reservation.livingCostsSettled.depositVnd)}
                    </span>
                  </div>
                )}
                {reservation.livingCostsSettled.hasUsage && (
                  <p className="text-[11px]">
                    {isVi
                      ? 'Còn khoản theo mức sử dụng, chốt theo đồng hồ khi trả phòng.'
                      : 'Usage-based charges are settled on the meter reading at check-out.'}
                  </p>
                )}
              </div>
            ) : reservation.livingCostsSettled ? (
              <p className="border-t border-[#E5DFD3] pt-2 text-[11px] text-[#6B7A73]">
                {reservation.livingCostsSettled.notice}
              </p>
            ) : null}
          </div>

          {/* Stay Extras: service requests for this booking (spec §8) */}
          <ReservationExtrasPanel
            bookingId={reservation.id}
            isVi={isVi}
            onUpdated={onUpdated}
          />

          {/* Internal Note */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#17221E]">
              {isVi ? 'Ghi chú nội bộ của chủ nhà' : 'Internal host note'}
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                isVi
                  ? 'Ghi chú mã khóa phòng, giờ dọn phòng, yêu cầu VAT...'
                  : 'Door PIN reminder, arrival coordination, housekeeping note...'
              }
              className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-xs outline-none focus:border-[#164E3F]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveNote}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs font-semibold text-[#17221E] hover:bg-[#FAF8F3]"
            >
              <Save className="h-3.5 w-3.5 text-[#53635D]" />
              {isVi ? 'Lưu ghi chú' : 'Save note'}
            </button>
          </div>

          {/* Audit Timeline */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#53635D]">
              <Clock className="h-3.5 w-3.5" />
              {isVi ? 'Lịch sử xử lý booking' : 'Booking history'}
            </div>
            {!reservation.events || reservation.events.length === 0 ? (
              <p className="text-xs text-[#53635D]">
                {isVi
                  ? `Đơn tạo lúc ${reservation.createdAt.slice(0, 16).replace('T', ' ')}.`
                  : `Created at ${reservation.createdAt.slice(0, 16).replace('T', ' ')}.`}
              </p>
            ) : (
              <div className="space-y-2 border-l-2 border-[#E5DFD3] pl-3.5 text-xs">
                {reservation.events.map((ev) => (
                  <div key={ev.id}>
                    <div className="font-medium text-[#17221E]">{ev.summary}</div>
                    <div className="text-[11px] text-[#53635D]">
                      {ev.actorRole} · {ev.createdAt.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
