// @vitest-environment jsdom
/**
 * Reward credit is a payment-step decision, Airbnb/Booking style: the ONE
 * control that spends the balance lives in checkout's Offers section, the
 * money blocks only ever show the consequence, and the stay page never spends
 * the member's balance before they reach that step.
 *
 * Before this, the widget quoted with credit silently applied, so members saw
 * "Đặt cọc giữ chỗ 0 ₫ / Tiền thưởng … đã trả toàn bộ khoản này" on the listing
 * with no tick anywhere — a consequence with no visible cause. The widget now
 * shows the true deposit and says nothing about the balance: an Airbnb price
 * card quotes the stay, and credits are a checkout matter. Checkout keeps the
 * single control, next to the note and the breakdown line.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StayBookingWidget } from '@/components/StayBookingWidget';
import { PriceBreakdownBlock } from '@/components/booking/BookingPriceParts';
import type { BookingSelectionController } from '@/components/booking/useBookingSelection';
import { useBookingSelection } from '@/components/booking/useBookingSelection';
import type { SessionUser } from '@/lib/auth/session';
import { EMPTY_DEPOSIT } from '@/lib/living-costs';
import type { StayDetail } from '@/modules/catalog';

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: 'vi',
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
    premiumRewardPct: 2,
    platformConfig: {
      defaultMinNights: 7,
      serviceFeeRate: 0.12,
      vatDiscountRate: 0.05,
      premiumRewardRate: 0.02,
    },
  }),
}));

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ openAuth: vi.fn() }),
  useAuthedAction: () => (action: () => void) => action(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

vi.mock('@/lib/attribution', () => ({
  captureClientAttribution: () => ({
    sessionKey: 'test-session',
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    utmContent: null,
    utmTerm: null,
  }),
  trackClientEvent: () => Promise.resolve(),
}));

// Each case renders the widget; keep the DOM between cases separate.
afterEach(cleanup);

beforeAll(() => {
  // The widget fetches optional extras on mount; answer with none.
  vi.stubGlobal('fetch', () =>
    Promise.resolve({ ok: true, json: () => Promise.resolve({ services: [] }) })
  );
});

function makeStay(): StayDetail {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'da-lat-misty-pine-sanctuary',
    propertyType: 'villa',
    defaultMinNights: 7,
    houseRules: '',
    petFriendly: false,
    checkinFrom: '14:00',
    checkoutBefore: '11:00',
    cancellationPolicy: 'moderate',
    livingCosts: { version: 1, items: {}, other: [], deposit: EMPTY_DEPOSIT },
    rooms: [
      {
        id: 'room-a',
        maxGuests: 4,
        packages: [
          {
            id: 'pkg-a',
            nameEn: 'Monthly',
            nameVi: 'Theo tháng',
            descriptionEn: '',
            descriptionVi: '',
            validFrom: '2026-01-01',
            validTo: '2027-12-31',
            wholesale7Vnd: 7_000_000,
            wholesale14Vnd: 13_000_000,
            wholesale21Vnd: 19_000_000,
            wholesale30Vnd: 25_000_000,
            compare30Vnd: null,
            extraNightVnd: 950_000,
            dealMonthLabel: '',
          },
        ],
        unavailableDates: [],
        roomFeatures: [],
        icalUrl: null,
        icalLastSyncedAt: null,
        icalSyncStatus: 'idle',
      },
    ],
  } as unknown as StayDetail;
}

/** 1.000.000 ₫ of credit, no VAT id: fee = 12% × 7.000.000 = 840.000 ₫. */
const member = {
  id: 'user-1',
  membershipTier: 'nomad',
  vatTaxId: null,
  rewardCreditVnd: 1_000_000,
} as unknown as SessionUser;

