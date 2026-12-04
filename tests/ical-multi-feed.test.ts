/**
 * One imported calendar per channel, and the nights each channel holds.
 *
 * A room listed on both Airbnb and Booking.com has two calendars, and each
 * platform exports only its own nights — so `stay_rooms.ical_url` holding a
 * single feed left this platform blind to whichever channel the host did not
 * paste in, which is exactly how a guest arrives to a room somebody else is
 * already in. Feeds now live in `stay_room_ical_feeds` (migration 0031) and a
 * sync unions them.
 *
 * What the union must never do:
 *  - release a night because a channel's server timed out (the guest who
 *    cancelled is not the same event as Airbnb returning a 404),
 *  - release a night another channel still blocks,
 *  - touch a host's manual block, or drop the row of a night that has bookings.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { closeDb, dbQuery, ensureDbReady } from '@/lib/db';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import {
  MAX_ICAL_FEEDS_PER_ROOM,
  listRoomIcalFeeds,
  syncRoomIcalFeed,
  syncRoomIcalFeeds,
  upsertRoomIcalFeed,
} from '@/lib/ical';
import {
  addHostRoomIcalFeed,
  getHostConsoleData,
  removeHostRoomIcalFeed,
  syncHostRoomIcalFeeds,
} from '@/modules/host';

let tempDir: string;
let host: SessionUser;
let otherHost: SessionUser;
let stayId: string;
let roomId: string;

const T0 = getTodayIsoVietnam();
/** Nights are counted from today so the parser's today..+365 window keeps them. */
const night = (offset: number) => addDaysIso(T0, offset);
const ymd = (iso: string) => iso.replace(/-/g, '');

