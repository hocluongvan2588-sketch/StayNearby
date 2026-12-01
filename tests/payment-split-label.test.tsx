// @vitest-environment jsdom
/**
 * The online amount in the payment split is the deposit that holds the stay.
 * Two guest questions are pinned here:
 *
 * 1. "What do I get for this money?" — the label is its own disclosure and the
 *    answer leads with the guarantees the code actually implements: nights
 *    locked (room_night_locks), 48h cooling-off refund and credit-back on a
 *    later cancellation (calculateCancellationOutcome), full refund when the
 *    host declines (cancelBookingByHost). A strict-policy stay must NOT promise
 *    the 48h refund — it says the deposit is non-refundable instead.
 *
 * 2. "Why is the deposit 0 ₫?" — at checkout the reward-credit tick is on by
 *    default, so a member can land on feeOnlineVnd = 0. A bare "0 ₫" reads as a
 *    bug, so the row states what covered it — in one short line, Airbnb style:
 *    the amount is already on the tick and in the breakdown, so the note does
 *    not repeat it. Mirrors the live case: Đà Lạt 7 nights, 4.400.000 ₫ rent,
 *    528.000 ₫ fee − 220.000 ₫ VAT-free = 308.000 ₫ paid by credit.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PaymentSplitBlock } from '@/components/booking/BookingPriceParts';
import type { BookingSelectionController } from '@/components/booking/useBookingSelection';

type Overrides = {
  isVi?: boolean;
  feeOnlineVnd?: number;
  rewardCreditUsedVnd?: number;
  promoFeeDiscountVnd?: number;
  promotionCode?: string | null;
  cancellationPolicy?: 'flexible' | 'moderate' | 'strict';
  totalNights?: number;
};

function fakeCtl(o: Overrides = {}) {
  const isVi = o.isVi ?? true;
  return {
    isVi,
    formatMoney: (vnd: number) => `${vnd.toLocaleString(isVi ? 'vi-VN' : 'en-US')} ₫`,
    totalNights: o.totalNights ?? 7,
    quote: {
      feeOnlineVnd: o.feeOnlineVnd ?? 308_000,
      rewardCreditUsedVnd: o.rewardCreditUsedVnd ?? 0,
      promoFeeDiscountVnd: o.promoFeeDiscountVnd ?? 0,
      promotionCode: o.promotionCode ?? null,
      serviceFeeVnd: 308_000,
    },
    dueAtCheckinTotalVnd: 4_400_000,
    costSummary: { fixedTotalVnd: 0, hasUsage: false, deposit: null },
    checkoutPolicy: { cancellationPolicy: o.cancellationPolicy ?? 'moderate' },
  } as unknown as BookingSelectionController;
}

const label = () => screen.getByRole('button', { name: /Đặt cọc giữ chỗ|Hold deposit today/ });

afterEach(cleanup);

describe('payment split: the hold deposit row', () => {
  it('names the online amount a hold deposit, with the money beside it', () => {
    render(<PaymentSplitBlock ctl={fakeCtl()} />);
    expect(label()).toBeTruthy();
    expect(screen.getByText('308.000 ₫')).toBeTruthy();
    expect(screen.getByText('Trả chủ nhà khi nhận phòng')).toBeTruthy();
    expect(screen.getByText('4.400.000 ₫')).toBeTruthy();
  });

  it('dropped the old "pay online today" wording', () => {
    render(<PaymentSplitBlock ctl={fakeCtl()} />);
    expect(screen.queryByText('Thanh toán online hôm nay')).toBeNull();
    expect(screen.queryByText('Due online today')).toBeNull();
  });
});

describe('payment split: what the deposit gets the guest', () => {
  it('answers in place with the real guarantees, and closes again', () => {
    render(<PaymentSplitBlock ctl={fakeCtl()} />);
    expect(screen.queryByText('Cọc này bảo vệ bạn:')).toBeNull();
    expect(label().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(label());
    expect(label().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Cọc này bảo vệ bạn:')).toBeTruthy();
    // nights are locked the moment the fee is paid
    expect(screen.getByText(/không ai đặt được chỗ này/)).toBeTruthy();
    // cooling_off: full refund inside 48h (pricing.ts:261-267)
    expect(screen.getByText('Đổi ý trong 48 giờ đầu: hoàn 100%.')).toBeTruthy();
    // host decline: full refund (bookings.ts:1393-1473)
    expect(screen.getByText('Chủ nhà từ chối: hoàn 100%.')).toBeTruthy();
    // adequate_notice on a moderate 7-night stay = 7 days of notice → credit back
    expect(
      screen.getByText(/Báo trước 7 ngày: hoàn 100% bằng tiền thưởng/)
    ).toBeTruthy();
    // price locked, rest paid to the host at check-in
    expect(screen.getByText(/Giá chốt lúc đặt/)).toBeTruthy();

    fireEvent.click(label());
    expect(screen.queryByText('Cọc này bảo vệ bạn:')).toBeNull();
  });

  it('a flexible stay asks for 48 hours of notice, not a day per night', () => {
    render(<PaymentSplitBlock ctl={fakeCtl({ cancellationPolicy: 'flexible', totalNights: 30 })} />);
    fireEvent.click(label());
    expect(
      screen.getByText(/Báo trước 48 giờ: hoàn 100% bằng tiền thưởng/)
    ).toBeTruthy();
  });

  it('never promises a refund a strict stay does not give', () => {
    render(<PaymentSplitBlock ctl={fakeCtl({ cancellationPolicy: 'strict' })} />);
    fireEvent.click(label());
    expect(screen.getByText(/cọc không hoàn lại/)).toBeTruthy();
    expect(screen.queryByText(/Đổi ý trong 48 giờ đầu/)).toBeNull();
    expect(screen.queryByText(/bằng tiền thưởng/)).toBeNull();
    // the host-decline refund still applies — that one is not policy-gated
    expect(screen.getByText('Chủ nhà từ chối: hoàn 100%.')).toBeTruthy();
  });

  it('says the same in English', () => {
    render(<PaymentSplitBlock ctl={fakeCtl({ isVi: false })} />);
    expect(screen.getByRole('button', { name: /Hold deposit today/ })).toBeTruthy();
    fireEvent.click(label());
    expect(screen.getByText('What your deposit covers:')).toBeTruthy();
    expect(screen.getByText(/nobody else can book these nights/)).toBeTruthy();
    expect(screen.getByText(/within 48 hours: full refund/)).toBeTruthy();
    expect(screen.getByText(/Host declines: full refund/)).toBeTruthy();
    expect(screen.getByText('Pay host at check-in')).toBeTruthy();
  });
});

describe('payment split: a 0 ₫ deposit is explained, never bare', () => {
  it('says reward credit covered it (the premium-member case)', () => {
    render(
      <PaymentSplitBlock ctl={fakeCtl({ feeOnlineVnd: 0, rewardCreditUsedVnd: 308_000 })} />
    );
    expect(screen.getByText('0 ₫')).toBeTruthy();
    expect(
      screen.getByText(
        'Tiền thưởng đã trả khoản này — hôm nay không phải thanh toán.'
      )
    ).toBeTruthy();
  });

  it('says a promo waived it when no credit was used', () => {
    render(
      <PaymentSplitBlock
        ctl={fakeCtl({ feeOnlineVnd: 0, promoFeeDiscountVnd: 308_000, promotionCode: 'DALAT100' })}
      />
    );
    expect(
      screen.getByText('Mã DALAT100 đã miễn khoản này — hôm nay không phải thanh toán.')
    ).toBeTruthy();
    expect(screen.queryByText(/Tiền thưởng/)).toBeNull();
  });

  it('says no deposit applies when there is simply no fee', () => {
    render(<PaymentSplitBlock ctl={fakeCtl({ feeOnlineVnd: 0 })} />);
    expect(
      screen.getByText('Chỗ ở này không thu cọc — trả toàn bộ khi nhận phòng.')
    ).toBeTruthy();
  });

  it('keeps the note out of the way when there is something to pay', () => {
    render(<PaymentSplitBlock ctl={fakeCtl()} />);
    expect(screen.queryByText(/hôm nay không phải thanh toán/)).toBeNull();
  });

  it('explains the zero in English too', () => {
    render(
      <PaymentSplitBlock
        ctl={fakeCtl({ isVi: false, feeOnlineVnd: 0, rewardCreditUsedVnd: 308_000 })}
      />
    );
    expect(
      screen.getByText(
        'Covered by your reward credit — nothing due today.'
      )
    ).toBeTruthy();
  });
});
