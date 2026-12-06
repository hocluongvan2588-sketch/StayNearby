// @vitest-environment jsdom
/**
 * Promotion module of the host console (DOM level): overview, create flow,
 * campaign management. Real-browser screenshots are not available in this
 * sandbox, so these tests pin the contract that matters: the module is split
 * into the four views the owner asked for, the create flow is a two-column
 * layout with a live preview built from the storefront card, every commercial
 * number comes from the supplied config, and measurements the platform does
 * not record are declared instead of invented.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromotionCampaignsClient } from '@/components/host/promotion/PromotionCampaignsClient';
import { PromotionCreateClient } from '@/components/host/promotion/PromotionCreateClient';
import { PromotionOverviewClient } from '@/components/host/promotion/PromotionOverviewClient';
import { PromotionPlacementPreview } from '@/components/host/promotion/PromotionPlacementPreview';
import { formatMoneyFromVnd } from '@/lib/i18n';
import type { StayCardItem } from '@/modules/catalog';
import type {
  PlacementDefinition,
  PromotionStayOption,
  StaySponsorshipInfo,
} from '@/modules/sponsorships';
import type { PromotionConsoleData } from '@/modules/promotion-console';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: unknown; children: React.ReactNode }) => (
    <a href={typeof href === 'string' ? href : '#'} {...rest}>
      {children}
    </a>
  ),
}));

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/host/promotion/new',
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
}));

vi.mock('@/components/AuthProvider', () => ({
  useAuthedAction: () => (action: () => void) => action(),
}));

let mockLocale: 'vi' | 'en' = 'vi';
vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    formatMoney: (vnd: number) => formatMoneyFromVnd(vnd, 'VND'),
  }),
}));

// The preview must render the storefront card. The real component needs a full
// card item and its own provider tree; the reuse itself is pinned by
// tests/promotion-placement.test.ts, which reads the preview source.
vi.mock('@/components/StayCard', () => ({
  StayCard: ({ stay }: { stay: { id: string; nameVi: string; nameEn: string; sponsored: boolean } }) => (
    <div data-testid="stay-card" data-stay={stay.id}>
      {mockLocale === 'vi' ? stay.nameVi : stay.nameEn}
      {stay.sponsored ? <span data-testid="card-sponsored">Tài trợ</span> : null}
    </div>
  ),
}));

// Deliberately not the production prices: every figure on screen must come
// from the config, never from a constant inside a component.
const CONFIG = {
  enabled: true,
  maxConcurrentCampaigns: 4,
  placements: [
    {
      key: 'homepage' as const,
      enabled: true,
      slots: 2,
      rotation: 'daily' as const,
      cityScope: [] as string[],
      packages: [
        { days: 7, priceVnd: 1_400_000 },
        { days: 21, priceVnd: 3_360_000 },
      ],
    },
    {
      key: 'search' as const,
      enabled: true,
      slots: 2,
      rotation: 'daily' as const,
      cityScope: ['da-nang'] as string[],
      packages: [{ days: 14, priceVnd: 2_800_000 }],
    },
    {
      key: 'destination' as const,
      enabled: true,
      slots: 0,
      rotation: 'daily' as const,
      cityScope: [] as string[],
      packages: [{ days: 30, priceVnd: 5_000_000 }],
    },
  ],
};

const PLACEMENTS: PlacementDefinition[] = [
  {
    key: 'homepage',
    surface: 'homepage',
    labelEn: 'Homepage',
    labelVi: 'Trang chủ',
    whereEn: 'The featured stays area on the home page.',
    whereVi: 'Khu vực chỗ ở nổi bật trên trang chủ.',
    benefitsEn: ['Priority inside the recommended ordering of the home page.'],
    benefitsVi: ['Ưu tiên trong thứ tự gợi ý ở trang chủ.'],
  },
  {
    key: 'search',
    surface: 'search',
    labelEn: 'Search results',
    labelVi: 'Kết quả tìm kiếm',
    whereEn: 'The stays list on the search page.',
    whereVi: 'Danh sách chỗ ở trên trang tìm kiếm.',
    benefitsEn: ['Priority inside the recommended ordering of the search results.'],
    benefitsVi: ['Ưu tiên trong thứ tự gợi ý của kết quả tìm kiếm.'],
  },
  {
    key: 'destination',
    surface: 'destination',
    labelEn: 'Destination page',
    labelVi: 'Trang điểm đến',
    whereEn: 'The stays area of the destination page.',
    whereVi: 'Khu vực chỗ ở trên trang điểm đến.',
    benefitsEn: ['Priority inside the recommended ordering of the destination page.'],
    benefitsVi: ['Ưu tiên trong thứ tự gợi ý trên trang điểm đến.'],
  },
];

const STAY: PromotionStayOption = {
  stayId: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
  slug: 'test-stay',
  titleEn: 'Test Stay',
  titleVi: 'Chỗ ở thử nghiệm',
  destinationSlug: 'da-nang',
  destinationNameEn: 'Da Nang',
  destinationNameVi: 'Đà Nẵng',
  eligible: true,
  reasons: [],
};

const BLOCKED_STAY: PromotionStayOption = {
  stayId: 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
  slug: 'draft-stay',
  titleEn: 'Draft Stay',
  titleVi: 'Chỗ ở bản nháp',
  destinationSlug: 'ha-noi',
  destinationNameEn: 'Hanoi',
  destinationNameVi: 'Hà Nội',
  eligible: false,
  reasons: ['not_live', 'not_quality'],
};

function campaign(overrides: Partial<StaySponsorshipInfo> = {}): StaySponsorshipInfo {
  return {
    id: 'cccccccc-3333-4333-8333-cccccccccccc',
    stayId: STAY.stayId,
    stayTitleEn: 'Test Stay',
    stayTitleVi: 'Chỗ ở thử nghiệm',
    staySlug: 'test-stay',
    status: 'active',
    source: 'paid',
    placement: 'homepage',
    days: 7,
    priceVnd: 1_400_000,
    scheduledStart: null,
    startsAt: new Date(Date.now() - 86_400_000).toISOString(),
    endsAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    phase: 'running',
    ...overrides,
  };
}

function cardItem(id: string, name: string): StayCardItem {
  return {
    id,
    nameEn: name,
    nameVi: name,
    sponsored: false,
  } as unknown as StayCardItem;
}

function consoleData(overrides: Partial<PromotionConsoleData> = {}): PromotionConsoleData {
  return {
    config: CONFIG,
    placements: PLACEMENTS,
    availability: CONFIG.placements.map((p) => ({
      key: p.key,
      sellable: p.slots > 0,
      reason: p.slots > 0 ? null : ('slots_full' as const),
      slots: p.slots,
      running: 0,
      cityScope: p.cityScope,
      packages: p.packages,
      rotation: p.rotation,
    })),
    stays: [STAY, BLOCKED_STAY],
    campaigns: [],
    doctrineCeiling: 2,
    todayIso: new Date().toISOString().slice(0, 10),
    metrics: {},
    previewCards: { [STAY.stayId]: cardItem(STAY.stayId, 'Test Stay') },
    previewContext: [cardItem('ctx-1', 'Neighbour One'), cardItem('ctx-2', 'Neighbour Two')],
    ...overrides,
  } as PromotionConsoleData;
}

beforeEach(() => {
  mockLocale = 'vi';
  pushMock.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('create campaign view', () => {
  it('lays out the choices and the preview in two columns of about 55/45', () => {
    const { container } = render(<PromotionCreateClient data={consoleData()} />);
    const grid = container.querySelector('.lg\\:grid-cols-\\[minmax\\(0\\,55fr\\)_minmax\\(0\\,45fr\\)\\]');
    expect(grid).toBeTruthy();
    expect(grid?.children).toHaveLength(2);
    expect(container.querySelector('.lg\\:sticky')).toBeTruthy();
  });

  it('states the service, the placements and the periods with config prices', () => {
    const { container, getByTestId } = render(<PromotionCreateClient data={consoleData()} />);
    const text = container.textContent ?? '';
    expect(text).toContain('Tạo chiến dịch quảng bá');
    expect(text).toContain('Chỗ ở được ưu tiên hiển thị tại các vị trí quảng bá trên Stayora.');
    expect(text).toContain('Trang chủ');
    expect(text).toContain('Kết quả tìm kiếm');
    expect(text).toContain('Trang điểm đến');
    expect(text).toContain('Ưu tiên trong thứ tự gợi ý ở trang chủ.');
    expect(text).toContain(formatMoneyFromVnd(1_400_000, 'VND'));
    expect(text).toContain(formatMoneyFromVnd(200_000, 'VND'));
    expect(getByTestId('promotion-total').textContent).toContain(
      formatMoneyFromVnd(1_400_000, 'VND')
    );
    expect(getByTestId('promotion-continue').textContent).toBe('Tiếp tục');
    expect(getByTestId('promotion-start-date')).toBeTruthy();
    // No price is written into the component.
    expect(text).not.toContain('990.000');
    // No promise of a fixed position or of results.
    expect(text).not.toMatch(/đứng đầu|cam kết|tăng \d+%/i);
  });

  it('renders the same flow in English', () => {
    mockLocale = 'en';
    const { container, getByTestId } = render(<PromotionCreateClient data={consoleData()} />);
    expect(container.textContent).toContain('Create a promotion campaign');
    expect(container.textContent).toContain('Search results');
    expect(getByTestId('promotion-continue').textContent).toBe('Continue');
  });

  it('blocks a placement that has no free slot, and says why', () => {
    const { container } = render(<PromotionCreateClient data={consoleData()} />);
    expect(container.textContent).toContain('Đã hết slot quảng cáo.');
    const radios = container.querySelectorAll<HTMLInputElement>(
      'input[name="promotion-placement"]'
    );
    // homepage and search are open; destination has zero slots.
    expect(radios[0].disabled).toBe(false);
    expect(radios[2].disabled).toBe(true);
  });

  it('blocks a placement whose city scope excludes the chosen stay', () => {
    const { container } = render(
      <PromotionCreateClient
        data={consoleData({
          stays: [{ ...STAY, destinationSlug: 'ha-noi', destinationNameVi: 'Hà Nội' }],
        })}
      />
    );
    // The search placement is scoped to Da Nang only.
    expect(container.textContent).toContain('Chỉ mở cho: da-nang.');
  });

  it('blocks a placement the stay already has a campaign on', () => {
    const { container } = render(
      <PromotionCreateClient data={consoleData({ campaigns: [campaign()] })} />
    );
    expect(container.textContent).toContain('Chỗ ở này đã có chiến dịch ở vị trí này.');
  });

  it('shows an empty state with the reason when no stay is eligible', () => {
    const { getByTestId } = render(
      <PromotionCreateClient data={consoleData({ stays: [BLOCKED_STAY] })} />
    );
    expect(getByTestId('promotion-empty').textContent).toContain('Chưa có chỗ ở đủ điều kiện');
    expect(getByTestId('promotion-empty').textContent).toContain('Chưa được duyệt hiển thị.');
  });

  it('says registration is closed while sales are off', () => {
    const { getByTestId } = render(
      <PromotionCreateClient
        data={consoleData({ config: { ...CONFIG, enabled: false } })}
      />
    );
    expect(getByTestId('promotion-closed').textContent).toContain('đang tạm đóng');
    expect(getByTestId('promotion-continue').hasAttribute('disabled')).toBe(true);
  });

  it('sends the chosen stay, placement, period and start date, then opens payment', async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: { body?: string }) => {
        calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
        if (url === '/api/host/promotions') {
          return {
            ok: true,
            json: async () => ({ ok: true, sponsorship: { id: 'order-1' } }),
          } as unknown as Response;
        }
        return {
          ok: true,
          json: async () => ({
            ok: true,
            transaction: { id: 'tx-1', mode: 'sandbox', checkoutUrl: null, qrImageUrl: null },
          }),
        } as unknown as Response;
      })
    );

    const { getByTestId } = render(<PromotionCreateClient data={consoleData()} />);
    fireEvent.change(getByTestId('promotion-start-date'), {
      target: { value: '2026-12-20' },
    });
    fireEvent.click(getByTestId('promotion-continue'));

    await waitFor(() => expect(getByTestId('promotion-checkout')).toBeTruthy());
    expect(calls[0].url).toBe('/api/host/promotions');
    expect(calls[0].body).toEqual({
      stayId: STAY.stayId,
      placement: 'homepage',
      days: 7,
      scheduledStart: '2026-12-20',
    });
    expect(calls[1].url).toBe('/api/payments/checkout');
    expect(calls[1].body).toMatchObject({ purpose: 'stay_sponsorship', sponsorshipId: 'order-1' });
    vi.unstubAllGlobals();
  });

  it('reports a refusal with the reason the API gave', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        json: async () => ({
          ok: false,
          error: { code: 'CONFLICT', message: 'Promotion is open to approved, published stays.' },
        }),
      })) as unknown as typeof fetch
    );
    const { getByTestId } = render(<PromotionCreateClient data={consoleData()} />);
    fireEvent.click(getByTestId('promotion-continue'));
    await waitFor(() =>
      expect(screen.queryAllByText(/approved, published stays/).length).toBeGreaterThan(0)
    );
    vi.unstubAllGlobals();
  });
});

describe('placement preview', () => {
  it('renders the storefront card with the sponsored label and a viewport switch', () => {
    const { getByTestId, container } = render(
      <PromotionPlacementPreview
        placement={PLACEMENTS[0]}
        card={{ ...cardItem(STAY.stayId, 'Test Stay'), sponsored: true }}
        context={[cardItem('ctx-1', 'Neighbour One')]}
      />
    );
    expect(getByTestId('promotion-preview').textContent).toContain(
      'Khu vực chỗ ở nổi bật trên trang chủ.'
    );
    expect(getByTestId('card-sponsored').textContent).toBe('Tài trợ');
    // The advertised card is framed; the organic neighbour is not.
    expect(container.querySelector('.ring-2')).toBeTruthy();
    expect(getByTestId('preview-desktop')).toBeTruthy();
    expect(getByTestId('preview-mobile')).toBeTruthy();
    expect(container.textContent).toContain('Vị trí quảng cáo của bạn');
    expect(container.textContent).toContain('Kết quả tự nhiên');
    // Rotation is stated, so nobody reads the frame as a fixed position.
    expect(container.textContent).toContain('luân phiên');
  });

  it('switches the frame to the phone width', () => {
    const { getByTestId, container } = render(
      <PromotionPlacementPreview
        placement={PLACEMENTS[1]}
        card={{ ...cardItem(STAY.stayId, 'Test Stay'), sponsored: true }}
        context={[cardItem('ctx-1', 'Neighbour One')]}
      />
    );
    expect(container.querySelector('.w-\\[384px\\]')).toBeTruthy();
    fireEvent.click(getByTestId('preview-mobile'));
    expect(container.querySelector('.w-\\[168px\\]')).toBeTruthy();
    expect(container.querySelector('.w-\\[384px\\]')).toBeNull();
  });

  it('asks for a stay when there is nothing to preview', () => {
    const { getByTestId } = render(
      <PromotionPlacementPreview placement={PLACEMENTS[0]} card={null} context={[]} />
    );
    expect(getByTestId('promotion-preview').textContent).toContain(
      'Chọn một chỗ ở đã được duyệt để xem trước.'
    );
  });
});

describe('overview view', () => {
  it('shows only recorded measurements and declares the rest', () => {
    const { getByTestId, container } = render(
      <PromotionOverviewClient
        data={consoleData({
          campaigns: [campaign()],
          metrics: { 'cccccccc-3333-4333-8333-cccccccccccc': { stayViews: 12, bookings: 2 } },
        })}
      />
    );
    expect(container.textContent).toContain('Quảng bá chỗ ở');
    expect(getByTestId('promotion-kpis').textContent).toContain('12');
    expect(getByTestId('promotion-kpis').textContent).toContain('Lượt xem trang chi tiết');
    expect(getByTestId('unmeasured-impressions').textContent).toBe('Chưa ghi nhận');
    expect(getByTestId('unmeasured-ctr').textContent).toBe('Chưa ghi nhận');
    expect(getByTestId('unmeasured-websiteClicks').textContent).toBe('Chưa ghi nhận');
    expect(container.textContent).toContain('Không có số liệu nào được ước lượng.');
    expect(getByTestId('promotion-active-summary').textContent).toContain('Chỗ ở thử nghiệm');
  });

  it('filters campaigns by the chosen period', () => {
    const old = campaign({
      id: 'old-1',
      createdAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
      phase: 'ended',
      status: 'active',
      startsAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
      endsAt: new Date(Date.now() - 33 * 86_400_000).toISOString(),
    });
    const { getByTestId } = render(
      <PromotionOverviewClient
        data={consoleData({
          campaigns: [campaign(), old],
          metrics: {
            'cccccccc-3333-4333-8333-cccccccccccc': { stayViews: 12, bookings: 2 },
            'old-1': { stayViews: 100, bookings: 9 },
          },
        })}
      />
    );
    // 30 days: only the recent campaign counts.
    expect(getByTestId('promotion-kpis').textContent).toContain('12');
    expect(getByTestId('promotion-kpis').textContent).not.toContain('100');
    fireEvent.click(getByTestId('range-all'));
    expect(getByTestId('promotion-kpis').textContent).toContain('112');
  });

  it('has an empty state before the first campaign', () => {
    const { getByTestId } = render(<PromotionOverviewClient data={consoleData()} />);
    expect(getByTestId('promotion-active-summary').textContent).toContain(
      'Bạn chưa có chiến dịch nào đang chạy.'
    );
  });
});

describe('campaign management views', () => {
  it('lists running and scheduled campaigns with placement, window, cost and status', () => {
    const scheduled = campaign({
      id: 'sched-1',
      phase: 'scheduled',
      scheduledStart: '2026-12-20',
      startsAt: '2026-12-20T00:00:00.000Z',
      endsAt: '2026-12-27T00:00:00.000Z',
      placement: 'search',
      days: 14,
      priceVnd: 2_800_000,
    });
    const { container, getByTestId } = render(
      <PromotionCampaignsClient
        data={consoleData({
          campaigns: [campaign(), scheduled],
          metrics: {
            'cccccccc-3333-4333-8333-cccccccccccc': { stayViews: 12, bookings: 2 },
            'sched-1': { stayViews: 0, bookings: 0 },
          },
        })}
        mode="active"
      />
    );
    const table = getByTestId('campaigns-table');
    expect(container.textContent).toContain('Chiến dịch đang hoạt động');
    expect(table.textContent).toContain('Trang chủ');
    expect(table.textContent).toContain('Kết quả tìm kiếm');
    expect(table.textContent).toContain('Đang chạy');
    expect(table.textContent).toContain('Đã lên lịch');
    expect(table.textContent).toContain(formatMoneyFromVnd(2_800_000, 'VND'));
    expect(table.textContent).toContain('12');
  });

  it('lists ended and cancelled campaigns in the history view', () => {
    const ended = campaign({
      id: 'ended-1',
      phase: 'ended',
      source: 'granted',
      priceVnd: 0,
      startsAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      endsAt: new Date(Date.now() - 23 * 86_400_000).toISOString(),
    });
    const cancelled = campaign({ id: 'can-1', phase: 'cancelled', status: 'cancelled' });
    const { getByTestId, container } = render(
      <PromotionCampaignsClient
        data={consoleData({ campaigns: [ended, cancelled] })}
        mode="history"
      />
    );
    expect(getByTestId('campaigns-table').textContent).toContain('Đã kết thúc');
    expect(getByTestId('campaigns-table').textContent).toContain('Đã hủy');
    expect(getByTestId('campaigns-table').textContent).toContain('Được cấp');
    expect(container.textContent).toContain('Chỉ số chưa ghi nhận');
  });

  it('has an empty state per view', () => {
    const active = render(<PromotionCampaignsClient data={consoleData()} mode="active" />);
    expect(active.getByTestId('campaigns-empty').textContent).toContain(
      'Không có chiến dịch nào đang chạy'
    );
    active.unmount();
    const history = render(<PromotionCampaignsClient data={consoleData()} mode="history" />);
    expect(history.getByTestId('campaigns-empty').textContent).toContain(
      'Chưa có chiến dịch nào kết thúc.'
    );
  });
});
