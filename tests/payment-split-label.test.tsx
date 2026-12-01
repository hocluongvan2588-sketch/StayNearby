// @vitest-environment jsdom
/**
 * The online amount in the payment split is the deposit that holds the stay —
 * guests asked what "thanh toán online hôm nay" actually bought, so the row now
 * says "Đặt cọc giữ chỗ" and the label opens its own one-paragraph answer
 * in place (a link away from the money moment is where bookings die).
 *
 * Pinned here: the new label in both languages, the old wording gone, and the
 * disclosure toggling with a correct aria-expanded.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PaymentSplitBlock } from '@/components/booking/BookingPriceParts';
import type { BookingSelectionController } from '@/components/booking/useBookingSelection';

function fakeCtl(isVi: boolean) {
  return {
    isVi,
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
    quote: { feeOnlineVnd: 1_896_000 },
    dueAtCheckinTotalVnd: 5_000_000,
    costSummary: { fixedTotalVnd: 0, hasUsage: false, deposit: null },
  } as unknown as BookingSelectionController;
}

const label = () => screen.getByRole('button', { name: /Đặt cọc giữ chỗ|Hold deposit today/ });

afterEach(cleanup);

describe('payment split: the hold deposit row', () => {
  it('names the online amount a hold deposit, with the money beside it', () => {
    render(<PaymentSplitBlock ctl={fakeCtl(true)} />);
    expect(label()).toBeTruthy();
    expect(screen.getByText('1.896.000 ₫')).toBeTruthy();
    expect(screen.getByText('Trả chủ nhà khi nhận phòng')).toBeTruthy();
  });

  it('dropped the old "pay online today" wording', () => {
    render(<PaymentSplitBlock ctl={fakeCtl(true)} />);
    expect(screen.queryByText('Thanh toán online hôm nay')).toBeNull();
    expect(screen.queryByText('Due online today')).toBeNull();
  });

  it('explains itself in place instead of linking away', () => {
    render(<PaymentSplitBlock ctl={fakeCtl(true)} />);
    expect(screen.queryByText(/khoá ngày ở của bạn ngay khi thanh toán/)).toBeNull();
    expect(label().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(label());
    expect(screen.getByText(/khoá ngày ở của bạn ngay khi thanh toán/)).toBeTruthy();
    expect(screen.getByText(/tiền thuê còn lại bạn trả trực tiếp cho chủ nhà/i)).toBeTruthy();
    expect(label().getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(label());
    expect(screen.queryByText(/khoá ngày ở của bạn ngay khi thanh toán/)).toBeNull();
  });

  it('says the same in English', () => {
    render(<PaymentSplitBlock ctl={fakeCtl(false)} />);
    expect(screen.getByRole('button', { name: /Hold deposit today/ })).toBeTruthy();
    fireEvent.click(label());
    expect(screen.getByText(/locks your dates right away/)).toBeTruthy();
    expect(screen.getByText('Pay host at check-in')).toBeTruthy();
  });
});
