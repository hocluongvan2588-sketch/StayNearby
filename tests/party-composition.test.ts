/**
 * "Who's coming" — adults, children (2–12), infants (<2) and pets.
 *
 * The contract these tests pin:
 *  - `guests_count` stays the capacity number, and it is adults + children: an
 *    infant is under 2 and never occupies a bed, a pet is not a person, so
 *    neither counts toward the room maximum;
 *  - the maximum is enforced by the server, and an over-capacity party is
 *    trimmed children-first, so a stale deep link lands on a full room rather
 *    than on an empty booking;
 *  - pets are refused outright where the stay is not `pet_friendly`, never
 *    silently dropped;
 *  - a declared pet fee is priced per pet the guest actually brings: zero pets
 *    is zero đồng, and no count at all shows the host's rate instead of
 *    inventing a quantity (the old code charged one pet to everyone);
 *  - the composition is stored on the booking, frozen into the policy snapshot,
 *    covered by the signed quote, and shown to both the guest and the host.
 */
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { AppError } from '@/lib/errors';
import {
  EMPTY_DEPOSIT,
  computeLivingCostSummary,
  type LivingCosts,
} from '@/lib/living-costs';
import {
  MAX_INFANTS,
  MAX_PETS,
  clampParty,
  formatPartyLabel,
  formatPartyShort,
  partyFromCounts,
  partyGuestsCount,
} from '@/lib/party';
import { parsePolicySnapshot } from '@/lib/stay-policy';
import { createStayBooking, getMemberDashboard } from '@/modules/bookings';
import { issueQuote } from '@/modules/checkout-quote';
import { getHostConsoleData } from '@/modules/host';
import { getHostReservationsData } from '@/modules/host-console';
import { fetchSessionUserByEmail } from './helpers/session-user';

const PET_FEE_VND = 200000;
const ROOM_MAX_GUESTS = 3;

const petCosts: LivingCosts = {
  version: 1,
  items: {
    pets: {
      mode: 'fixed',
      amountVnd: PET_FEE_VND,
      unit: 'per_pet_stay',
      rateVnd: null,
      calcNoteEn: '',
      calcNoteVi: '',
      payWhen: 'at_checkin',
      monthRule: null,
      includedGuests: null,
    },
  },
  other: [],
  deposit: EMPTY_DEPOSIT,
};

describe('party rules', () => {
  it('counts children toward the room but never infants or pets', () => {
    expect(
      partyGuestsCount({ adultsCount: 2, childrenCount: 2, infantsCount: 1, petsCount: 1 })
    ).toBe(4);
    expect(partyGuestsCount({ adultsCount: 1, childrenCount: 0, infantsCount: 3, petsCount: 2 })).toBe(1);
  });

  it('trims children before adults and drops pets a stay refuses', () => {
    // A stale "6 guests" link on a room for 3 keeps three bodies in the beds.
    expect(clampParty({ adultsCount: 4, childrenCount: 2 }, { maxGuests: 3, petsAllowed: true })).toEqual({
      adultsCount: 3,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
    });
    expect(clampParty({ adultsCount: 2, childrenCount: 5 }, { maxGuests: 3, petsAllowed: true })).toEqual({
      adultsCount: 2,
      childrenCount: 1,
      infantsCount: 0,
      petsCount: 0,
    });
    expect(clampParty({ adultsCount: 2, petsCount: 3 }, { maxGuests: 3, petsAllowed: false })).toEqual({
      adultsCount: 2,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
    });
  });

  it('never lets a booking have nobody in it, and caps the small rows', () => {
    expect(clampParty({ adultsCount: 0 }, { maxGuests: 2, petsAllowed: true }).adultsCount).toBe(1);
    expect(clampParty(null, { maxGuests: 2, petsAllowed: true })).toEqual({
      adultsCount: 1,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
    });
    expect(
      clampParty({ infantsCount: 99, petsCount: 99 }, { maxGuests: 2, petsAllowed: true })
    ).toMatchObject({ infantsCount: MAX_INFANTS, petsCount: MAX_PETS });
  });

  it('labels the party in both locales', () => {
    const party = { adultsCount: 2, childrenCount: 1, infantsCount: 1, petsCount: 1 };
    expect(formatPartyLabel(party, 'vi')).toBe('2 người lớn · 1 trẻ em · 1 em bé · 1 thú cưng');
    expect(formatPartyLabel(party, 'en')).toBe('2 adults · 1 child · 1 infant · 1 pet');
    // The collapsed label keeps the capacity number the listing advertises and
    // adds only what changes what the host prepares.
    expect(formatPartyShort(party, 'vi')).toBe('3 khách · 1 em bé · 1 thú cưng');
    expect(formatPartyShort(party, 'en')).toBe('3 guests · 1 infant · 1 pet');
    expect(formatPartyShort({ adultsCount: 2, childrenCount: 0, infantsCount: 0, petsCount: 0 }, 'vi')).toBe(
      '2 khách'
    );
  });

  it('reads a booking made before the composition existed as all adults', () => {
    expect(partyFromCounts({ guestsCount: 4 })).toEqual({
      adultsCount: 4,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
    });
    expect(partyFromCounts({ guestsCount: 3, adultsCount: 2, childrenCount: 1, petsCount: 1 })).toEqual({
      adultsCount: 2,
      childrenCount: 1,
      infantsCount: 0,
      petsCount: 1,
    });
  });
});