describe('reward credit: one control, at the payment step', () => {
  it('checkout still applies the balance by default, with its tick right there', () => {
    const { result } = renderHook(() =>
      useBookingSelection({ stay: makeStay(), user: member, persistOptions: true })
    );
    expect(result.current.useRewardCredit).toBe(true);
    expect(result.current.quote?.rewardCreditUsedVnd).toBe(840_000);
    expect(result.current.quote?.feeOnlineVnd).toBe(0);
  });

  it('the stay page quotes the true deposit instead of spending credit silently', () => {
    const { result } = renderHook(() =>
      useBookingSelection({
        stay: makeStay(),
        user: member,
        restoreDraft: true,
        applyRewardCreditByDefault: false,
      })
    );
    expect(result.current.useRewardCredit).toBe(false);
    expect(result.current.quote?.rewardCreditUsedVnd).toBe(0);
    expect(result.current.quote?.feeOnlineVnd).toBe(840_000);

    // …and the control still works where it exists — same member, same dates.
    act(() => result.current.setUseRewardCredit(true));
    expect(result.current.quote?.rewardCreditUsedVnd).toBe(840_000);
    expect(result.current.quote?.feeOnlineVnd).toBe(0);
  });

  it('widget: the real deposit, and nothing said about the balance', () => {
    render(<StayBookingWidget stay={makeStay()} user={member} />);
    expect(screen.getByText('Đặt cọc giữ chỗ')).toBeTruthy();
    // Desktop card and mobile bar both price the selection.
    expect(screen.getAllByText('840.000 ₫').length).toBeGreaterThan(0);
    // No consequence-without-cause: nothing claims the credit already paid.
    expect(screen.queryByText(/đã trả toàn bộ khoản này/)).toBeNull();
    expect(screen.queryAllByText('0 ₫')).toHaveLength(0);
    // The listing stays quiet about the balance, like an Airbnb price card:
    // the pointer line was removed on purpose — checkout's tick is the only
    // place reward credit is mentioned before the money moves.
    expect(screen.queryByText(/tiền thưởng/)).toBeNull();
    expect(screen.queryByText(/reward credit/i)).toBeNull();
  });

  it('widget: no "you won\u2019t be charged yet" sentence under Reserve', () => {
    render(<StayBookingWidget stay={makeStay()} user={member} />);
    // The fixture stay is request-to-book, so the CTA reads "Gửi yêu cầu đặt chỗ".
    expect(screen.getAllByText(/đặt chỗ/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/chưa bị trừ tiền ở bước này/)).toBeNull();
    expect(screen.queryByText(/You won\u2019t be charged yet/)).toBeNull();
    // The mobile sheet keeps the same fact in three words instead of a
    // sentence — that line is the Airbnb-format version of the deleted one.
    const ctas = screen.getAllByRole('button', { name: /đặt chỗ/i });
    fireEvent.click(ctas[1]); // the phone bar's button opens the sheet
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText(/· chưa trừ tiền/)).toBeTruthy();
  });

  it('widget: guests see the same card, minus anything member-only', () => {
    render(<StayBookingWidget stay={makeStay()} user={null} />);
    expect(screen.getAllByText('840.000 ₫').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('0 ₫')).toHaveLength(0);
    expect(screen.queryByText(/tiền thưởng/)).toBeNull();
  });
});

/** The totals row the deduction prints in ("Xem chi tiết giá" / receipt). */
function fakeBreakdownCtl(isVi: boolean) {
  return {
    isVi,
    formatMoney: (vnd: number) => `${vnd.toLocaleString(isVi ? 'vi-VN' : 'en-US')} ₫`,
    totalNights: 7,
    quote: {
      wholesaleTotalVnd: 4_400_000,
      baseBookingFeeVnd: 528_000,
      promoFeeDiscountVnd: 0,
      promoHostDiscountVnd: 0,
      serviceFeeVnd: 308_000,
      vatDiscountVnd: 220_000,
      rewardCreditUsedVnd: 308_000,
      promotionDiscountVnd: 0,
      promotionCode: null,
      // credit ON: feeOnline 0, so the guest total is just the rent at check-in.
      totalStayVnd: 4_400_000,
      feeOnlineVnd: 0,
      payAtCheckinVnd: 4_400_000,
      rewardCreditEarnedVnd: 0,
    },
    costSummary: { fixedTotalVnd: 0, hasUsage: false, deposit: null, lines: [], usageLines: [] },
    predeterminedTotalVnd: 4_400_000,
    prepareAtCheckinVnd: 4_400_000,
    premiumRewardPct: 2,
  } as unknown as BookingSelectionController;
}

describe('reward credit: named once, as a totals row', () => {
  it('the deduction is a noun line with its amount, not a second control label', () => {
    render(<PriceBreakdownBlock ctl={fakeBreakdownCtl(true)} />);
    expect(screen.getByText('Tiền thưởng')).toBeTruthy();
    expect(screen.getByText('-308.000 ₫')).toBeTruthy();
    expect(screen.getByText('Giảm VAT hội viên')).toBeTruthy();
    // The verb phrase belongs to the tick alone.
    expect(screen.queryByText(/Dùng tiền thưởng/)).toBeNull();
  });

  it('reads the same in English', () => {
    render(<PriceBreakdownBlock ctl={fakeBreakdownCtl(false)} />);
    expect(screen.getByText('Reward credit')).toBeTruthy();
    expect(screen.getByText('-308,000 ₫')).toBeTruthy();
  });
});

describe('breakdown arithmetic: each deduction counted once', () => {
  /** The ₫ amount printed on the row whose label matches. */
  function rowAmount(label: string | RegExp): number {
    const span = screen.getByText(label);
    const text = (span.parentElement?.textContent ?? '').replace(/\s+/g, ' ');
    const m = text.match(/(-?)[\d.,]+\s?₫/);
    if (!m) throw new Error(`no amount on row: ${text}`);
    const sign = m[1] === '-' ? -1 : 1;
    const n = Number(m[0].replace('-', '').replace(' ₫', '').replace(/\./g, '').replace(',', ''));
    return sign * n;
  }

  it('rent + gross fee − VAT − credit equals the printed total', () => {
    render(<PriceBreakdownBlock ctl={fakeBreakdownCtl(true)} />);
    const rent = rowAmount(/^Tiền thuê \(7 đêm\)$/);
    const fee = rowAmount('Phí dịch vụ VietNomad');
    const vat = rowAmount('Giảm VAT hội viên');
    const credit = rowAmount('Tiền thưởng');
    const total = rowAmount('Tiền thuê \+ phí VietNomad');

    expect(rent).toBe(4_400_000);
    // Gross 528.000, not the already-net 308.000 — otherwise VAT is cut twice.
    expect(fee).toBe(528_000);
    expect(vat).toBe(-220_000);
    expect(credit).toBe(-308_000);
    expect(total).toBe(4_400_000);
    expect(rent + fee + vat + credit).toBe(total);
  });
});
