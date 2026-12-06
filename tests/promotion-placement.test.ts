/**
 * Where the promotion service lives (owner review 2026-12-06).
 *
 * Promotion is a host console service, not a step of listing creation or
 * editing, and its commercial terms come from platform settings. These locks
 * read the source because the decision is structural: a future edit that puts
 * a package price back into the console, or a "Featured placement" section
 * back into the editor, breaks the doctrine rather than a rendering detail.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

const PRICES = ['990000', '990_000', '1790000', '1_790_000', '2990000', '2_990_000'];

describe('promotion placement', () => {
  it('is a host console item, not a listing editor section', () => {
    const shell = read('src/components/host/HostShell.tsx');
    expect(shell).toContain("href: '/host/promotion'");
    expect(shell).toContain("labelVi: 'Quảng bá'");
    expect(shell).toContain("labelEn: 'Promotion'");

    const editor = read('src/components/host/HostListingEditorClient.tsx');
    expect(editor).not.toContain('promote');
    expect(editor).not.toContain('HostSponsorshipPanel');
    expect(editor).not.toMatch(/Vị trí Nổi bật|Featured placement/);
  });

  it('has an admin control room for sales, packages, grants and campaigns', () => {
    const nav = read('src/components/admin/AdminShell.tsx');
    expect(nav).toContain("href: '/admin/growth/promotion-sales'");

    const page = read('src/app/admin/growth/promotion-sales/page.tsx');
    expect(page).toContain('getPromotionConfig');
    expect(page).toContain('listAllCampaigns');

    const client = read('src/components/admin/bos/PromotionSalesClient.tsx');
    expect(client).toContain('Close registration');
    expect(client).toContain('Save packages');
    expect(client).toContain('Grant a free campaign');
    expect(client).toContain('Cancel now');
  });

  it('keeps prices in platform settings only', () => {
    const promotionConsole = read('src/components/host/HostPromotionClient.tsx');
    for (const price of PRICES) expect(promotionConsole).not.toContain(price);

    const promotionModule = read('src/modules/sponsorships.ts');
    for (const price of PRICES) expect(promotionModule).not.toContain(price);

    const settings = read('src/modules/platform-settings.ts');
    expect(settings).toContain('DEFAULT_PROMOTION_CONFIG');
    expect(settings).toContain("WHERE key = 'promotion'");
    // The fallback keeps the terms in force so an upgrade changes nothing.
    expect(settings).toContain('990_000');

    const migration = read('supabase/migrations/0035_promotion_management.sql');
    expect(migration).toContain("'promotion'");
    expect(migration).toContain('source');
  });

  it('labels promoted stays as sponsored and never promises a top position', () => {
    const card = read('src/components/StayCard.tsx');
    expect(card).toContain("isVi ? 'Tài trợ' : 'Sponsored'");
    expect(card).not.toMatch(/Nổi bật · tài trợ|Featured · sponsored/);

    const promotionConsole = read('src/components/host/HostPromotionClient.tsx');
    expect(promotionConsole).toContain(
      'Chỗ ở được ưu tiên hiển thị tại các vị trí quảng bá trên Stayora.'
    );
    expect(promotionConsole).not.toMatch(/đứng đầu|top position|guarantee/i);
  });
});