describe('the pet fee follows the declared pets', () => {
  it('charges nothing to a guest who brings no pet', () => {
    const summary = computeLivingCostSummary(petCosts, { nights: 7, guests: 2, pets: 0 }, 'vi');
    expect(summary.lines.find((line) => line.key === 'pets')).toBeUndefined();
    expect(summary.fixedTotalVnd).toBe(0);
    expect(summary.dueAtCheckinExtrasVnd).toBe(0);
  });

  it('charges once per declared pet', () => {
    const summary = computeLivingCostSummary(petCosts, { nights: 7, guests: 2, pets: 2 }, 'vi');
    const line = summary.lines.find((l) => l.key === 'pets');
    expect(line?.amountVnd).toBe(PET_FEE_VND * 2);
    expect(line?.detailVi).toContain('× 2');
    expect(summary.fixedTotalVnd).toBe(PET_FEE_VND * 2);
    expect(summary.dueAtCheckinExtrasVnd).toBe(PET_FEE_VND * 2);
  });

  it('shows the host rate instead of inventing a quantity', () => {
    const summary = computeLivingCostSummary(petCosts, { nights: 7, guests: 2 }, 'vi');
    const line = summary.lines.find((l) => l.key === 'pets');
    expect(line).toBeDefined();
    expect(line?.amountVnd).toBeNull();
    expect(summary.fixedTotalVnd).toBe(0);
  });
});

let tempDir: string;
let guest: SessionUser;
let host: SessionUser;
let stayId: string;
let roomId: string;
let packageId: string;
const today = getTodayIsoVietnam();

async function createRoom(): Promise<void> {
  roomId = crypto.randomUUID();
  packageId = crypto.randomUUID();
  await dbQuery(
    `INSERT INTO stay_rooms (id, stay_id, name_en, name_vi, description_en, description_vi,
       max_guests, beds_count, units_total, room_image, room_features, area_sqm)
     VALUES ($1,$2,'Family room','Phòng gia đình','Sleeps three.','Ngủ được ba người.',
       $3, 2, 3, '/images/rooms/party.jpg', '["wifi"]'::jsonb, 40)`,
    [roomId, stayId, ROOM_MAX_GUESTS]
  );
  await dbQuery(
    `INSERT INTO stay_packages (id, stay_id, room_id, name_en, name_vi, description_en, description_vi,
       valid_from, valid_to, is_listed, wholesale_7_vnd, wholesale_14_vnd, wholesale_21_vnd,
       wholesale_30_vnd, extra_night_vnd)
     VALUES ($1,$2,$3,'Party package','Gói gia đình','Family package.','Gói gia đình.',
       CURRENT_DATE - 30, CURRENT_DATE + 400, TRUE, 7000000, 14000000, 21000000, 30000000, 1000000)`,
    [packageId, stayId, roomId]
  );
}

function selection(checkIn: string) {
  return {
    stayId,
    roomId,
    packageId,
    checkIn,
    nights: 7,
    guestsCount: 2,
  };
}

async function expectValidationError(promise: Promise<unknown>, message: RegExp) {
  try {
    await promise;
    throw new Error('expected AppError');
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).message).toMatch(message);
  }
}

