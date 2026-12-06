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
import type {
  PromotionConsoleData,
  PromotionPreviewData,
} from '@/modules/promotion-console';
import type { CampaignMetrics } from '@/modules/sponsorships';
import type { PlacementAdvertising, ReportRange } from '@/modules/ad-events';
import type { DeliveryAlert } from '@/modules/promotion-integrity';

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
  StayCard: ({ stay }: { stay: StayCardItem }) => (
    <div
      data-testid="stay-card"
      data-stay={stay.id}
      data-ready={stay.isReadyNow ? '1' : '0'}
      data-sponsored={stay.sponsored ? '1' : '0'}
    >
      {mockLocale === 'vi' ? stay.titleVi : stay.titleEn}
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
      maxPerHost: 1,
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
      maxPerHost: 1,
      rotation: 'daily' as const,
      cityScope: ['da-nang'] as string[],
      packages: [{ days: 14, priceVnd: 2_800_000 }],
    },
    {
      key: 'destination' as const,
      enabled: true,
      slots: 0,
      maxPerHost: 1,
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
  reasons: ['not_live', 'not_complete'],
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

function cardItem(id: string, title: string, overrides: Partial<StayCardItem> = {}): StayCardItem {
  return {
    id,
    slug: id,
    titleEn: title,
    titleVi: title,
    isReadyNow: false,
    sponsored: false,
    ...overrides,
  } as unknown as StayCardItem;
}

/** A surface snapshot as the storefront really returns it: real listings, in
 * the surface's own order, with the count line it prints. */
function previewData(overrides: Partial<PromotionPreviewData> = {}): PromotionPreviewData {
  const own = cardItem(STAY.stayId, 'Test Stay');
  // One listing that can host tonight ranks above the sponsored tier; one that
  // cannot ranks below it.
  const neighbours = [
    cardItem('ctx-1', 'Neighbour One', { isReadyNow: true }),
    cardItem('ctx-2', 'Neighbour Two'),
  ];
  const list = [...neighbours, own];
  return {
    cards: { [STAY.stayId]: own },
    home: { list, total: list.length },
    hero: { checkInLabelVi: '13 thg 12', checkInLabelEn: '13 Dec', nights: 14 },
    search: {
      list,
      total: list.length,
      checkIn: '2026-12-13',
      checkInLabelVi: '13 thg 12',
      checkInLabelEn: '13 Dec 2026',
      nights: 30,
    },
    destinations: {
      'da-nang': {
        list,
        total: list.length,
        checkIn: '2026-12-13',
        checkInLabelVi: '13 thg 12',
        checkInLabelEn: '13 Dec 2026',
        nights: 7,
      },
    },
    ...overrides,
  };
}

/** A measured campaign, with the advertising numbers the tracker recorded. */
function metrics(overrides: Partial<CampaignMetrics> = {}): CampaignMetrics {
  return {
    stayViews: 0,
    bookings: 0,
    impressions: 0,
    adClicks: 0,
    websiteClicks: 0,
    attributedStayViews: 0,
    organicStayViews: 0,
    ctrPct: null,
    measured: true,
    ...overrides,
  };
}

/** Advertising totals per placement, as the server reports them for a period. */
function advertising(
  overrides: Partial<Record<'homepage' | 'search' | 'destination', Partial<PlacementAdvertising>>> = {}
): Record<ReportRange, PlacementAdvertising[]> {
  const row = (
    placement: 'homepage' | 'search' | 'destination',
    patch: Partial<PlacementAdvertising> = {}
  ): PlacementAdvertising => ({
    placement,
    impressions: 0,
    adClicks: 0,
    websiteClicks: 0,
    attributedStayViews: 0,
    ctrPct: null,
    measuredFromIso: new Date().toISOString(),
    fullyMeasured: true,
    campaigns: 0,
    spendVnd: 0,
    ...patch,
  });
  const build = (): PlacementAdvertising[] => [
    row('homepage', overrides.homepage),
    row('search', overrides.search),
    row('destination', overrides.destination),
  ];
  return { '7d': build(), '30d': build(), '90d': build(), all: build() };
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
      maxPerHost: p.maxPerHost,
      hostRunning: 0,
      cityScope: p.cityScope,
      packages: p.packages,
      rotation: p.rotation,
    })),
    stays: [STAY, BLOCKED_STAY],
    campaigns: [],
    doctrineCeiling: 2,
    todayIso: new Date().toISOString().slice(0, 10),
    metrics: {},
    advertising: advertising(),
    deliveryAlerts: [],
    preview: previewData(),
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
    expect(text).toContain('Chọn chỗ ở, vị trí và thời hạn.');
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
  it('models the home surface with the promoted listing where it really ranks', () => {
    const { getByTestId, container } = render(
      <PromotionPlacementPreview placement={PLACEMENTS[0]} stay={STAY} preview={previewData()} />
    );
    expect(getByTestId('promotion-preview').textContent).toContain(
      'Khu vực chỗ ở nổi bật trên trang chủ.'
    );
    expect(getByTestId('surface-homepage')).toBeTruthy();
    // The card guests see, with the label a running campaign carries.
    expect(getByTestId('card-sponsored').textContent).toBe('Tài trợ');
    // Ready-to-host listings keep their tier; the sponsored card heads its own.
    const order = [...container.querySelectorAll('[data-testid="stay-card"]')].map((node) =>
      node.getAttribute('data-stay')
    );
    expect(order).toEqual(['ctx-1', STAY.stayId, 'ctx-2']);
    // The frame marks one card only, and it lives in the model, not the card.
    expect(container.querySelectorAll('.ring-2')).toHaveLength(1);
    expect(container.textContent).toContain('Vị trí quảng cáo của bạn');
    // Rotation is stated, so nobody reads the frame as a fixed position.
    expect(container.textContent).toContain('luân phiên');
    // The model is a picture: nothing inside it is clickable.
    expect((getByTestId('surface-homepage').firstElementChild as HTMLElement).style.pointerEvents)
      .toBe('none');
  });

  it('draws the model at the real page width and switches to the phone width', () => {
    const { getByTestId } = render(
      <PromotionPlacementPreview placement={PLACEMENTS[0]} stay={STAY} preview={previewData()} />
    );
    const inner = () => getByTestId('surface-homepage').firstElementChild as HTMLElement;
    expect(inner().style.width).toBe('1280px');
    fireEvent.click(getByTestId('preview-mobile'));
    expect(inner().style.width).toBe('390px');
  });

  it('opens on the phone model when the preview column is a phone width', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(max-width: 1023px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      const { getByTestId } = render(
        <PromotionPlacementPreview placement={PLACEMENTS[0]} stay={STAY} preview={previewData()} />
      );
      const inner = () => getByTestId('surface-homepage').firstElementChild as HTMLElement;
      expect(inner().style.width).toBe('390px');
      // A deliberate choice wins over the automatic default.
      fireEvent.click(getByTestId('preview-desktop'));
      expect(inner().style.width).toBe('1280px');
    } finally {
      window.matchMedia = original;
    }
  });

  it('models the search results surface with its own count line', () => {
    const { getByTestId, container } = render(
      <PromotionPlacementPreview placement={PLACEMENTS[1]} stay={STAY} preview={previewData()} />
    );
    expect(getByTestId('surface-search')).toBeTruthy();
    expect(container.textContent).toContain('3 chỗ ở sẵn sàng cho 30 đêm');
    // The desktop results grid keeps the filter sidebar of the real page.
    expect(container.textContent).toContain('Bộ lọc chỗ ở');
  });

  it('models the destination page of the chosen listing’s city', () => {
    const { getByTestId, container } = render(
      <PromotionPlacementPreview placement={PLACEMENTS[2]} stay={STAY} preview={previewData()} />
    );
    expect(getByTestId('surface-destination')).toBeTruthy();
    expect(container.textContent).toContain('Chỗ ở tại Đà Nẵng');
    // A destination page browses the week tier, not the month tier.
    expect(container.textContent).toContain('3 chỗ ở sẵn sàng cho 7 đêm');
  });

  it('fills the cells the catalogue cannot fill with neutral skeletons', () => {
    const own = cardItem(STAY.stayId, 'Test Stay');
    const { container } = render(
      <PromotionPlacementPreview
        placement={PLACEMENTS[0]}
        stay={STAY}
        preview={previewData({ home: { list: [own], total: 1 } })}
      />
    );
    // One real listing, so the other rail cells stay empty rather than invented.
    expect(container.querySelectorAll('[data-testid="stay-card"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-testid="preview-skeleton"]')).toHaveLength(3);
  });

  it('scrolls the model to the position and says how many results rank ahead', () => {
    const own = cardItem(STAY.stayId, 'Test Stay');
    const ahead = ['a', 'b', 'c', 'd'].map((id) =>
      cardItem(id, `Ready ${id}`, { isReadyNow: true })
    );
    const { container } = render(
      <PromotionPlacementPreview
        placement={PLACEMENTS[0]}
        stay={STAY}
        preview={previewData({ home: { list: [...ahead, own], total: 5 } })}
      />
    );
    const shown = [...container.querySelectorAll('[data-testid="stay-card"]')].map((node) =>
      node.getAttribute('data-stay')
    );
    // The desktop rail shows four cells, so the model scrolls to the last one.
    expect(shown).toEqual(['b', 'c', 'd', STAY.stayId]);
    expect(container.textContent).toContain('4 kết quả tự nhiên xếp trước đó');
  });

  it('asks for a stay when there is nothing to preview', () => {
    const { getByTestId, queryByTestId } = render(
      <PromotionPlacementPreview placement={PLACEMENTS[0]} stay={null} preview={previewData()} />
    );
    expect(getByTestId('promotion-preview').textContent).toContain(
      'Chọn một chỗ ở đã được duyệt để xem trước.'
    );
    expect(queryByTestId('surface-homepage')).toBeNull();
  });
});

