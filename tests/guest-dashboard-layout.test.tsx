// @vitest-environment jsdom
/**
 * Guest dashboard layout contract (the B1→B7 rebuild).
 *
 * The page must answer the one question a guest has when they open it — "what
 * is my next stay and what does it need from me right now?" — the same answer
 * Airbnb's Trips and Booking's My bookings lead with. Pinned here:
 *   • the nearest trip is a hero with a countdown, everything else is a compact row;
 *   • pending actions are aggregated into one rail above the hero;
 *   • the support ticket form stays closed until the guest asks for it, and
 *     opening it from a trip pre-fills that booking;
 *   • identity/account details (email, VAT, tier table) are NOT on this page.
 * No jest-dom in this suite: assertions read DOM properties directly.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemberDashboardClient, type MemberDashboardData } from '@/components/MemberDashboardClient';
import type { SessionUser } from '@/lib/auth/session';
import { getTodayIsoVietnam } from '@/lib/dates';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: 'vi' as const,
    currency: 'VND' as const,
    setLocale: vi.fn(),
    setCurrency: vi.fn(),
    platformConfig: {
      serviceFeeRate: 0.12,
      hostCommissionRate: 0,
      vatDiscountRate: 0.05,
      premiumRewardRate: 0.04,
      defaultMinNights: 7,
      fxRates: { VND: 1 },
    },
    serviceFeePct: 12,
    hostCommissionPct: 0,
    vatDiscountPct: 5,
    premiumRewardPct: 4,
    formatMoney: (vnd: number) => `${vnd.toLocaleString('vi-VN')} ₫`,
    compareList: [],
    toggleCompare: vi.fn(),
    clearCompare: vi.fn(),
  }),
}));

vi.mock('@/components/NotificationPreferencesCard', () => ({
  NotificationPreferencesCard: () => <div data-testid="notification-preferences" />,
}));

const user: SessionUser = {
  id: 'user-1',
  email: 'guest@example.com',
  fullName: 'Guest One',
  role: 'nomad',
  nationality: 'VN',
  preferredLocale: 'vi',
  preferredCurrency: 'VND',
  membershipTier: 'free',
  membershipExpiresAt: null,
  rewardCreditVnd: 100_000,
  vatTaxId: '0123456789',
  phone: null,
};

function booking(overrides: Partial<MemberDashboardData['bookings'][number]> = {}) {
  return {
    id: 'booking-1',
    stayId: 'stay-1',
    bookingCode: 'SN-ABC123',
    staySlug: 'stay-one',
    titleEn: 'Stay One',
    titleVi: 'Chỗ Một',
    heroImage: '/images/stay-one.jpg',
    destinationNameEn: 'Hanoi',
    destinationNameVi: 'Hà Nội',
    roomNameEn: 'Studio',
    roomNameVi: 'Studio',
    businessModel: 'monthly',
    status: 'RESERVED_LOCKED',
    bookingStatus: 'confirmed',
    stayStatus: 'upcoming',
    guestCheckinConfirmedAt: null,
    hostCheckinConfirmedAt: null,
    checkoutConfirmedAt: null,
    expectedArrivalTime: null,
    arrivalNote: '',
    flightInfo: '',
    paymentStatus: 'paid',
    payoutStatus: 'pending',
    refundStatus: 'none',
    appliedServiceFeeRate: 0.1,
    promotionCode: null,
    promotionDiscountVnd: 0,
    promotionFundingSource: null,
    checkIn: '2026-12-05',
    checkOut: '2026-12-08',
    nights: 3,
    guestsCount: 1,
    adultsCount: 1,
    childrenCount: 0,
    infantsCount: 0,
    petsCount: 0,
    wholesaleTotalVnd: 900_000,
    serviceFeeVnd: 90_000,
    feeOnlineVnd: 90_000,
    payAtCheckinVnd: 900_000,
    vatDiscountVnd: 0,
    rewardCreditUsedVnd: 0,
    guestTotalVnd: 990_000,
    rewardCreditEarnedVnd: 4_500,
    paymentIntentId: null,
    paidAt: '2026-11-20T10:00:00.000Z',
    mismatchReason: '',
    cancellationPolicy: 'flexible_7d',
    policySnapshot: null,
    refundAmountVnd: 0,
    creditIssuedVnd: 0,
    extensions: [],
    wifiDownloadMbps: 320,
    wifiUploadMbps: 180,
    wifiJitterMs: 4,
    verificationTier: 'speedtest',
    isWifiVerified: true,
    isWorkReady: true,
    speedtestProofUrl: null,
    workspaceVideoUrl: null,
    hostWhatsapp: '+84 900 000 000',
    exactAddress: '12 Cau Giay, Hanoi',
    checkinInstructionsEn: 'Self check-in with keypad.',
    checkinInstructionsVi: 'Tự nhận phòng bằng mã khóa.',
    notifications: [],
    refundRequests: [],
    ...overrides,
  } as MemberDashboardData['bookings'][number];
}

function dashboard(overrides: Partial<MemberDashboardData> = {}): MemberDashboardData {
  return { bookings: [], supportTickets: [], savedStays: [], rsvps: [], ...overrides };
}

/** A date n days from today (Vietnam), so countdown copy is deterministic.
 * Pure calendar math — no Date/UTC conversion, which would drift a day when
 * the sandbox timezone differs from ICT. */