describe('who is coming on a real booking', () => {
  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-party-'));
    process.env.PGLITE_DATA_DIR = tempDir;
    process.env.VIETNOMAD_DATA_DIR = tempDir;
    process.env.DATABASE_URL = '';
    await closeDb();
    await ensureDbReady();

    guest = await fetchSessionUserByEmail('nomad@vietnomad.demo');
    host = await fetchSessionUserByEmail('host@vietnomad.demo');
    const stayRes = await dbQuery<{ id: string }>(
      `SELECT s.id FROM stays s WHERE s.host_id = $1 AND s.status = 'live' ORDER BY s.created_at ASC LIMIT 1`,
      [host.id]
    );
    stayId = String(stayRes.rows[0].id);
    await createRoom();

    // The stay takes pets and publishes a per-pet fee, so the money side of the
    // declaration is testable end to end. The seeded column is `{}`, and
    // jsonb_set cannot create a key under a parent that is not there yet, so the
    // whole declaration is written.
    await dbQuery(`UPDATE stays SET pet_friendly = TRUE, living_costs = $2::jsonb WHERE id = $1`, [
      stayId,
      JSON.stringify(petCosts),
    ]);
  });

  afterAll(async () => {
    await closeDb();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('stores the party and derives the head count as adults + children', async () => {
    const created = await createStayBooking(guest, {
      ...selection(addDaysIso(today, 100)),
      adultsCount: 2,
      childrenCount: 1,
      infantsCount: 1,
      petsCount: 2,
      checkoutMode: 'intent',
    });

    const row = await dbQuery<{
      guests_count: number;
      adults_count: number;
      children_count: number;
      infants_count: number;
      pets_count: number;
      policy_snapshot: unknown;
    }>(
      `SELECT guests_count, adults_count, children_count, infants_count, pets_count, policy_snapshot
       FROM bookings WHERE id = $1`,
      [created.bookingId]
    );
    const booking = row.rows[0];
    expect(booking.guests_count).toBe(3);
    expect(booking.adults_count).toBe(2);
    expect(booking.children_count).toBe(1);
    expect(booking.infants_count).toBe(1);
    expect(booking.pets_count).toBe(2);

    // The snapshot the host reads later carries the same party.
    const snapshot = parsePolicySnapshot(booking.policy_snapshot);
    expect(snapshot?.party).toEqual({
      adultsCount: 2,
      childrenCount: 1,
      infantsCount: 1,
      petsCount: 2,
    });
    expect(snapshot?.guests).toBe(3);
  });

  it('lets an infant ride along without using a bed', async () => {
    // Three adults already fill the room; two infants change nothing about that.
    const created = await createStayBooking(guest, {
      ...selection(addDaysIso(today, 120)),
      adultsCount: 3,
      childrenCount: 0,
      infantsCount: 2,
      petsCount: 0,
      guestsCount: 3,
      checkoutMode: 'intent',
    });
    const row = await dbQuery<{ guests_count: number; infants_count: number }>(
      `SELECT guests_count, infants_count FROM bookings WHERE id = $1`,
      [created.bookingId]
    );
    expect(row.rows[0].guests_count).toBe(3);
    expect(row.rows[0].infants_count).toBe(2);
  });

  it('refuses a body count the room cannot hold', async () => {
    await expectValidationError(
      createStayBooking(guest, {
        ...selection(addDaysIso(today, 140)),
        adultsCount: 3,
        childrenCount: 1,
        guestsCount: 4,
        checkoutMode: 'intent',
      }),
      new RegExp(`up to ${ROOM_MAX_GUESTS}`)
    );
  });

  it('refuses pets where the stay does not allow them', async () => {
    await dbQuery(`UPDATE stays SET pet_friendly = FALSE WHERE id = $1`, [stayId]);
    await expectValidationError(
      createStayBooking(guest, {
        ...selection(addDaysIso(today, 160)),
        adultsCount: 2,
        petsCount: 1,
        guestsCount: 2,
        checkoutMode: 'intent',
      }),
      /does not allow pets/i
    );
    await dbQuery(`UPDATE stays SET pet_friendly = TRUE WHERE id = $1`, [stayId]);
  });

  it('refuses an over-capacity party instead of silently re-cutting it', async () => {
    // The widget and the checkout URL clamp for the guest, so this can only be a
    // crafted request — and a request must not be quietly turned into a smaller
    // party than the one the guest said was coming.
    await expectValidationError(
      createStayBooking(guest, {
        ...selection(addDaysIso(today, 180)),
        adultsCount: 2,
        childrenCount: 5,
        guestsCount: 7,
        checkoutMode: 'intent',
      }),
      new RegExp(`up to ${ROOM_MAX_GUESTS}`)
    );
    await expectValidationError(
      createStayBooking(guest, {
        ...selection(addDaysIso(today, 182)),
        adultsCount: 0,
        childrenCount: 1,
        guestsCount: 1,
        checkoutMode: 'intent',
      }),
      /at least one adult/i
    );
    await expectValidationError(
      createStayBooking(guest, {
        ...selection(addDaysIso(today, 184)),
        adultsCount: 1,
        petsCount: MAX_PETS + 1,
        guestsCount: 1,
        checkoutMode: 'intent',
      }),
      /infants and 5 pets/i
    );
  });

  it('prices the pet fee from the declared pets, and only those', async () => {
    const withPets = await createStayBooking(guest, {
      ...selection(addDaysIso(today, 200)),
      adultsCount: 2,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 2,
      guestsCount: 2,
      checkoutMode: 'intent',
    });
    const withoutPets = await createStayBooking(guest, {
      ...selection(addDaysIso(today, 220)),
      adultsCount: 2,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 0,
      guestsCount: 2,
      checkoutMode: 'intent',
    });

    const consoleData = await getHostConsoleData(host);
    const settled = (bookingId: string) =>
      consoleData.bookings.find((b) => b.id === bookingId)?.livingCostsSettled;

    expect(settled(withPets.bookingId)?.source).toBe('snapshot');
    // Same stay, same nights, same two guests — the only difference is the pets.
    expect(
      Number(settled(withPets.bookingId)?.fixedExtrasVnd ?? 0) -
        Number(settled(withoutPets.bookingId)?.fixedExtrasVnd ?? 0)
    ).toBe(PET_FEE_VND * 2);
    expect(
      Number(settled(withPets.bookingId)?.dueAtCheckinExtrasVnd ?? 0) -
        Number(settled(withoutPets.bookingId)?.dueAtCheckinExtrasVnd ?? 0)
    ).toBe(PET_FEE_VND * 2);
  });

  it('refuses a booking whose party changed after the price was reviewed', async () => {
    const sel = {
      ...selection(addDaysIso(today, 240)),
      adultsCount: 2,
      childrenCount: 0,
      infantsCount: 0,
      petsCount: 2,
    };
    const issued = await issueQuote(guest, sel);
    // Adding a pet changes what the host must prepare, so the signed quote no
    // longer describes the booking — the guest has to review the price again.
    await expect(
      createStayBooking(guest, {
        ...sel,
        petsCount: 3,
        quote: {
          token: issued.quoteToken,
          fingerprint: issued.fingerprint,
          totalVnd: issued.quote.totalStayVnd,
          onlineVnd: issued.quote.feeOnlineVnd,
          atCheckinVnd: issued.quote.payAtCheckinVnd,
          quotedAt: new Date().toISOString(),
          expiresAt: issued.expiresAt,
        },
      })
    ).rejects.toThrow(/selection changed|price or terms changed/i);
  });

  it('shows the party to the host and back to the guest', async () => {
    const created = await createStayBooking(guest, {
      ...selection(addDaysIso(today, 260)),
      adultsCount: 1,
      childrenCount: 2,
      infantsCount: 1,
      petsCount: 1,
      guestsCount: 3,
      checkoutMode: 'intent',
    });

    const reservations = await getHostReservationsData(host);
    const row = reservations.reservations.find((r) => r.id === created.bookingId);
    expect(row).toMatchObject({
      guestsCount: 3,
      adultsCount: 1,
      childrenCount: 2,
      infantsCount: 1,
      petsCount: 1,
    });
    expect(formatPartyShort(partyFromCounts(row!), 'vi')).toBe('3 khách · 1 em bé · 1 thú cưng');

    const dashboard = await getMemberDashboard(guest.id);
    const trip = dashboard.bookings.find((b) => b.id === created.bookingId);
    expect(trip).toMatchObject({
      guestsCount: 3,
      adultsCount: 1,
      childrenCount: 2,
      infantsCount: 1,
      petsCount: 1,
    });
    expect(formatPartyLabel(partyFromCounts(trip!), 'vi')).toBe(
      '1 người lớn · 2 trẻ em · 1 em bé · 1 thú cưng'
    );
  });
});