describe('create flow layout', () => {
  it('gives every placement a wireframe of its own layout next to the radio', () => {
    const { getByTestId, container } = render(<PromotionCreateClient data={consoleData()} />);
    for (const key of ['homepage', 'search', 'destination']) {
      const option = getByTestId(`placement-option-${key}`);
      expect(option.querySelector('input[name="promotion-placement"]')).toBeTruthy();
      // The thumbnail is a drawn layout, not a stock image or a decorative icon.
      expect(option.querySelector('img')).toBeNull();
      expect(option.querySelector('svg[aria-hidden="true"], svg')).toBeNull();
      expect(option.querySelectorAll('span span').length).toBeGreaterThan(2);
    }
    // The chosen option carries the brand colour, the others do not.
    expect(getByTestId('placement-option-homepage').className).toContain('border-[#164E3F]');
    expect(getByTestId('placement-option-search').className).not.toContain('border-[#164E3F]');
    expect(container.querySelectorAll('input.accent-\\[\\#164E3F\\]').length).toBeGreaterThan(3);
  });

  it('bounds the start date with the server date, not the browser clock', () => {
    const { getByTestId } = render(
      <PromotionCreateClient data={consoleData({ todayIso: '2026-12-06' })} />
    );
    const input = getByTestId('promotion-start-date');
    expect(input.getAttribute('min')).toBe('2026-12-06');
    expect(input.getAttribute('max')).toBe('2027-03-06');
  });

  it('collapses the listings that cannot register into one count line', () => {
    const { getByTestId, queryByTestId } = render(<PromotionCreateClient data={consoleData()} />);
    expect(getByTestId('promotion-ineligible-toggle').textContent).toContain(
      '1 chỗ ở chưa đủ điều kiện quảng bá'
    );
    // The reasons stay out of the form until the host asks for them.
    expect(queryByTestId('promotion-ineligible-list')).toBeNull();
    expect(getByTestId('promotion-ineligible').textContent).not.toContain(
      'Chưa khai báo diện tích'
    );

    fireEvent.click(getByTestId('promotion-ineligible-toggle'));
    const list = getByTestId('promotion-ineligible-list');
    expect(list.textContent).toContain('Chỗ ở bản nháp');
    expect(list.textContent).toContain('Chưa được duyệt hiển thị.');
    expect(list.textContent).toContain('Chưa khai báo diện tích và chi phí sinh hoạt.');
    expect(list.querySelector('a')?.getAttribute('href')).toBe(`/host/listings/${BLOCKED_STAY.stayId}`);
  });

  it('names the period it is charging for next to the total', () => {
    const { getByTestId } = render(<PromotionCreateClient data={consoleData()} />);
    expect(getByTestId('promotion-total').textContent).toContain(
      formatMoneyFromVnd(1_400_000, 'VND')
    );
    expect(getByTestId('promotion-total').parentElement?.textContent).toContain('Trang chủ');
    expect(getByTestId('promotion-total').parentElement?.textContent).toContain('7 ngày');
  });
});