function inDays(n: number): string {
  const [y, m, d] = getTodayIsoVietnam().split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + n));
  return date.toISOString().slice(0, 10);
}

function renderDashboard(data: MemberDashboardData, sessionUser = user) {
  return render(<MemberDashboardClient user={sessionUser} data={data} />);
}

/** Elements whose own text (element nodes only) carries the needle — icons and
 * nested markup do not hide the copy. */
function byText(needle: string | RegExp, root?: HTMLElement): HTMLElement[] {
  const scope = root ?? document.body;
  return Array.from(scope.querySelectorAll<HTMLElement>('*')).filter((el) => {
    const own = Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? '')
      .join('');
    return typeof needle === 'string' ? own.includes(needle) : needle.test(own);
  });
}

function buttonByLabel(label: string): HTMLButtonElement {
  const found = screen
    .getAllByRole('button')
    .find((b) => (b.textContent ?? '').includes(label));
  if (!found) throw new Error(`no button matching "${label}"`);
  return found as HTMLButtonElement;
}

// jsdom ships no scrolling; the dashboard smooth-scrolls to its sections.
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => cleanup());

describe('hero trip', () => {
  it('leads with the nearest upcoming trip and a check-in countdown', () => {
    renderDashboard(
      dashboard({
        bookings: [
          booking({ id: 'far', staySlug: 'stay-far', titleVi: 'Chỗ Xa', checkIn: inDays(30), checkOut: inDays(33) }),
          booking({ id: 'near', staySlug: 'stay-near', titleVi: 'Chỗ Gần', checkIn: inDays(4), checkOut: inDays(7) }),
        ],
      })
    );

    const heroes = screen.getAllByTestId('trip-hero');
    expect(heroes).toHaveLength(1);
    const hero = heroes[0];
    expect(hero.textContent).toContain('Chỗ Gần');
    expect(hero.dataset.heroCountdown ?? hero.querySelector('[data-hero-countdown]')?.textContent).toBe(
      'Còn 4 ngày nữa bạn nhận phòng'
    );
    // The farther trip is demoted to a compact row, not a second hero.
    const rows = screen.getAllByTestId('trip-row-far');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Chỗ Xa');
  });

  it('shows the in-stay day counter while the guest is on the ground', () => {
    renderDashboard(
      dashboard({
        bookings: [booking({ stayStatus: 'checked_in', checkIn: inDays(-1), checkOut: inDays(2) })],
      })
    );
    const hero = screen.getByTestId('trip-hero');
    // Checked in yesterday: one night slept, so today is day 1 of the 3-night stay.
    expect(hero.querySelector('[data-hero-countdown]')?.textContent).toBe('Đang ở · ngày 1/3');
    expect(hero.querySelector(`a[data-care-entry="booking-1"]`)).not.toBeNull();
  });

  it('caps the hero face at three stage CTAs and puts the rest behind details', () => {
    renderDashboard(dashboard({ bookings: [booking({ checkIn: inDays(4), checkOut: inDays(7) })] }));
    const hero = screen.getByTestId('trip-hero');

    // The card face holds only the primary set (full width on mobile, so the
    // thumb never has to aim); everything else waits for the details toggle.
    const primary = hero.querySelector('[data-action-set="primary"]')!;
    const primaryLabels = Array.from(primary.children).map((el) => el.textContent ?? '');
    // Upcoming trips get exactly three: confirm, arrival, host. Support and
    // the destructive cancel wait inside the details.
    expect(primaryLabels).toEqual(['Tôi đã nhận phòng', 'Báo giờ đến', 'Nhắn chủ nhà']);
    expect(hero.querySelector('[data-action-set="secondary"]')).toBeNull();
    expect(hero.textContent).not.toContain('Quanh chỗ ở');
    expect(hero.textContent).not.toContain('Hủy đặt phòng');
    expect(byText('12 Cau Giay, Hanoi')).toHaveLength(0);

    const toggle = buttonByLabel('Chi tiết đơn & thanh toán');
    fireEvent.click(toggle);
    // Secondary actions + payment/address specifics only appear once expanded.
    const secondary = hero.querySelector('[data-action-set="secondary"]')!;
    expect(Array.from(secondary.children).map((el) => el.textContent ?? '')).toEqual([
      'Báo sự cố / Hỗ trợ',
      'Hủy đặt phòng',
      'Quanh chỗ ở',
      'Đã nhận phòng nhưng không xác nhận được?',
    ]);
    expect(buttonByLabel('Nhắn chủ nhà')).toBeTruthy();
    expect(buttonByLabel('Báo sự cố / Hỗ trợ')).toBeTruthy();
    expect(buttonByLabel('Hủy đặt phòng')).toBeTruthy();
    expect(byText('12 Cau Giay, Hanoi')).toHaveLength(1);
    expect(buttonByLabel('Ẩn chi tiết')).toBeTruthy();
  });

  it('keeps the fee CTA primary while a reservation awaits payment', () => {
    renderDashboard(
      dashboard({
        bookings: [
          booking({ id: 'pay', status: 'PENDING_PAYMENT', checkIn: inDays(4), checkOut: inDays(7) }),
        ],
      })
    );
    const hero = screen.getByTestId('trip-hero');
    const primary = Array.from(
      hero.querySelector('[data-action-set="primary"]')!.children
    ).map((el) => el.textContent ?? '');
    expect(primary).toEqual(['Thanh toán 90.000 ₫', 'Báo sự cố / Hỗ trợ', 'Hủy đặt phòng']);
    // The gateway panel itself still waits for the explicit tap.
    expect(hero.textContent).not.toContain('VietQR');
  });

  it('routes an empty trip history to exploration instead of an empty hero', () => {
    renderDashboard(dashboard());
    expect(screen.queryAllByTestId('trip-hero')).toHaveLength(0);
    const link = screen
      .getAllByRole('link')
      .find((a) => (a.textContent ?? '').includes('Khám phá chỗ ở'));
    expect(link?.getAttribute('href')).toBe('/stays');
  });
});

