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

  it('renders the real storefront card, not an iframe of the live site', () => {
    expect(preview).toContain("from '@/components/StayCard'");
    expect(preview).toContain('<StayCard');
    expect(preview).not.toContain('<iframe');
    // The frame is marked so the slot is recognisable, and inert so nothing in
    // the preview can be clicked by mistake.
    expect(preview).toContain('ring-2');
    expect(preview).toContain("pointerEvents: 'none'");
    expect(preview).toContain('aria-hidden');
  });

  it('offers both viewports and labels the slot honestly', () => {
    expect(preview).toContain("(['desktop', 'mobile'] as Viewport[])");
    expect(preview).toContain('preview-${option}');
    expect(preview).toContain('w-[384px]');
    expect(preview).toContain('w-[168px]');
    expect(preview).toContain('Vị trí quảng cáo của bạn');
    expect(preview).toContain('Kết quả tự nhiên');
    expect(preview).toContain('luân phiên');
    expect(preview).not.toMatch(/vị trí số 1|đứng đầu|top 1/i);
  });

  it('previews real listings only', () => {
    const promotionModule = read('src/modules/promotion-console.ts');
    expect(promotionModule).toContain('sponsored: true');
    expect(promotionModule).toContain('sponsoredRotation');
    expect(promotionModule).toContain("surface: 'search'");
    // No placeholder name, price or image anywhere in the preview data.
    expect(promotionModule).not.toMatch(/Chỗ ở mẫu|Sample Stay|placeholder/i);
  });
});

describe('promotion placement — no invented measurement', () => {
  it('declares the metrics the platform does not record', () => {
    const copy = read('src/components/host/promotion/promotion-copy.ts');
    expect(copy).toContain('UNMEASURED_METRICS');
    expect(copy).toContain('Lượt hiển thị quảng cáo');
    expect(copy).toContain('Tỷ lệ nhấp (CTR)');
    expect(copy).toContain('Hệ thống chưa ghi nhận chỉ số này.');
    const overview = read('src/components/host/promotion/PromotionOverviewClient.tsx');
    expect(overview).toContain('unmeasured-${metric.key}');
    expect(overview).toContain('UNMEASURED_METRICS');
    expect(overview).toContain('UNMEASURED_NOTE');
    // Recorded measurements only: the numbers come from attribution events and
    // bookings, and no impression or click-through figure is computed anywhere.
    const sponsorshipsModule = read('src/modules/sponsorships.ts');
    const promotionModule = read('src/modules/promotion-console.ts');
    expect(sponsorshipsModule).toContain('attribution_events');
    expect(sponsorshipsModule).toContain('stay_view');
    for (const source of [sponsorshipsModule, promotionModule]) {
      expect(source).not.toMatch(/impressions?\s*[:=]/i);
      expect(source).not.toMatch(/\bctr\s*[:=]/i);
      expect(source).not.toMatch(/websiteClicks\s*[:=]\s*\d/i);
    }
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
    expect(preview).toContain('the position is not fixed');
    expect(read('src/components/host/promotion/PromotionCreateClient.tsx')).toContain(
      'Chỗ ở được ưu tiên hiển thị tại các vị trí quảng bá trên Stayora.'
    );
  });
});
