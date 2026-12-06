'use client';

/**
 * Featured Stay self-serve (docs/REVENUE_MODEL.md, first host-paid line).
 * The host picks a period, sees the owner-set price, pays through the shared
 * payment gateway, and the placement runs until its end date. Every guest
 * surface labels it "Nổi bật · tài trợ" / "Featured · sponsored" while it runs.
 */
import { useEffect, useRef, useState } from 'react';
import { usePreferences } from '@/components/PreferencesProvider';
import {
  FEATURED_SPONSORSHIP_DAYS,
  FEATURED_SPONSORSHIP_PRICES_VND,
  type SponsorshipDays,
} from '@/lib/sponsorship-config';
import type { StaySponsorshipInfo } from '@/modules/sponsorships';

interface TxState {
  id: string;
  mode: 'live' | 'sandbox';
  checkoutUrl: string | null;
  qrImageUrl: string | null;
  amountVnd: number;
}

export function HostSponsorshipPanel({
  stayId,
  initial,
}: {
  stayId: string;
  initial: StaySponsorshipInfo | null;
}) {
  const { locale, formatMoney } = usePreferences();
  const isVi = locale === 'vi';
  const [sponsorship, setSponsorship] = useState<StaySponsorshipInfo | null>(initial);
  const [days, setDays] = useState<SponsorshipDays>(7);
  const [tx, setTx] = useState<TxState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const active = sponsorship?.status === 'active' && sponsorship.endsAt !== null;

  async function readError(res: Response, fallback: string): Promise<string> {
    const json = await res.json().catch(() => null);
    const msg = json && json.error && typeof json.error.message === 'string' ? json.error.message : '';
    return msg || fallback;
  }

  async function openCheckout(sponsorshipId: string) {
    const res = await fetch('/api/payments/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purpose: 'stay_sponsorship',
        provider: 'vietqr',
        sponsorshipId,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.transaction) {
      throw new Error(json?.error?.message || (isVi ? 'Không mở được thanh toán.' : 'Could not open payment.'));
    }
    const t = json.transaction as TxState;
    if (t.mode === 'live' && t.checkoutUrl) {
      window.location.href = t.checkoutUrl;
      return;
    }
    setTx(t);
    if (t.mode === 'live') {
      pollRef.current = setInterval(async () => {
        const st = await fetch(`/api/payments/status?transactionId=${t.id}`).then((r) =>
          r.json().catch(() => null)
        );
        if (st?.transaction?.status === 'paid') {
          if (pollRef.current) clearInterval(pollRef.current);
          window.location.reload();
        }
      }, 4000);
    }
  }

  async function buy() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/host/stays/${stayId}/sponsorship`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.sponsorship) {
        throw new Error(await readError(res, isVi ? 'Không tạo được đơn.' : 'Could not create the order.'));
      }
      const order = json.sponsorship as StaySponsorshipInfo;
      setSponsorship(order);
      await openCheckout(order.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmSandbox() {
    if (!tx) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/payments/confirm-sandbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: tx.id }),
      });
      if (!res.ok) {
        throw new Error(await readError(res, isVi ? 'Xác nhận thất bại.' : 'Confirmation failed.'));
      }
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="sponsorship-panel">
      <p className="text-sm text-[#53635D]">
        {isVi
          ? 'Chỗ ở của bạn đứng đầu nhóm Nổi bật trên trang chủ và trang tìm kiếm, kèm nhãn "Nổi bật · tài trợ". Khách vẫn thấy đầy đủ thông tin như mọi chỗ ở khác.'
          : 'Your stay ranks at the top of the Featured group on the home and search pages, labeled "Featured · sponsored". Guests still see the same full information as every other stay.'}
      </p>

      {active && sponsorship ? (
        <p className="text-sm font-semibold text-[#164E3F]" data-testid="sponsorship-active">
          {isVi
            ? `Đang chạy đến hết ${new Date(sponsorship.endsAt!).toLocaleDateString('vi-VN')}.`
            : `Running until ${new Date(sponsorship.endsAt!).toLocaleDateString('en-GB')}.`}
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {FEATURED_SPONSORSHIP_DAYS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                disabled={busy}
                className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                  days === d
                    ? 'border-[#164E3F] bg-[#164E3F] text-white'
                    : 'border-[#E5DFD3] bg-white text-[#17221E] hover:border-[#164E3F]'
                }`}
              >
                {isVi ? `${d} ngày` : `${d} days`} · {formatMoney(FEATURED_SPONSORSHIP_PRICES_VND[d])}
              </button>
            ))}
          </div>

          {sponsorship?.status === 'pending_payment' && !tx && (
            <p className="text-sm text-[#53635D]" data-testid="sponsorship-pending">
              {isVi
                ? `Đơn ${sponsorship.days} ngày đang chờ thanh toán (${formatMoney(sponsorship.priceVnd)}).`
                : `The ${sponsorship.days}-day order is waiting for payment (${formatMoney(sponsorship.priceVnd)}).`}
            </p>
          )}

          {tx ? (
            <div className="space-y-3" data-testid="sponsorship-checkout">
              {tx.qrImageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={tx.qrImageUrl}
                  alt={isVi ? 'Mã QR thanh toán' : 'Payment QR code'}
                  className="h-52 w-52 rounded-xl border border-[#E5DFD3] bg-white p-2"
                />
              ) : null}
              <p className="text-sm text-[#53635D]">
                {tx.mode === 'sandbox'
                  ? isVi
                    ? 'Cổng thanh toán đang ở chế độ thử. Nhấn nút bên dưới để mô phỏng chuyển khoản.'
                    : 'The payment gateway is in sandbox mode. Use the button below to simulate the transfer.'
                  : isVi
                    ? 'Chuyển khoản đúng mã tham chiếu. Hệ thống xác nhận tự động khi nhận thanh toán.'
                    : 'Transfer with the exact reference code. The system confirms automatically when the payment arrives.'}
              </p>
              {tx.mode === 'sandbox' && (
                <button
                  type="button"
                  onClick={confirmSandbox}
                  disabled={busy}
                  className="rounded-xl bg-[#17221E] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-black"
                >
                  {isVi ? 'Tôi đã chuyển khoản' : 'I have sent the payment'}
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={buy}
              disabled={busy}
              className="rounded-xl bg-[#164E3F] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0F3A2E]"
            >
              {sponsorship?.status === 'pending_payment'
                ? isVi
                  ? 'Thanh toán đơn đang chờ'
                  : 'Pay the waiting order'
                : isVi
                  ? 'Mua vị trí Nổi bật'
                  : 'Buy featured placement'}
            </button>
          )}
        </div>
      )}

      {error ? <p className="text-sm text-[#8A3D14]">{error}</p> : null}
    </div>
  );
}