describe('overview view', () => {
  it('reports the advertising it really measured, per placement and period', () => {
    const { getByTestId, container } = render(
      <PromotionOverviewClient
        data={consoleData({
          campaigns: [campaign()],
          metrics: {
            'cccccccc-3333-4333-8333-cccccccccccc': metrics({
              stayViews: 12,
              bookings: 2,
              organicStayViews: 9,
              attributedStayViews: 3,
            }),
          },
          advertising: advertising({
            homepage: {
              impressions: 400,
              adClicks: 12,
              ctrPct: 3,
              websiteClicks: 4,
              attributedStayViews: 3,
              campaigns: 1,
              spendVnd: 1_400_000,
            },
          }),
        })}
      />
    );
    expect(container.textContent).toContain('Quảng bá chỗ ở');
    const kpis = getByTestId('promotion-kpis');
    expect(kpis.textContent).toContain('400');
    expect(kpis.textContent).toContain('12');
    expect(kpis.textContent).toContain('Tỷ lệ nhấp 3%');
    expect(kpis.textContent).toContain('Lượt xem trang chi tiết');
    // The impression rule is stated next to the number it explains.
    expect(kpis.textContent).toContain('thực sự hiện ra trên màn hình của khách');
    // A booking in the window is still not called an advertising result.
    expect(kpis.textContent).toContain('không phải đơn do quảng cáo tạo ra');
    // Internal traffic, the host's own preview included, is declared out.
    expect(getByTestId('measurement-basis').textContent).toContain('bản xem trước');
    // Per-placement numbers, and the organic pair that keeps them honest.
    expect(getByTestId('placement-row-homepage').textContent).toContain('400');
    expect(getByTestId('placement-row-search').textContent).toContain('0');
    expect(getByTestId('promotion-active-summary').textContent).toContain('Chỗ ở thử nghiệm');
  });

  it('says a period it could not measure instead of printing zero', () => {
    // A period that reaches back before measurement began: the counts cover
    // the measured part only, and the screen says where they start.
    const partial = advertising();
    for (const range of Object.keys(partial) as ReportRange[]) {
      partial[range] = partial[range].map((row) => ({
        ...row,
        fullyMeasured: false,
        measuredFromIso: '2026-12-06T00:00:00.000Z',
      }));
    }
    const { getByTestId, queryByTestId, container } = render(
      <PromotionOverviewClient
        data={consoleData({
          campaigns: [campaign()],
          metrics: {
            'cccccccc-3333-4333-8333-cccccccccccc': metrics({
              stayViews: 12,
              bookings: 2,
              impressions: null,
              adClicks: null,
              websiteClicks: null,
              attributedStayViews: null,
              ctrPct: null,
              measured: false,
            }),
          },
          advertising: partial,
        })}
      />
    );
    // The totals are still real counts; what changes is that the period is
    // declared partial instead of reading as a quiet one.
    expect(getByTestId('metric-impressions').textContent).toContain('0');
    expect(getByTestId('measurement-partial').textContent).toContain(
      'trước thời điểm hệ thống đo quảng cáo'
    );
    // CTR with no impression behind it is not a percentage anybody measured.
    expect(getByTestId('metric-clicks').textContent).toContain(
      'Chưa có lượt hiển thị nào được ghi nhận'
    );
    expect(queryByTestId('measurement-partial')).toBeTruthy();
    expect(container.textContent).not.toContain('undefined');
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
            'cccccccc-3333-4333-8333-cccccccccccc': metrics({ stayViews: 12, bookings: 2 }),
            'old-1': metrics({ stayViews: 100, bookings: 9, measured: false, impressions: null }),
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

  it('tells the host a campaign cannot be delivered, and that nothing changed by itself', () => {
    const alert: DeliveryAlert = {
      id: 'alert-1',
      sponsorshipId: 'cccccccc-3333-4333-8333-cccccccccccc',
      cause: 'host_stopped_showing',
      detailEn: 'Listing status "paused".',
      detailVi: 'Trạng thái chỗ ở "paused".',
      stayStatus: 'paused',
      placement: 'search',
      rooms: 1,
      listedPackages: 2,
      occurrences: 3,
      firstSeenAt: '2026-12-01T02:40:00.000Z',
      lastSeenAt: '2026-12-03T02:40:00.000Z',
      hostNotifiedAt: '2026-12-01T02:41:00.000Z',
      adminNotifiedAt: '2026-12-01T02:41:00.000Z',
    };
    const { getByTestId } = render(
      <PromotionOverviewClient data={consoleData({ deliveryAlerts: [alert] })} />
    );
    const panel = getByTestId('delivery-alerts');
    expect(panel.textContent).toContain('đang không hiển thị');
    // The cause is said in the host's own words, with the fact observed.
    expect(getByTestId('delivery-alert-host_stopped_showing').textContent).toContain(
      'không còn được đăng'
    );
    expect(panel.textContent).toContain('paused');
    expect(panel.textContent).toContain('Ghi nhận 3 lần');
    // The part a host worries about most: the platform did not act on its own.
    expect(panel.textContent).toContain('không tự động tạm dừng');
    expect(panel.textContent).toContain('không tự hoàn tiền');

    // No alert, no panel: a host who is being delivered to sees nothing alarming.
    cleanup();
    const quiet = render(<PromotionOverviewClient data={consoleData()} />);
    expect(quiet.queryByTestId('delivery-alerts')).toBeNull();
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
            'cccccccc-3333-4333-8333-cccccccccccc': metrics({
              stayViews: 12,
              bookings: 2,
              impressions: 400,
              adClicks: 12,
              ctrPct: 3,
              websiteClicks: 4,
              attributedStayViews: 3,
              organicStayViews: 9,
            }),
            'sched-1': metrics({}),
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
    // The measured effect of the running campaign, column by column.
    expect(table.textContent).toContain('400');
    expect(table.textContent).toContain('3%');
    expect(table.textContent).toContain('Hiển thị');
    expect(table.textContent).toContain('Xem tự nhiên');
    // A campaign that has not started has no measurement yet, and says so.
    expect(container.textContent).toContain('Chưa ghi nhận');
    expect(container.textContent).toContain('thẻ tài trợ thực sự hiện ra');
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
