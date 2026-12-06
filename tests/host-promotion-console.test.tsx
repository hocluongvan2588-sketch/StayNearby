// @vitest-environment jsdom
/**
 * Promotion console for hosts (DOM-level). Owner review 2026-12-06 moved
 * promotion out of the listing editor and into a console service, and set the
 * copy contract: what the service is, what it never promises, and that prices
 * arrive from platform settings. These tests pin that contract because no
 * browser is available in this sandbox to screenshot it.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostPromotionClient } from '@/components/host/HostPromotionClient';
import { formatMoneyFromVnd } from '@/lib/i18n';
import type {
  PromotionConfig,
  PromotionEligibility,
  StaySponsorshipInfo,
} from '@/modules/sponsorships';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: unknown; children: React.ReactNode }) => (
    <a href={typeof href === 'string' ? href : '#'} {...rest}>
      {children}
    </a>
  ),
}));

let mockLocale: 'vi' | 'en' = 'vi';
vi.mock('@/components/PreferencesProvider', () => ({
  usePreferences: () => ({
    locale: mockLocale,
    formatMoney: (vnd: number) => formatMoneyFromVnd(vnd, 'VND'),
  }),
}));

afterEach(() => {
  cleanup();
  mockLocale = 'vi';
});

// Deliberately not the production prices: the console must render whatever the
// platform settings say, never a number baked into the component.
const CONFIG: PromotionConfig = {
  enabled: true,
  packages: [
    { days: 7, priceVnd: 1_400_000 },
    { days: 21, priceVnd: 3_360_000 },
  ],
};

const ELIGIBLE: PromotionEligibility = {
  stayId: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
  slug: 'test-stay',
  titleEn: 'Test Stay',
  titleVi: 'Chỗ ở thử nghiệm',
  eligible: true,
  reasons: [],
};

const INELIGIBLE: PromotionEligibility = {
  stayId: 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
  slug: 'draft-stay',
  titleEn: 'Draft Stay',
  titleVi: 'Chỗ ở bản nháp',
  eligible: false,
  reasons: ['not_live', 'not_quality'],
};

const ACTIVE: StaySponsorshipInfo = {
  id: 'cccccccc-3333-4333-8333-cccccccccccc',
  stayId: ELIGIBLE.stayId,
  stayTitleEn: 'Test Stay',
  stayTitleVi: 'Chỗ ở thử nghiệm',
  status: 'active',
  source: 'paid',
  days: 7,
  priceVnd: 1_400_000,
  startsAt: '2026-12-06T00:00:00.000Z',
  endsAt: '2026-12-13T00:00:00.000Z',
  createdAt: '2026-12-06T00:00:00.000Z',
};

function renderConsole(opts?: {
  locale?: 'vi' | 'en';
  config?: PromotionConfig;
  eligibility?: PromotionEligibility[];
  campaigns?: StaySponsorshipInfo[];
}) {
  mockLocale = opts?.locale ?? 'vi';
  return render(
    <HostPromotionClient
      initialEligibility={opts?.eligibility ?? [ELIGIBLE, INELIGIBLE]}
      initialConfig={opts?.config ?? CONFIG}
      initialCampaigns={opts?.campaigns ?? []}
    />
  );
}

describe('host promotion console', () => {
  it('is titled as a promotion service and states the service without promises', () => {
    const { container, getByTestId } = renderConsole();
    expect(container.textContent).toContain('Quảng bá chỗ ở');
    expect(container.textContent).toContain(
      'Chỗ ở được ưu tiên hiển thị tại các vị trí quảng bá trên Stayora.'
    );
    expect(container.textContent).toContain('Tài trợ');
    // No guarantee of a top position, no promised views, bookings or revenue.
    expect(container.textContent).not.toMatch(/đứng đầu/i);
    expect(container.textContent).not.toMatch(/cam kết/i);
    expect(container.textContent).not.toMatch(/tăng \d+%|gấp \d+ lần/i);
    expect(getByTestId('promotion-register-button').textContent).toBe('Đăng ký quảng bá');
  });

  it('renders the same contract in English', () => {
    const { container } = renderConsole({ locale: 'en' });
    expect(container.textContent).toContain('Promote your property');
    expect(container.textContent).toContain('Sponsored');
    expect(container.textContent).toContain('Register promotion');
    expect(container.textContent).not.toMatch(/top position|guarantee/i);
  });

  it('takes periods and prices from the supplied config, with a per-day average and a total', () => {
    const { container, getByTestId } = renderConsole();
    const text = container.textContent ?? '';
    expect(text).toContain('7 ngày');
    expect(text).toContain('21 ngày');
    expect(text).toContain(formatMoneyFromVnd(1_400_000, 'VND'));
    expect(text).toContain(formatMoneyFromVnd(3_360_000, 'VND'));
    expect(text).toContain(formatMoneyFromVnd(200_000, 'VND'));
    expect(text).toContain(formatMoneyFromVnd(160_000, 'VND'));
    expect(getByTestId('promotion-total').textContent).toContain(
      formatMoneyFromVnd(1_400_000, 'VND')
    );
    // No price lives in the component: the production 7-day price is absent.
    expect(text).not.toContain('990.000');
  });

  it('lists stays that cannot register yet, with the reason', () => {
    const { getByTestId } = renderConsole();
    expect(getByTestId('promotion-ineligible').textContent).toContain('Chỗ ở bản nháp');
    expect(getByTestId('promotion-ineligible').textContent).toContain('Chưa được duyệt hiển thị');
  });

  it('says registration is closed and disables the button while sales are off', () => {
    const { getByTestId } = renderConsole({ config: { ...CONFIG, enabled: false } });
    expect(getByTestId('promotion-closed')).toBeTruthy();
    expect(getByTestId('promotion-register-button').hasAttribute('disabled')).toBe(true);
  });

  it('shows the running campaign and the history when data exists', () => {
    const { getByTestId } = renderConsole({ campaigns: [ACTIVE] });
    expect(getByTestId('promotion-current').textContent).toContain('Chỗ ở thử nghiệm');
    expect(getByTestId('promotion-current').textContent).toContain('7');
    expect(getByTestId('promotion-history').textContent).toContain('Đang chạy');
    expect(getByTestId('promotion-history').textContent).toContain(
      formatMoneyFromVnd(1_400_000, 'VND')
    );
  });

  it('marks a granted campaign as free rather than showing a price', () => {
    const { getByTestId } = renderConsole({
      campaigns: [{ ...ACTIVE, source: 'granted', priceVnd: 0 }],
    });
    expect(getByTestId('promotion-history').textContent).toContain('Được cấp');
    expect(getByTestId('promotion-current').textContent).toContain('Được cấp');
  });
});
