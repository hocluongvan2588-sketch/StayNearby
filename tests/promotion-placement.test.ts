/**
 * Promotion placement — what the storefront shows (owner reviews 2026-12-06).
 *
 * DOM tests are not useful here: the placement is a ranking decision made in
 * SQL and a label on the storefront card. These assertions pin the copy and
 * the structure of the module instead:
 *  - promotion is a module of the host console, never a step of the listing
 *    editor, and it is one navigation item with four views;
 *  - the guest-facing label is the honest one ("Tài trợ" / "Sponsored"), not a
 *    badge with invented numbers;
 *  - the placement preview reuses the storefront card and never an iframe of
 *    the live site;
 *  - no screen promises a fixed position or an outcome, because concurrent
 *    campaigns rotate and the platform records neither impressions nor clicks
 *    on the host's own website.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, ensureDbReady } from '@/lib/db';

let tempDir: string;

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'stayora-placement-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.DATABASE_URL = '';
  await closeDb();
  await ensureDbReady();
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('promotion placement — module structure', () => {
  const HOST_EDITOR_PAGES = [
    'src/app/host/listings/create/page.tsx',
    'src/app/host/listings/[id]/page.tsx',
    'src/components/host/HostListingEditorClient.tsx',
    'src/components/host/HostListingsClient.tsx',
  ];

  it('stays out of listing creation and editing', () => {
    for (const file of HOST_EDITOR_PAGES) {
      const source = read(file);
      expect(source).not.toMatch(/sponsorship|sponsorships|promotion/i);
      expect(source).not.toMatch(/Quảng bá/i);
    }
    // The listing forms no longer carry any promotion field.
    expect(read('src/modules/host.ts')).not.toMatch(/sponsorship/i);
  });

  it('is one console item with four views', () => {
    const shell = read('src/components/host/HostShell.tsx');
    // One nav entry, treated like every other console item: it appears in the
    // desktop rail and in the mobile tools grid, and nowhere else.
    expect(shell.match(/Quảng bá/g)).toHaveLength(shell.match(/Hiệu quả/g)?.length ?? 0);
    expect(shell.match(/\/host\/promotion/g)).toHaveLength(
      shell.match(/\/host\/insights/g)?.length ?? 0
    );
    // The shell links to the module root only; the four views are reached from
    // inside the module.
    expect(shell).not.toMatch(/\/host\/promotion\/(new|campaigns|history)/);
    // A sub-route keeps the module highlighted (isActive matches by prefix).
    expect(shell).toContain("pathname.startsWith(`${href}/`)");

    const layout = read('src/app/host/promotion/layout.tsx');
    expect(layout).toContain('PromotionTabs');
    const tabs = read('src/components/host/promotion/PromotionTabs.tsx');
    expect(tabs).toContain("href: '/host/promotion'");
    expect(tabs).toContain("href: '/host/promotion/new'");
    expect(tabs).toContain("href: '/host/promotion/campaigns'");
    expect(tabs).toContain("href: '/host/promotion/history'");
    expect(tabs).toContain("'Tổng quan'");
    expect(tabs).toContain("'Tạo chiến dịch'");
    expect(tabs).toContain("'Đang hoạt động'");
    expect(tabs).toContain("'Lịch sử'");
  });

  it('routes each view through the promotion module, never a parallel engine', () => {
    const pages = [
      'src/app/host/promotion/page.tsx',
      'src/app/host/promotion/new/page.tsx',
      'src/app/host/promotion/campaigns/page.tsx',
      'src/app/host/promotion/history/page.tsx',
    ];
    for (const file of pages) {
      const source = read(file);
      expect(source).toContain('getPromotionConsoleData');
      expect(source).toContain("getCurrentUser");
    }
    expect(read('src/modules/promotion-console.ts')).toContain("from '@/modules/sponsorships'");
    expect(read('src/modules/promotion-console.ts')).toContain('searchStays');
  });
});

describe('promotion placement — guest-facing label', () => {
  it('says Tài trợ / Sponsored in Vietnamese and in English', () => {
    const card = read('src/components/StayCard.tsx');
    expect(card).toContain('Tài trợ');
    expect(card).toContain('Sponsored');
    expect(card).toContain('sponsored');
  });

  it('sits with the card’s other overlay chips and carries no invented number', () => {
    const card = read('src/components/StayCard.tsx');
    // The label lives in the same top-left stack as the measured chips (Wi-Fi,
    // a real discount), so it reads as part of the card family, not a badge.
    expect(card).toContain('stay.sponsored && (');
    expect(card).toContain('sponsored-chip');
    expect(card).not.toContain('animate-pulse');
    expect(card).not.toMatch(/sponsored.*(🔥|views|impressions|\d)/i);
  });

  it('reads the sponsored flag from the placement that is being shown', () => {
    const catalog = read('src/modules/catalog.ts');
    // The flag only applies on an advertising surface, and only to a campaign
    // that has started and belongs to that placement's city scope.
    expect(catalog).toContain("ss.placement = $1");
    expect(catalog).toContain('ss.starts_at <= NOW()');
    expect(catalog).toContain('ss.city_scope');
    // Rotation: concurrent campaigns are ordered by a key that changes with
    // the configured interval, so no fixed position is sold.
    expect(catalog).toContain('sponsored_rotation');
    expect(catalog).toContain('md5(');
    expect(catalog).toContain('sponsoredRotation');
    const surfaces = ['src/app/page.tsx', 'src/app/stays/page.tsx', 'src/app/destinations/[slug]/page.tsx'];
    for (const file of surfaces) {
      expect(read(file)).toMatch(/surface:\s*'(homepage|search|destination)'/);
    }
  });
});

describe('promotion placement — preview instead of description', () => {
  const preview = read('src/components/host/promotion/PromotionPlacementPreview.tsx');
  const mock = read('src/components/host/promotion/StorefrontMock.tsx');
  const model = read('src/components/host/promotion/preview-model.ts');

  it('models the surface with the real storefront card, not an iframe', () => {
    expect(mock).toContain("from '@/components/StayCard'");
    expect(mock).toContain('<StayCard');
    for (const source of [preview, mock, model]) {
      expect(source).not.toContain('<iframe');
    }
    // The frame marks the advertising position and the whole model is inert,
    // so nothing in the preview can be clicked by mistake.
    expect(mock).toContain('ring-2');
    expect(mock).toContain("pointerEvents: 'none'");
    expect(mock).toContain('aria-hidden');
  });

  it('draws the three surfaces at the widths the storefront really uses', () => {
    expect(model).toContain('desktop: 1280');
    expect(model).toContain('mobile: 390');
    // The rail and the results grid keep the storefront's own cell widths.
    expect(mock).toContain('w-[23%]');
    expect(mock).toContain('w-[44%]');
    expect(mock).toContain('grid-cols-3');
    expect(mock).toContain('grid-cols-2');
    expect(mock).toContain('grid-cols-[260px_1fr]');
    // Each placement gets its own surface, and each option its own wireframe.
    expect(mock).toContain('data-testid={`surface-${model.placement}`}');
    const thumb = read('src/components/host/promotion/PlacementThumb.tsx');
    for (const wireframe of ['HomepageThumb', 'SearchThumb', 'DestinationThumb']) {
      expect(thumb).toContain(wireframe);
    }
    expect(read('src/components/host/promotion/PromotionCreateClient.tsx')).toContain(
      '<PlacementThumb'
    );
    // The wireframes are drawn, never a stock photo or a decorative icon.
    expect(thumb).not.toContain('<img');
    expect(thumb).not.toContain('lucide-react');
  });

  it('offers both viewports and labels the slot honestly', () => {
    expect(preview).toContain("(['desktop', 'mobile'] as PreviewViewport[])");
    expect(preview).toContain('preview-${option}');
    expect(mock).toContain('Vị trí quảng cáo của bạn');
    expect(preview).toContain('luân phiên');
    expect(preview).toContain('their order is not fixed');
    expect(preview).not.toMatch(/vị trí số 1|đứng đầu|top 1/i);
    // The frame exists in the preview only; the storefront card never draws it.
    expect(read('src/components/StayCard.tsx')).not.toContain('ring-2 ring-[#164E3F]');
  });

  it('previews real listings only, and says so when there are not enough', () => {
    const promotionModule = read('src/modules/promotion-console.ts');
    // Every surface is read the way the storefront reads it.
    expect(promotionModule).toContain("surface: 'homepage'");
    expect(promotionModule).toContain("surface: 'search'");
    expect(promotionModule).toContain("surface: 'destination'");
    expect(promotionModule).toContain('parseStaySearchParams');
    // The promoted card is marked where the ranking code puts it, in the model.
    expect(model).toContain('sponsored: true');
    expect(model).toContain('isReadyNow');
    // A cell with no real listing behind it stays empty rather than invented.
    expect(mock).toContain('preview-skeleton');
    for (const source of [promotionModule, model, mock]) {
      expect(source).not.toMatch(/Chỗ ở mẫu|Sample Stay|placeholder/i);
    }
  });
});

describe('promotion placement — measurement is real or it is absent', () => {
  /**
   * The platform now measures advertising, so the contract is no longer "no
   * numbers exist" but the stronger one: every advertising number comes from an
   * event the storefront really sent, for a campaign the server really served,
   * from a surface that is really on sale — and a period that could not have
   * been measured is reported as unmeasured instead of as a zero.
   */
  it('measures an impression only where a guest really saw the card', () => {
    const surface = read('src/components/AdvertisingSurface.tsx');
    // Viewport measurement, on the card element, never per API result set.
    expect(surface).toContain('IntersectionObserver');
    expect(surface).toContain('IMPRESSION_VISIBLE_RATIO');
    expect(surface).toContain('IMPRESSION_DWELL_MS');
    // Only a sold surface reports: no surface, no beacon.
    expect(surface).toContain('AdvertisingSurfaceContext');
    expect(surface).not.toMatch(/searchStays|api\/stays/);

    const card = read('src/components/StayCard.tsx');
    expect(card).toContain('useAdvertisingSurface');
    expect(card).toContain('useAdExposure');
    expect(card).toContain('trackAdClick');
    // A card with no campaign on it is not an advertising slot.
    expect(card).toContain('stay.sponsored && stay.sponsoredId && surface');

    // The campaign id travels with the card the server served, so the browser
    // reports a campaign the platform chose, not one it made up.
    expect(read('src/modules/catalog.ts')).toContain('sponsored_id');
  });

  it('verifies the claim server-side and keeps internal traffic out', () => {
    const adEvents = read('src/modules/ad-events.ts');
    expect(adEvents).toContain('resolveAdvertisingClaim');
    expect(adEvents).toContain("status IN ('active', 'ended')");
    expect(adEvents).toContain('is_internal = FALSE');
    // A claim that fails verification is stored as the organic event it is.
    const route = read('src/app/api/track/route.ts');
    expect(route).toContain('resolveAdvertisingClaim');
    expect(route).toContain("adClaim?.placement ?? ''");
    expect(route).toContain('adClaim?.sponsorshipId ?? null');
    // The tracker never reports from the host console or the admin area.
    expect(read('src/lib/attribution.ts')).toContain("pathname.startsWith('/host')");
  });

  it('reports an unmeasured window as unmeasured, and never attributes a booking', () => {
    const adEvents = read('src/modules/ad-events.ts');
    expect(adEvents).toContain('ADVERTISING_MEASUREMENT_SINCE');
    expect(adEvents).toContain('measured');
    expect(adEvents).toMatch(/impressions: measured \? impressions : null/);

    const sponsorships = read('src/modules/sponsorships.ts');
    expect(sponsorships).toContain('campaignAdvertising');
    expect(sponsorships).toContain('organicStayViews');
    // A booking inside the window stays a booking inside the window.
    expect(sponsorships).toContain('it cannot prove the campaign caused it');
    expect(sponsorships).not.toMatch(/attributedBookings|adBookings/);

    const copy = read('src/components/host/promotion/promotion-copy.ts');
    expect(copy).toContain('Lượt hiển thị quảng cáo');
    expect(copy).toContain('Tỷ lệ nhấp (CTR)');
    expect(copy).toContain('Không có số liệu nào được ước lượng.');
    expect(copy).toContain('không phải đơn do quảng cáo tạo ra');

    const overview = read('src/components/host/promotion/PromotionOverviewClient.tsx');
    expect(overview).toContain('Chưa ghi nhận');
    expect(overview).toContain('Not recorded');
    expect(overview).toContain('placement-breakdown');
  });

  it('keeps the honest sentences about ranking and the service itself', () => {
    const preview = read('src/components/host/promotion/PromotionPlacementPreview.tsx');
    const overview = read('src/components/host/promotion/PromotionOverviewClient.tsx');
    expect(overview).toContain('Chưa ghi nhận');
    expect(overview).toContain('Not recorded');
    expect(overview).toContain('không ảnh hưởng xét duyệt hay thứ hạng tự nhiên');
    expect(overview).toContain('does not affect review or organic ranking');
    // Rotation is stated where an order could be read as a fixed position.
    expect(preview).toContain('luân phiên');
    expect(preview).toContain('their order is not fixed');
    expect(read('src/components/host/promotion/PromotionCreateClient.tsx')).toContain(
      'Bản xem trước mô phỏng đúng trang khách sẽ thấy.'
    );
  });
});
