'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { localizeGuestError } from '@/lib/error-copy';
import { usePreferences } from '@/components/PreferencesProvider';
import type { HostOpsExtensionRequest } from '@/modules/host-ops';

/**
 * Host Operations — extension decisions (P5B §6).
 *
 * The host sees the exact quote the guest saw (extra nights, extra rent, platform
 * fee) and either approves — which puts a 24h hold on the room and moves the
 * request to the guest's "confirm + pay" step — or declines with an optional note.
 * Approving never charges anyone: the guest pays the platform fee themselves.
 */
export function HostExtensionDecisions({
  items,
  onDecided,
}: {
  items: HostOpsExtensionRequest[];
  onDecided: () => void;
}) {
  const { locale, formatMoney } = usePreferences();
  const isVi = locale === 'vi';
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});

  async function decide(id: string, decision: 'approve' | 'reject') {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/host/extensions/${id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, hostNote: notes[id] ?? '' }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(localizeGuestError(json.error?.message, locale));
        return;
      }
      if (json.unavailableDates?.length) {
        setError(
          isVi
            ? `Không thể duyệt: phòng đã có khách đặt từ ${json.unavailableDates[0]}.`
            : `Cannot approve: the room is already booked from ${json.unavailableDates[0]}.`,
        );
      } else {
        setNotice(
          decision === 'approve'
            ? isVi
              ? 'Đã duyệt. Phòng được giữ 24 giờ để khách xác nhận và thanh toán phí nền tảng.'
              : 'Approved. The room is held for 24 hours while the guest confirms and pays the platform fee.'
            : isVi
              ? 'Đã từ chối. Booking giữ nguyên ngày trả phòng cũ.'
              : 'Declined. The booking keeps its original check-out.',
        );
      }
      onDecided();
    } finally {
      setBusyId(null);
    }
  }

  if (items.length === 0) return null;

  return (
    <section aria-labelledby="host-extensions" data-host-extensions>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="host-extensions" className="text-lg font-semibold text-[#17221E]">
          {isVi ? 'Yêu cầu gia hạn' : 'Extension requests'}
        </h2>
        <span className="text-xs text-[#53635D]">{items.length}</span>
      </div>

      {notice && (
        <p className="mt-3 rounded-lg border border-[#D5E3DC] bg-[#F4F8F5] px-3 py-2 text-xs font-medium text-[#164E3F]">
          {notice}
        </p>
      )}
      {error && (
        <p className="mt-3 rounded-lg border border-[#E5C9BF] bg-[#FAEDE5] px-3 py-2 text-xs font-medium text-[#8A3B2A]">
          {error}
        </p>
      )}

      <ul className="mt-3 space-y-3">
        {items.map((item) => {
          const waitingForGuest = item.status === 'awaiting_payment';
          return (
            <li
              key={item.id}
              data-extension-request={item.id}
              className="rounded-xl border border-[#E5DFD3] bg-white p-3.5 text-sm"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold text-[#17221E]">
                  {isVi ? item.stayTitleVi : item.stayTitleEn} · {item.guestName}
                </p>
                <span className="text-[11px] text-[#53635D]">{item.bookingCode}</span>
              </div>
              <p className="mt-1 text-xs text-[#53635D]">
                {isVi ? 'Trả phòng' : 'Check-out'} {item.oldCheckOut} →{' '}
                <strong className="text-[#17221E]">{item.requestedCheckOut}</strong> ·{' '}
                {item.nights} {isVi ? 'đêm' : item.nights === 1 ? 'night' : 'nights'}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-[#FAF8F3] p-2.5 text-xs sm:grid-cols-3">
                <div>
                  <span className="text-[#53635D]">{isVi ? 'Tiền thuê bổ sung' : 'Extra rent'}</span>
                  <div className="font-semibold text-[#17221E]">{formatMoney(item.rentVnd)}</div>
                </div>
                <div>
                  <span className="text-[#53635D]">{isVi ? 'Phí nền tảng' : 'Platform fee'}</span>
                  <div className="font-semibold text-[#164E3F]">{formatMoney(item.feeVnd)}</div>
                </div>
                <div>
                  <span className="text-[#53635D]">{isVi ? 'Tổng' : 'Total'}</span>
                  <div className="font-semibold text-[#17221E]">{formatMoney(item.totalVnd)}</div>
                </div>
              </div>
              {item.guestNote && (
                <p className="mt-2 text-xs text-[#53635D]">
                  {isVi ? 'Ghi chú của khách: ' : 'Guest note: '}
                  {item.guestNote}
                </p>
              )}

              {waitingForGuest ? (
                <p className="mt-2 text-xs text-[#8A3D14]">
                  {isVi ? 'Đã duyệt — chờ khách xác nhận và thanh toán phí nền tảng.' : 'Approved — waiting for the guest to confirm and pay the platform fee.'}
                  {item.holdExpiresAt
                    ? ` ${isVi ? 'Giữ phòng đến' : 'Hold until'} ${new Date(item.holdExpiresAt).toLocaleString(
                        isVi ? 'vi-VN' : 'en-GB',
                      )}.`
                    : ''}
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  <textarea
                    value={notes[item.id] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    maxLength={500}
                    rows={2}
                    placeholder={
                      isVi ? 'Ghi chú cho khách (không bắt buộc)' : 'Note for the guest (optional)'
                    }
                    className="w-full rounded-lg border border-[#E5DFD3] px-3 py-2 text-xs"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => decide(item.id, 'approve')}
                      className="inline-flex min-h-[36px] items-center gap-2 rounded-lg bg-[#164E3F] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                    >
                      {busyId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      {isVi ? 'Duyệt & giữ phòng 24h' : 'Approve & hold room 24h'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => decide(item.id, 'reject')}
                      className="min-h-[36px] rounded-lg border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#53635D] disabled:opacity-60"
                    >
                      {isVi ? 'Từ chối' : 'Decline'}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#8A9691]">
                    {isVi
                      ? 'Duyệt không thu tiền. Khách tự xác nhận giá và trả phí nền tảng; tiền thuê bổ sung bạn thu trực tiếp.'
                      : 'Approving charges nobody. The guest confirms the price and pays the platform fee; you collect the extra rent directly.'}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