function ics(nights: string[], summary = 'Reserved'): string {
  // One VEVENT per contiguous run would be nicer, but the parser accepts one
  // event per night and the fixtures stay readable this way.
  const events = nights
    .map(
      (n) =>
        `BEGIN:VEVENT\r\nDTSTART:${ymd(n)}\r\nDTEND:${ymd(addDaysIso(n, 1))}\r\nSUMMARY:${summary}\r\nEND:VEVENT\r\n`
    )
    .join('');
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events}END:VCALENDAR\r\n`;
}

const AIRBNB = 'https://www.airbnb.com/calendar/ical/test-airbnb.ics';
const BOOKING = 'https://calendar.booking.com/test-booking.ics';
const AGODA = 'https://agoda.example/test-agoda.ics';
const DEAD = 'https://dead.example/gone.ics';

/** url -> nights it blocks, or null to make the fetch fail. */
let feeds: Record<string, string[] | null> = {};

beforeEach(() => {
  feeds = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const nightsForUrl = feeds[url];
      if (nightsForUrl === undefined || nightsForUrl === null) {
        return { ok: false, status: 404, text: async () => 'not found' } as unknown as Response;
      }
      return { ok: true, status: 200, text: async () => ics(nightsForUrl) } as unknown as Response;
    })
  );
});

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

/** PGlite hands DATE back as a Date; the driver on Postgres hands back a string. */
function isoOf(val: unknown): string {
  return val instanceof Date ? val.toISOString().slice(0, 10) : String(val).slice(0, 10);
}

async function lockedNights(): Promise<string[]> {
  const res = await dbQuery<{ stay_date: unknown; blocked_units: number }>(
    `SELECT stay_date, blocked_units FROM room_night_locks
     WHERE room_id = $1 AND blocked_units > 0 ORDER BY stay_date`,
    [roomId]
  );
  return res.rows.map((r) => isoOf(r.stay_date));
}

async function resetRoom() {
  await dbQuery('DELETE FROM room_night_locks WHERE room_id = $1', [roomId]);
  await dbQuery('DELETE FROM stay_room_ical_feeds WHERE room_id = $1', [roomId]);
  await dbQuery(
    `UPDATE stay_rooms SET ical_url = NULL, ical_sync_status = 'idle', ical_last_synced_at = NULL
     WHERE id = $1`,
    [roomId]
  );
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'vietnomad-ical-multi-'));
  process.env.PGLITE_DATA_DIR = tempDir;
  process.env.VIETNOMAD_DATA_DIR = tempDir;
  process.env.LOCAL_UPLOADS_DIR = mkdtempSync(join(tmpdir(), 'vietnomad-ical-uploads-'));
  process.env.DATABASE_URL = '';
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  await closeDb();
  await ensureDbReady();

  host = await fetchUser('host@vietnomad.demo');
  otherHost = await fetchUser('nomad@vietnomad.demo');
  const console = await getHostConsoleData(host);
  const stay = console.stays[0]!;
  stayId = stay.id;
  roomId = stay.rooms[0]!.id;
});

afterAll(async () => {
  await closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('multi-channel iCal import', () => {
  it('unions the nights of every channel the room imports', async () => {
    await resetRoom();
    feeds[AIRBNB] = [night(10), night(11), night(12)];
    feeds[BOOKING] = [night(12), night(13), night(14)];

    await upsertRoomIcalFeed(roomId, AIRBNB, 'Airbnb');
    await upsertRoomIcalFeed(roomId, BOOKING, 'Booking.com');
    const sync = await syncRoomIcalFeeds(roomId);

    expect(sync.feeds).toHaveLength(2);
    expect(sync.failedFeeds).toBe(0);
    // night(12) is on both channels and must be one locked night, not two.
    expect(sync.blockedDates).toEqual([night(10), night(11), night(12), night(13), night(14)]);
    expect(await lockedNights()).toEqual(sync.blockedDates);

    const stored = await listRoomIcalFeeds(roomId);
    expect(stored.map((f) => f.label)).toEqual(['Airbnb', 'Booking.com']);
    expect(stored.every((f) => (f.lastStatus ?? '').startsWith('synced'))).toBe(true);
    expect(stored.map((f) => f.blockedCount)).toEqual([3, 3]);
  });

  it('gives back exactly the nights a channel released', async () => {
    await resetRoom();
    feeds[AIRBNB] = [night(10), night(11)];
    feeds[BOOKING] = [night(20), night(21)];
    await upsertRoomIcalFeed(roomId, AIRBNB, 'Airbnb');
    await upsertRoomIcalFeed(roomId, BOOKING, 'Booking.com');
    await syncRoomIcalFeeds(roomId);
    expect(await lockedNights()).toEqual([night(10), night(11), night(20), night(21)]);

    // The Airbnb guest cancels: that channel's next export no longer holds them.
    feeds[AIRBNB] = [];
    const sync = await syncRoomIcalFeeds(roomId);
    expect(sync.blockedDates).toEqual([night(20), night(21)]);
    expect(await lockedNights()).toEqual([night(20), night(21)]);
  });

  it('keeps a night that two channels held once one of them releases it', async () => {
    await resetRoom();
    feeds[AIRBNB] = [night(10), night(11)];
    feeds[BOOKING] = [night(11)];
    await upsertRoomIcalFeed(roomId, AIRBNB, 'Airbnb');
    await upsertRoomIcalFeed(roomId, BOOKING, 'Booking.com');
    await syncRoomIcalFeeds(roomId);

    feeds[AIRBNB] = [night(10)];
    const sync = await syncRoomIcalFeeds(roomId);
    // night(11) was attributed to Airbnb, Airbnb let it go, Booking still holds
    // it — so it stays locked. This is the case the release/re-claim split in
    // syncRoomIcalFeeds exists for.
    expect(sync.blockedDates).toEqual([night(10), night(11)]);
    expect(await lockedNights()).toEqual([night(10), night(11)]);
  });

  it('keeps a dead channel locked and says which channel failed', async () => {
    await resetRoom();
    feeds[AIRBNB] = [night(10), night(11)];
    feeds[BOOKING] = [night(20)];
    await upsertRoomIcalFeed(roomId, AIRBNB, 'Airbnb');
    await upsertRoomIcalFeed(roomId, BOOKING, 'Booking.com');
    await syncRoomIcalFeeds(roomId);

    // Booking's feed 404s on the next run.
    feeds[BOOKING] = null;
    const sync = await syncRoomIcalFeeds(roomId);

    expect(sync.failedFeeds).toBe(1);
    // What the run learned: only the channel that answered.
    expect(sync.blockedDates).toEqual([night(10), night(11)]);
    // What the calendar holds: Airbnb's nights plus the ones Booking locked the
    // last time it answered. A 404 is not a cancellation.
    expect(await lockedNights()).toEqual([night(10), night(11), night(20)]);

    const booking = sync.feeds.find((f) => f.url === BOOKING)!;
    expect(booking.lastStatus).toContain('error:');
    expect(booking.lastStatus).toContain('404');
    expect(sync.feeds.find((f) => f.url === AIRBNB)!.lastStatus).toContain('synced');

    // The room-level mirror the catalogue reads reports the partial failure
    // instead of claiming everything synced.
    const room = await dbQuery<{ ical_url: string | null; ical_sync_status: string }>(
      'SELECT ical_url, ical_sync_status FROM stay_rooms WHERE id = $1',
      [roomId]
    );
    expect(room.rows[0]!.ical_sync_status).toContain('partial: 1/2 feeds failed');
    expect(room.rows[0]!.ical_url).toBe(AIRBNB);
  });

  it('never releases a host block or a night that has bookings', async () => {
    await resetRoom();
    const manualNight = night(30);
    const bookedNight = night(31);
    await dbQuery(
      `INSERT INTO room_night_locks (id, room_id, stay_date, booked_units, blocked_units)
       VALUES ($1, $2, $3::date, 0, 1), ($4, $2, $5::date, 1, 0)`,
      [crypto.randomUUID(), roomId, manualNight, crypto.randomUUID(), bookedNight]
    );

    feeds[AIRBNB] = [night(10)];
    await upsertRoomIcalFeed(roomId, AIRBNB, 'Airbnb');
    await syncRoomIcalFeeds(roomId);
    expect(await lockedNights()).toContain(manualNight);

    // The channel feed goes empty: the manual block must survive, and so must
    // the row of the night a booking sits on.
    feeds[AIRBNB] = [];
    await syncRoomIcalFeeds(roomId);
    expect(await lockedNights()).toContain(manualNight);
    const booked = await dbQuery<{ blocked_units: number; booked_units: number }>(
      'SELECT blocked_units, booked_units FROM room_night_locks WHERE room_id = $1 AND stay_date = $2::date',
      [roomId, bookedNight]
    );
    expect(booked.rows).toHaveLength(1);
    expect(Number(booked.rows[0]!.booked_units)).toBe(1);
  });

  it('re-claims the surviving channels when one is removed', async () => {
    await resetRoom();
    feeds[AIRBNB] = [night(10), night(11)];
    feeds[BOOKING] = [night(11), night(12)];
    await upsertRoomIcalFeed(roomId, AIRBNB, 'Airbnb');
    const bookingFeed = await upsertRoomIcalFeed(roomId, BOOKING, 'Booking.com');
    await syncRoomIcalFeeds(roomId);

    const result = await removeHostRoomIcalFeed(host, bookingFeed.id);
    expect(result.roomId).toBe(roomId);
    expect(result.sync.feeds).toHaveLength(1);
    expect(result.sync.blockedDates).toEqual([night(10), night(11)]);
    expect(await lockedNights()).toEqual([night(10), night(11)]);
  });

  it('caps the number of channels per room', async () => {
    await resetRoom();
    const urls = [AIRBNB, BOOKING, AGODA, DEAD, 'https://fifth.example/cal.ics'];
    for (let i = 0; i < MAX_ICAL_FEEDS_PER_ROOM; i += 1) {
      feeds[urls[i]!] = [night(40 + i)];
      await upsertRoomIcalFeed(roomId, urls[i]!, `Channel ${i + 1}`);
    }
    await expect(upsertRoomIcalFeed(roomId, urls[MAX_ICAL_FEEDS_PER_ROOM]!)).rejects.toThrow(
      /at most 4 external calendars/i
    );

    // Re-registering a channel already on the room is an update, not a new one.
    const again = await upsertRoomIcalFeed(roomId, AIRBNB, 'Airbnb chính');
    expect((await listRoomIcalFeeds(roomId)).filter((f) => f.url === AIRBNB)).toHaveLength(1);
    expect(again.label).toBe('Airbnb chính');
  });

  it('adopts a room registered before feeds existed', async () => {
    await resetRoom();
    feeds[AIRBNB] = [night(50), night(51)];
    // The legacy single-URL shape: a room with stay_rooms.ical_url and no feed
    // row, which is what every already-syncing room looked like pre-0031 (the
    // migration backfills these; this covers a room that somehow has none).
    await dbQuery('UPDATE stay_rooms SET ical_url = $1 WHERE id = $2', [AIRBNB, roomId]);
    const result = await syncRoomIcalFeed(roomId);

    expect(result.blockedDatesCount).toBe(2);
    expect(result.blockedDates).toEqual([night(50), night(51)]);
    expect(await listRoomIcalFeeds(roomId)).toHaveLength(1);

    // Adding a second channel through the legacy entry point unions rather than
    // replaces, which is the behaviour the old single column could not express.
    feeds[BOOKING] = [night(52)];
    const second = await syncRoomIcalFeed(roomId, BOOKING);
    expect(second.blockedDates).toEqual([night(50), night(51), night(52)]);
    expect(await listRoomIcalFeeds(roomId)).toHaveLength(2);
  });

  it('refuses a feed URL that is not http(s) and keeps the host gate', async () => {
    await resetRoom();
    await expect(upsertRoomIcalFeed(roomId, 'file:///etc/passwd')).rejects.toThrow(
      /Valid http\(s\) iCal/i
    );
    await expect(upsertRoomIcalFeed(roomId, '   ')).rejects.toThrow(/Valid http\(s\) iCal/i);

    feeds[AIRBNB] = [night(60)];
    await addHostRoomIcalFeed(host, roomId, AIRBNB, 'Airbnb');
    await expect(addHostRoomIcalFeed(otherHost, roomId, BOOKING, 'Booking')).rejects.toThrow(
      /Not your property|not found/i
    );
    await expect(syncHostRoomIcalFeeds(otherHost, roomId)).rejects.toThrow(
      /Not your property|not found/i
    );
    expect(await listRoomIcalFeeds(roomId)).toHaveLength(1);
  });

  it('warns instead of silently saving a feed that cannot be fetched', async () => {
    await resetRoom();
    feeds[DEAD] = null;
    const result = await addHostRoomIcalFeed(host, roomId, DEAD, 'Kênh cũ');
    expect(result.warning).toContain('error:');
    // The feed stays registered with its own error, so the host can see which
    // channel is broken and the daily cron keeps retrying it.
    expect(result.feed.lastStatus).toContain('error:');
    expect(await listRoomIcalFeeds(roomId)).toHaveLength(1);
    expect(result.sync.blockedDatesCount).toBe(0);

    const roomStay = await dbQuery<{ stay_id: string }>(
      'SELECT stay_id FROM stay_rooms WHERE id = $1',
      [roomId]
    );
    expect(String(roomStay.rows[0]!.stay_id)).toBe(stayId);
  });
});
