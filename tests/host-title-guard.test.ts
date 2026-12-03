/**
 * Title place-guard — the host write paths, end to end.
 *
 * `tests/title-place-guard.test.ts` pins the detection rules against the live
 * production catalogue without a database. These tests pin what the guard does
 * once it is wired into `src/modules/host.ts`:
 *
 *  - GRANDFATHERING. A listing whose stored title already names a lake or
 *    street keeps saving unrelated fields. The live listings that predate this
 *    rule must not be held hostage the next time their host edits a price.
 *  - ENFORCEMENT ON CHANGE. The same listing is blocked the moment the title is
 *    touched while it still carries the locator — and only the half the host
 *    rewrote is judged — and passes once the locator goes.
 *  - THE PUBLIC GATE. A draft may carry any working title, but nothing reaches
 *    `pending_review` — and therefore no admin queue, no public card — with a
 *    locator in the title. A rejected submit writes nothing: the stay is still
 *    a draft afterwards.
 *  - LOCALE. The rejection is copy written for a host, so it arrives in the
 *    host's own language, quoting the words they typed.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import {
  createDraftStay,
  submitHostStayForReview,
  updateHostStayConfiguration,
} from '@/modules/host';
import { makeListingReadyForReview } from './helpers/listing-ready';

let tempDir: string;

async function fetchSessionUserByEmail(email: string): Promise<SessionUser> {
  const res = await dbQuery(
    `SELECT id, email, full_name, role, nationality, membership_tier, membership_expires_at,
            reward_credit_vnd, vat_tax_id, preferred_locale, preferred_currency, phone
     FROM users WHERE email = $1`,
    [email]
  );
  const u = res.rows[0]!;
  return {
    id: String(u.id),
    email: String(u.email),
    fullName: String(u.full_name),
    role: u.role as SessionUser['role'],
    nationality: String(u.nationality),
    membershipTier: u.membership_tier as SessionUser['membershipTier'],
    membershipExpiresAt: u.membership_expires_at ? String(u.membership_expires_at) : null,
    rewardCreditVnd: Number(u.reward_credit_vnd),
    vatTaxId: u.vat_tax_id ? String(u.vat_tax_id) : null,
    preferredLocale: u.preferred_locale === 'vi' ? 'vi' : 'en',
    preferredCurrency: 'USD',
    phone: u.phone ? String(u.phone) : null,
  };
}

async function createHost(email: string): Promise<SessionUser> {
  await dbQuery(
    `INSERT INTO users (id, email, password_hash, full_name, role, nationality, phone)
     VALUES ($1, $2, 'test-hash', 'Title Guard Host', 'host', 'VN', NULL)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email]
  );
  return fetchSessionUserByEmail(email);
}

async function readStay(
  stayId: string
): Promise<{ title_en: string; title_vi: string; status: string }> {
  const res = await dbQuery<{ title_en: string; title_vi: string; status: string }>(
    'SELECT title_en, title_vi, status FROM stays WHERE id = $1',
    [stayId]
  );
  return res.rows[0]!;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-title-guard-'));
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

describe('host title place-guard on the write paths', () => {
  it('keeps unrelated saves working when the stored title already leaks (grandfathering)', async () => {
    const host = await createHost('title-guard-legacy@test.local');
    // A live-style listing whose title predates the rule. Da Lat has no public
    // area on the card allowlist, and "Tuyen Lam" is a lake name in the gazetteer.
    const stay = await createDraftStay(host, {
      destinationSlug: 'da-lat',
      titleEn: 'Tuyen Lam Valley Work Villa',
      titleVi: 'Biệt Thự Thung Lũng Tuyền Lâm',
    });

    // Price, amenities and policies still save: the title did not change.
    await updateHostStayConfiguration(host, stay.id, {
      amenities: ['Fiber 450 Mbps', 'Standing desk'],
      cancellationPolicy: 'moderate',
    });
    await makeListingReadyForReview(host, stay.id);

    const after = await readStay(stay.id);
    expect(after.title_en).toBe('Tuyen Lam Valley Work Villa');
    expect(after.title_vi).toBe('Biệt Thự Thung Lũng Tuyền Lâm');
  });

  it('blocks the moment that title is touched, and passes once the locator is gone', async () => {
    const host = await createHost('title-guard-legacy@test.local');
    const stays = await dbQuery<{ id: string }>(
      `SELECT id FROM stays WHERE host_id = $1 ORDER BY created_at ASC`,
      [host.id]
    );
    const stayId = String(stays.rows[0]!.id);

    // Editing the title while keeping "Tuyen Lam" is the leak the guard exists for.
    await expect(
      updateHostStayConfiguration(host, stayId, {
        titleEn: 'Tuyen Lam Valley Work Villa Refreshed',
      })
    ).rejects.toThrow(/"Tuyen Lam"/);

    // So is the Vietnamese half on its own — and only that half is judged.
    await expect(
      updateHostStayConfiguration(host, stayId, {
        titleVi: 'Biệt Thự Thung Lũng Tuyền Lâm Mới',
      })
    ).rejects.toThrow(/"Tuyền Lâm"/);

    // Nothing was written by the rejected saves.
    const unchanged = await readStay(stayId);
    expect(unchanged.title_en).toBe('Tuyen Lam Valley Work Villa');
    expect(unchanged.title_vi).toBe('Biệt Thự Thung Lũng Tuyền Lâm');

    // Removing the locator is enough — the host keeps writing their own title.
    await updateHostStayConfiguration(host, stayId, {
      titleEn: 'Misty Pine Valley Work Villa',
      titleVi: 'Biệt Thự Thung Lũng Rừng Thông',
    });
    const fixed = await readStay(stayId);
    expect(fixed.title_en).toBe('Misty Pine Valley Work Villa');
    expect(fixed.title_vi).toBe('Biệt Thự Thung Lũng Rừng Thông');
  });

  it('reads the address as evidence: a street from the same stay cannot enter the title', async () => {
    const host = await createHost('title-guard-address@test.local');
    const stay = await createDraftStay(host, {
      destinationSlug: 'da-lat',
      titleEn: 'Lakeside Work Loft',
      titleVi: 'Studio Rừng Thông Hướng Nắng',
    });

    // The address field is never public, so its names are the guard's vocabulary.
    await updateHostStayConfiguration(host, stay.id, {
      exactAddress: '28 Ho Tung Mau, Ward 1, Da Lat, Lam Dong',
      neighborhoodEn: 'Ward 1 Central Lake, Da Lat',
      neighborhoodVi: 'Ward 1, Đà Lạt',
    });

    await expect(
      updateHostStayConfiguration(host, stay.id, { titleEn: 'Ho Tung Mau Lakeside Loft' })
    ).rejects.toThrow(/"Ho Tung Mau"/);

    // A ward number is a locator too, in either language.
    await expect(
      updateHostStayConfiguration(host, stay.id, { titleEn: 'Ward 1 Lakeside Loft' })
    ).rejects.toThrow(/"Ward 1"/);
    await expect(
      updateHostStayConfiguration(host, stay.id, { titleVi: 'Studio Phường 1 Đà Lạt' })
    ).rejects.toThrow(/"Phường 1"/);

    // "Lakeside" is branding, not a coordinate: the compliant titles still save.
    await updateHostStayConfiguration(host, stay.id, { titleEn: 'Lakeside Work Loft' });
    expect((await readStay(stay.id)).title_en).toBe('Lakeside Work Loft');
  });

  it('lets a draft carry a working title but stops it reaching review', async () => {
    const host = await createHost('title-guard-submit@test.local');
    const stay = await createDraftStay(host, {
      destinationSlug: 'da-lat',
      titleEn: 'Xuan Huong Lake Work Loft',
      titleVi: 'Studio Hồ Xuân Hương Đà Lạt',
    });
    await makeListingReadyForReview(host, stay.id);

    // draft → pending_review is the door to the public catalogue and the admin
    // queue, so the guard stands in it.
    await expect(submitHostStayForReview(host, stay.id)).rejects.toThrow(/"Xuan Huong"/);
    expect((await readStay(stay.id)).status).toBe('draft');

    await updateHostStayConfiguration(host, stay.id, {
      titleEn: 'Lakeside Work Loft',
      titleVi: 'Studio Rừng Thông Hướng Nắng',
    });
    await expect(submitHostStayForReview(host, stay.id)).resolves.toEqual({
      status: 'pending_review',
    });
  });

  it('answers in the host locale, quoting the words they typed', async () => {
    const host = await createHost('title-guard-locale@test.local');
    const stay = await createDraftStay(host, {
      destinationSlug: 'da-lat',
      titleEn: 'Xuan Huong Lake Work Loft',
      titleVi: 'Studio Hồ Xuân Hương Đà Lạt',
    });
    await makeListingReadyForReview(host, stay.id);

    await expect(submitHostStayForReview(host, stay.id, { locale: 'vi' })).rejects.toThrow(
      /"Xuân Hương".*đặt phòng ngoài nền tảng/s
    );
    await expect(submitHostStayForReview(host, stay.id, { locale: 'en' })).rejects.toThrow(
      /"Xuan Huong".*book around the platform/s
    );
    // Unspecified stays English, like every other host-side validation message.
    await expect(submitHostStayForReview(host, stay.id)).rejects.toThrow(/book around the platform/);
  });
});