describe('needs-your-attention rail', () => {
  it('aggregates pending check-in, payment and post check-in check across bookings', () => {
    renderDashboard(
      dashboard({
        bookings: [
          booking({ id: 'b1', checkIn: inDays(2), checkOut: inDays(5) }),
          booking({
            id: 'b2',
            bookingCode: 'SN-DEF456',
            staySlug: 'stay-two',
            titleVi: 'Chỗ Hai',
            status: 'PENDING_PAYMENT',
            checkIn: inDays(9),
            checkOut: inDays(12),
          }),
          booking({
            id: 'b3',
            bookingCode: 'SN-GHI789',
            staySlug: 'stay-three',
            titleVi: 'Chỗ Ba',
            stayStatus: 'checked_in',
            guestCheckinConfirmedAt: new Date().toISOString(),
            checkIn: inDays(-1),
            checkOut: inDays(2),
          }),
        ],
      })
    );

    const rail = screen.getByTestId('action-rail');
    expect(rail.textContent).toContain('Xác nhận đã nhận phòng — Chỗ Một');
    expect(rail.textContent).toContain('Thanh toán phí giữ chỗ — Chỗ Hai');
    expect(rail.textContent).toContain('Trả lời hỏi thăm sau nhận phòng — Chỗ Ba');
    expect(screen.getByTestId('action-rail-count').textContent).toBe('3');
    expect(rail.querySelector('a[href="/care/b3"]')).not.toBeNull();
    // The rail sits above the trips section so it is never scrolled past.
    expect(rail.compareDocumentPosition(screen.getByTestId('trips-section')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('surfaces tickets waiting on the guest', () => {
    renderDashboard(
      dashboard({
        supportTickets: [
          {
            id: 't-1',
            ticketCode: 'SUP-0001',
            category: 'booking',
            issueSubCategory: 'checkin_not_confirmed',
            priority: 'normal',
            status: 'waiting_user',
            bookingId: null,
            bookingCode: null,
            stayId: null,
            stayTitleEn: null,
            stayTitleVi: null,
            subject: 'Cần thêm thông tin',
            description: 'Mô tả',
            resolutionSummary: '',
            attachments: [],
            messages: [
              {
                id: 'm-1',
                senderName: 'VietNomad Ops',
                senderRole: 'admin',
                body: 'Bạn gửi giúp ảnh speedtest nhé.',
                attachments: [],
                createdAt: '2026-11-21T10:00:00.000Z',
              },
            ],
            createdAt: '2026-11-20T10:00:00.000Z',
            updatedAt: '2026-11-20T10:00:00.000Z',
          },
        ],
      })
    );
    expect(screen.getByTestId('action-rail').textContent).toContain('Phiếu SUP-0001 chờ bạn trả lời');
    // The hub lists status + subject but never unfolds the thread on load.
    expect(screen.getByText('SUP-0001')).toBeTruthy();
    expect(screen.getByText('Cần thêm thông tin')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Bạn gửi giúp ảnh speedtest nhé.');
  });

  it('does not ask twice during a stay: care check only, no check-out nudge', () => {
    renderDashboard(
      dashboard({
        bookings: [
          booking({
            stayStatus: 'checked_in',
            guestCheckinConfirmedAt: new Date().toISOString(),
            checkIn: inDays(-1),
            checkOut: inDays(2),
          }),
        ],
      })
    );
    const rail = screen.getByTestId('action-rail');
    expect(rail.textContent).toContain('Trả lời hỏi thăm sau nhận phòng');
    expect(rail.textContent).not.toContain('Trả phòng chưa cập nhật');
    expect(screen.getByTestId('action-rail-count').textContent).toBe('1');
    // During a stay the check-out escape hatch sits in the hero care strip.
    expect(screen.getByTestId('trip-hero').textContent).toContain(
      'Sắp trả phòng mà chưa thấy cập nhật?'
    );
  });

  it('invites a review for a finished stay and stays silent on a no-show', () => {
    renderDashboard(
      dashboard({
        bookings: [
          booking({
            stayStatus: 'checked_out',
            guestCheckinConfirmedAt: new Date().toISOString(),
            hostCheckinConfirmedAt: new Date().toISOString(),
            checkoutConfirmedAt: new Date().toISOString(),
            checkIn: inDays(-9),
            checkOut: inDays(-6),
          }),
        ],
      })
    );
    const rail = screen.getByTestId('action-rail');
    expect(rail.textContent).toContain('Viết đánh giá — Chỗ Một');
    expect(screen.getByTestId('action-rail-count').textContent).toBe('1');
    cleanup();

    // A no-show is history, not homework: the rail disappears entirely.
    renderDashboard(
      dashboard({
        bookings: [booking({ stayStatus: 'no_show', checkIn: inDays(-9), checkOut: inDays(-6) })],
      })
    );
    expect(screen.queryAllByTestId('action-rail')).toHaveLength(0);
  });
});

describe('support hub', () => {
  it('keeps the ticket form closed until the guest asks for it', () => {
    renderDashboard(dashboard({ bookings: [booking({ checkIn: inDays(4), checkOut: inDays(7) })] }));
    const subject = screen
      .queryAllByRole('textbox')
      .find((el) => (el as HTMLInputElement).maxLength === 140);
    expect(subject).toBeUndefined();
    expect(buttonByLabel('Tạo phiếu hỗ trợ')).toBeTruthy();
  });

  it('opens a pre-filled ticket from the trip context', () => {
    renderDashboard(dashboard({ bookings: [booking({ checkIn: inDays(4), checkOut: inDays(7) })] }));
    // Reporting an issue is a secondary action: open the trip details first.
    fireEvent.click(buttonByLabel('Chi tiết đơn & thanh toán'));
    fireEvent.click(buttonByLabel('Báo sự cố / Hỗ trợ'));
    const selects = screen.getAllByRole('combobox') as HTMLSelectElement[];
    expect(selects.some((s) => s.value === 'booking-1')).toBe(true);
    const subject = screen
      .getAllByRole('textbox')
      .find((el) => (el as HTMLInputElement).maxLength === 140) as HTMLInputElement;
    expect(subject.value).toBe('Hỗ trợ đơn SN-ABC123 (Chỗ Một)');
  });
});

describe('compact rows, rails and account hygiene', () => {
  it('renders other trips as single-action rows with stage tabs below the hero', () => {
    renderDashboard(
      dashboard({
        bookings: [
          booking({ id: 'near', titleVi: 'Chỗ Gần', checkIn: inDays(4), checkOut: inDays(7) }),
          booking({ id: 'far', staySlug: 'stay-far', titleVi: 'Chỗ Xa', checkIn: inDays(30), checkOut: inDays(33) }),
        ],
      })
    );
    const hero = screen.getByTestId('trip-hero');
    const tabs = screen.getByRole('tablist', { name: 'Giai đoạn lưu trú' });
    expect(tabs.compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    const row = screen.getByTestId('trip-row-far');
    expect(row.textContent).toContain('Chỗ Xa');
    // Collapsed rows expose exactly one control: the details toggle.
    expect(row.querySelectorAll('button')).toHaveLength(1);
    fireEvent.click(row.querySelector('button')!);
    expect(row.querySelectorAll('button').length).toBeGreaterThan(1);
  });

  it('keeps saved stays, RSVPs and membership as light rails', () => {
    renderDashboard(
      dashboard({
        bookings: [booking({ checkIn: inDays(4), checkOut: inDays(7) })],
        savedStays: [
          {
            id: 's-1',
            slug: 'saved-one',
            titleEn: 'Saved One',
            titleVi: 'Đã Lưu Một',
            heroImage: '/images/saved.jpg',
            wifiDownloadMbps: 200,
            destinationNameEn: 'Da Nang',
            destinationNameVi: 'Đà Nẵng',
            monthDisplayVnd: 9_000_000,
          },
        ],
        rsvps: [
          {
            id: 'r-1',
            titleEn: 'Coffee Meetup',
            titleVi: 'Cà phê cuối tuần',
            cityEn: 'Hanoi',
            cityVi: 'Hà Nội',
            eventDate: '2026-12-06',
            venueEn: 'The HUB',
            venueVi: 'The HUB',
          },
        ],
      })
    );
    expect(byText('Đã Lưu Một').length).toBeGreaterThan(0);
    expect(byText('Cà phê cuối tuần').length).toBeGreaterThan(0);
    expect(byText(/Nomad Pass hoàn \d+% mỗi đơn đã ở/).length).toBeGreaterThan(0);
    // Notification preferences are the last block, out of the trips flow.
    const prefs = screen.getByTestId('notification-preferences');
    const trips = screen.getByTestId('trips-section');
    expect(trips.compareDocumentPosition(prefs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('greets with the reward credit in context and leaves account data to the account page', () => {
    renderDashboard(dashboard({ bookings: [booking({ checkIn: inDays(4), checkOut: inDays(7) })] }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Chào Guest One');
    expect(byText(/tiền thưởng — tự động trừ khi thanh toán đơn kế tiếp/).length).toBeGreaterThan(0);
    // Identity block removed: email, VAT id and nationality are not rendered here.
    expect(document.body.textContent).not.toContain('guest@example.com');
    expect(document.body.textContent).not.toContain('0123456789');
    expect(document.body.textContent).not.toContain('Quốc tịch');
    // Guest shell stays sidebar-free; navigation is a thin in-page anchor strip.
    expect(document.querySelector('#dashboard-anchors')).not.toBeNull();
    expect(document.querySelector('#dashboard-anchors a[href="#action-needed"]')).not.toBeNull();
  });
});
