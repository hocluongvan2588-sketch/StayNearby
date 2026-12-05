/**
 * The three follow-ups that came out of the card audit — each one pinned here
 * because each one can silently rot:
 *
 *  1. The deal badge spells out its label from 16rem of CARD width, not 19rem:
 *     measured (fontTools, the real Jakarta woff vs the DejaVu bound) the
 *     worded badge reaches x≈94px and the carousel dots start at x≈112px on a
 *     ≥256px card, so tier B fits everywhere the dots fit. Pinned in
 *     tests/stay-card-body.test.tsx; this file only pins that no 19rem/23rem
 *     threshold survives in the card or the docs.
 *
 *  2. Two real facts that were computed and never printed — the NEAREST
 *     coworking distance and the stay-longer saving — now surface where there
 *     is room to state them honestly (detail page), never on the card. The
 *     distance needs `pickNearestCoworking`, because the host's JSON array is
 *     not sorted by distance and the old `coworking[0]` named one place while
 *     printing another's number.
 *
 *  3. Hosts can declare a room's bedroom count. `stay_rooms.bedrooms` has
 *     existed since the P8 migration and the public read path already preferred
 *     it — only the write path and the forms were missing, so the column was
 *     NULL for every room in production. No new migration is needed.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pickNearestCoworking } from '@/modules/catalog';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import {
  createHostStayRoom,
  getHostConsoleData,
  updateHostStayRoom,
} from '@/modules/host';
import { getStayDetailBySlug, searchStays } from '@/modules/catalog';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('nearest coworking is the nearest, not the first', () => {
  const spot = (name: string, distanceKm: number) => ({
    name,
    distanceKm,
    hasCallBooth: false,
    dayPassVnd: 150_000,
    noteEn: '',
    noteVi: '',
  });
  // `stays.nearby_coworking` is host-entered JSON, so a spot can arrive without
  // a usable distance even though the typed shape promises one. That is the case
  // the resolver must not let hijack the "nearest" label.
  const unmeasured = (name: string) =>
    ({ name, distanceKm: null }) as unknown as ReturnType<typeof spot>;

  it('picks the smallest declared distance, on-site included', () => {
    const spots = [spot('Far One', 2.3), spot('Near One', 0.4), spot('On Site', 0)];
    expect(pickNearestCoworking(spots)?.name).toBe('On Site');
    expect(pickNearestCoworking(spots.slice(0, 2))?.name).toBe('Near One');
  });

  it('keeps the host order for equal distances', () => {
    expect(pickNearestCoworking([spot('Second', 1.2), spot('First', 1.2)])?.name).toBe(
      'Second'
    );
  });

  it('never promotes an unmeasured spot above a measured one', () => {
    expect(
      pickNearestCoworking([unmeasured('Unknown A'), spot('Known', 3.1), unmeasured('Unknown B')])
        ?.name
    ).toBe('Known');
    expect(pickNearestCoworking([unmeasured('Unknown A'), unmeasured('Unknown B')])?.name).toBe(
      'Unknown A'
    );
  });

  it('returns null rather than inventing a place', () => {
    expect(pickNearestCoworking([])).toBeNull();
    expect(pickNearestCoworking(null)).toBeNull();
    expect(pickNearestCoworking(undefined)).toBeNull();
  });
});

describe('the two real facts surface on the detail page, not the card', () => {
  it('names the nearest coworking distance in the workspace section', () => {
    const src = read('src/components/StayWorkspaceSection.tsx');
    expect(src).toContain('nearestCoworking: CoworkingSpot | null;');
    // 0 km means on-site (the host runs the space), not "unknown" — so it is
    // stated as on-site instead of printing a misleading distance.
    expect(src).toContain("Coworking ngay tại chỗ ở — ${nearestCoworking.name}");
    expect(src).toContain('Nearest coworking ${distance} — ${nearestCoworking.name}');
    expect(src).toContain('formatDistanceMeters');
    // It has to count as relevant data, or a stay whose only work fact is the
    // nearby desk would hide the whole section.
    expect(src).toContain('nearestCoworking !== null;');

    const page = read('src/app/stays/[slug]/page.tsx');
    expect(page).toContain('nearestCoworking={nearestCoworking}');
    expect(page).toContain('pickNearestCoworking(stay.nearbyCoworking)');
  });

  it('states the stay-longer saving under the price, with its comparison basis', () => {
    const src = read('src/components/StayBookingWidget.tsx');
    // The number is the quote's own week-vs-month step, recomputed from the two
    // prices the widget prints — never a stored marketing percentage.
    expect(src).toContain('quote.weeklySavingsPct > 0');
    // The label says what it compares, because a bare "−35%" is the pattern
    // third-party measurement found inconsistent with the printed numbers on a
    // competitor.
    expect(src).toContain('Rẻ hơn ${quote.weeklySavingsPct}% mỗi đêm so với ở tuần');
    expect(src).toContain('Per-night comparison: the ${MONTHLY_TIER_NIGHTS}-night package');
    expect(src).toContain('WEEKLY_TIER_NIGHTS');
    // Only shown while the widget is actually quoting a weekly stay — a
    // 30-night quote cannot be "cheaper than a week" against itself.
    expect(src).toContain('ctl.totalNights >= MONTHLY_TIER_NIGHTS');
    // Jade, not clay: clay is reserved for curated deals, and this is a
    // structural package tier every commercial stay has.
    expect(src).toContain('bg-[#E7F1EC]');
    expect(src).toContain('text-[#164E3F]');
    expect(src).not.toContain('#FAEDE5');
    // And the percentage is the quote's own 7-vs-30 step, which pricing derives
    // from wholesale7Vnd/7 and wholesale30Vnd/30 independently of the tier the
    // guest has picked — so the wording is true at 7, 14, 21 and 30 nights.
    const pricing = read('src/lib/pricing.ts');
    expect(pricing).toContain('const weekNight = params.pkg.wholesale7Vnd / 7;');
    expect(pricing).toContain('const monthNight = params.pkg.wholesale30Vnd / 30;');
    // The nights it quotes come from the tier constants, so the label can never
    // drift away from the pricing engine.
    const rules = read('src/lib/business-rules.ts');
    expect(rules).toContain('export const MONTHLY_TIER_NIGHTS = STAY_PACKAGE_TIERS[STAY_PACKAGE_TIERS.length - 1];');
  });

  it('keeps both facts — and the floor area — off the card', () => {
    const src = read('src/components/StayCard.tsx');
    expect(src).not.toContain('nearestCoworking');
    expect(src).not.toContain('weeklySavingsPct');
    expect(src).not.toContain('stayLongerSavingsPct');
    expect(src).not.toContain('areaSizeLabel');
    expect(src).not.toContain('areaSqm');
  });

  it('uses only container-query thresholds the measured budget supports', () => {
    const src = read('src/components/StayCard.tsx');
    const used = new Set(Array.from(src.matchAll(/@min-\[(\d+)rem\]/g), (m) => Number(m[1])));
    // Every one of these is derived in the card's header comment and in
    // docs/UI_PRINCIPLES.md from a font-metric measurement. A new number here
    // means a new claim that has to be measured first — the two that this audit
    // found wrong (19rem for the badge spelling, 23rem for the monthly total)
    // were both guesses that sat above or below the surfaces they were for.
    // The deal badge's own 16rem/19rem steps retired with the 2026-12-05 move
    // into the top-left stack: its label no longer negotiates with the dots,
    // so the body rows are the only thresholds left.
    expect([...used].sort((a, b) => a - b)).toEqual([17, 23, 24]);
    const docs = read('docs/UI_PRINCIPLES.md');
    for (const rem of [17, 23, 24]) expect(docs).toContain(`${rem}rem`);
    // The stacking decision and its retirement note are both on the record.
    expect(docs).toContain('Owner decision 2026-12-05');
    expect(docs).toContain('compact `−39%` form');
  });
});

describe('hosts can declare a room bedroom count', () => {
  it('collects bedrooms in both host forms and validates it at the API edge', () => {
    // The step wizard is gone (PR: single listing flow), so the editor is the
    // only host form left to pin.
    for (const file of ['src/components/host/HostListingEditorClient.tsx']) {
      const src = read(file);
      expect(src).toContain('bedrooms:');
      expect(src).toContain('Số phòng ngủ');
      expect(src).toContain('Bedrooms');
      // The field must be allowed to stay empty: a blank input means
      // "not declared", never 0 and never a guessed 1.
      expect(src).toContain('rm.bedrooms === null');
    }

    const route = read('src/app/api/host/stays/[id]/rooms/[roomId]/route.ts');
    expect(route).toContain('bedrooms: z.number().int().min(1).max(20).nullable().optional()');

    const hostModule = read('src/modules/host.ts');
    expect(hostModule).toContain('bedrooms: number | null;');
    expect(hostModule).toContain('bedrooms = $13');
    expect(hostModule).toContain('area_sqm,');
  });
});

describe('room bedrooms survive a host edit', () => {
  let tempDir: string;

  async function fetchUser(email: string): Promise<SessionUser> {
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
      preferredCurrency: 'VND',
      phone: u.phone ? String(u.phone) : null,
    };
  }

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-card-followups-'));
    process.env.PGLITE_DATA_DIR = tempDir;
    process.env.VIETNOMAD_DATA_DIR = tempDir;
    process.env.LOCAL_UPLOADS_DIR = mkdtempSync(join(tmpdir(), 'vietnomad-followups-uploads-'));
    process.env.DATABASE_URL = '';
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await closeDb();
    await ensureDbReady();
  });

  afterAll(async () => {
    await closeDb();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('writes, clamps, clears and preserves stay_rooms.bedrooms', async () => {
    const host = await fetchUser('host@vietnomad.demo');
    const hostData = await getHostConsoleData(host);
    const stay = hostData.stays[0]!;
    const roomId = stay.rooms[0]!.id;

    const readBack = async (): Promise<number | null> => {
      const res = await dbQuery('SELECT bedrooms FROM stay_rooms WHERE id = $1', [roomId]);
      const v = res.rows[0]!.bedrooms;
      return v === null || v === undefined ? null : Number(v);
    };
    // What the guest-facing card actually resolves: stay-level bedrooms first,
    // then the default room's. Declaring the room's is what makes the card's
    // bedroom branch reachable for the 11 live stays that only fill beds_count.
    const cardBedrooms = async (): Promise<number | null> => {
      const cards = await searchStays({ nights: 7 });
      return cards.find((c) => c.id === stay.id)?.bedrooms ?? null;
    };

    expect(stay.rooms[0]!.bedrooms).toBeNull();
    await updateHostStayRoom(host, stay.id, roomId, { bedrooms: 3 });
    expect(await readBack()).toBe(3);
    expect((await getHostConsoleData(host)).stays.find((s) => s.id === stay.id)!.rooms
      .find((r) => r.id === roomId)!.bedrooms).toBe(3);
    expect((await getStayDetailBySlug(stay.slug))!.rooms.find((r) => r.id === roomId)!.bedrooms).toBe(3);
    expect(await cardBedrooms()).toBe(3);

    // A price-only patch (the one that goes through revision staging) must not
    // wipe it, and an empty patch must not either.
    await updateHostStayRoom(host, stay.id, roomId, { wholesale7Vnd: 8_000_000 });
    expect(await readBack()).toBe(3);
    await updateHostStayRoom(host, stay.id, roomId, {});
    expect(await readBack()).toBe(3);

    // Out-of-range input clamps instead of printing an absurd number to guests.
    await updateHostStayRoom(host, stay.id, roomId, { bedrooms: 99 });
    expect(await readBack()).toBe(20);
    await updateHostStayRoom(host, stay.id, roomId, { bedrooms: 0 });
    expect(await readBack()).toBe(1);

    // null clears it back to "not declared" — never 0, never a guess.
    await updateHostStayRoom(host, stay.id, roomId, { bedrooms: null });
    expect(await readBack()).toBeNull();
    expect(await cardBedrooms()).toBeNull();

    const created = await createHostStayRoom(host, stay.id, {
      nameEn: 'Garden Studio',
      nameVi: 'Studio sân vườn',
      descriptionEn: 'Quiet studio.',
      descriptionVi: 'Studio yên tĩnh.',
      maxGuests: 2,
      bedsCount: 1,
      bedrooms: 1,
      unitsTotal: 1,
      wholesale7Vnd: 6_000_000,
      wholesale30Vnd: 20_000_000,
    });
    const createdRoom = (await getHostConsoleData(host)).stays
      .find((s) => s.id === stay.id)!
      .rooms.find((r) => r.id === created.roomId);
    expect(createdRoom!.bedrooms).toBe(1);
  });
});
