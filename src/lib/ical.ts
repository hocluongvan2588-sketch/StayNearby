import crypto from 'node:crypto';
import { MAX_ICAL_FEEDS_PER_ROOM } from './business-rules';
import { addDaysIso, enumerateStayNights, getTodayIsoVietnam, isValidIsoDate } from './dates';
import { dbQuery, dbTransaction, toNum } from './db';
import { AppError } from './errors';

export interface IcalBlockedRange {
  startIso: string;
  endIso: string;
  summary: string;
}

function parseIcalDateToken(raw: string): string | null {
  const clean = raw.trim().replace(/^.*:/, '');
  const match = clean.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!match) return null;
  const iso = `${match[1]}-${match[2]}-${match[3]}`;
  return isValidIsoDate(iso) ? iso : null;
}

export function parseIcalBlockedDates(icsText: string): {
  ranges: IcalBlockedRange[];
  blockedDates: string[];
} {
  // Unfold RFC 5545 folded lines
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const ranges: IcalBlockedRange[] = [];
  const dateSet = new Set<string>();
  const today = getTodayIsoVietnam();
  const maxHorizon = addDaysIso(today, 365);

  let inEvent = false;
  let dtStart: string | null = null;
  let dtEnd: string | null = null;
  let summary = 'External Calendar Block';

  for (const line of lines) {
    if (line.startsWith('BEGIN:VEVENT')) {
      inEvent = true;
      dtStart = null;
      dtEnd = null;
      summary = 'External Calendar Block';
      continue;
    }

    if (line.startsWith('END:VEVENT')) {
      if (inEvent && dtStart) {
        const effectiveEnd = dtEnd && dtEnd > dtStart ? dtEnd : addDaysIso(dtStart, 1);
        ranges.push({ startIso: dtStart, endIso: effectiveEnd, summary });
        const nights = enumerateStayNights(dtStart, effectiveEnd);
        for (const night of nights) {
          if (night >= today && night <= maxHorizon) {
            dateSet.add(night);
          }
        }
      }
      inEvent = false;
      continue;
    }

    if (!inEvent) continue;
    if (line.startsWith('DTSTART')) {
      dtStart = parseIcalDateToken(line);
    } else if (line.startsWith('DTEND')) {
      dtEnd = parseIcalDateToken(line);
    } else if (line.startsWith('SUMMARY:')) {
      summary = line.slice('SUMMARY:'.length).trim() || summary;
    }
  }

  return {
    ranges,
    blockedDates: Array.from(dateSet).sort(),
  };
}

/* ---------------------------------------------------------------------------
 * Importing external calendars.
 *
 * A room is usually listed on more than one channel, and each channel exports
 * its OWN .ics: Airbnb's feed carries Airbnb bookings plus whatever the host
 * imported into Airbnb, Booking's carries Booking's. Unless the host has
 * cross-synced the two inside one of them, a single feed is blind to the other
 * channel — and a blind calendar double-books a guest. So a room can register
 * one feed per channel (`stay_room_ical_feeds`) and a sync unions them.
 *
 * Two rules make the union safe:
 *
 *  - A feed that fails to answer keeps the nights it locked last time. A
 *    timeout on Airbnb's side is not the guest's cancellation, and freeing the
 *    night on a network error is how a double booking happens.
 *  - Locks carry `ical_feed_id`, so a re-sync can give back exactly the nights
 *    a channel released — without touching a host's manual block
 *    (`ical_feed_id IS NULL`, `blocked_units > 0`) or a night that already has
 *    `booked_units` on it. Those rows survive with blocked_units reset to 0.
 * ------------------------------------------------------------------------- */

export interface RoomIcalFeed {
  id: string;
  roomId: string;
  url: string;
  /** Host's own name for the channel, e.g. "Airbnb" or "Booking.com". */
  label: string;
  lastSyncedAt: string | null;
  lastStatus: string | null;
  blockedCount: number;
}

export interface RoomIcalSyncResult {
  roomId: string;
  feeds: RoomIcalFeed[];
  /** Union of the nights every answering feed blocks, today..+365. */
  blockedDates: string[];
  blockedDatesCount: number;
  /** Feeds that did not answer this run; their locks were left alone. */
  failedFeeds: number;
  syncedAt: string;
}

interface FeedRow {
  [key: string]: unknown;
  id: string;
  room_id: string;
  url: string;
  label: string | null;
  last_synced_at: string | null;
  last_status: string | null;
  blocked_count: number | string | null;
}

const FEED_COLUMNS = `id, room_id, url, label, last_synced_at, last_status, blocked_count`;

function mapFeed(row: FeedRow): RoomIcalFeed {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    url: String(row.url),
    label: row.label ? String(row.label) : '',
    lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
    lastStatus: row.last_status === null || row.last_status === undefined ? null : String(row.last_status),
    blockedCount: toNum(row.blocked_count, 0),
  };
}

function assertIcalUrl(rawUrl: string): string {
  const target = (rawUrl ?? '').trim();
  if (!target || (!target.startsWith('http://') && !target.startsWith('https://'))) {
    throw new AppError('VALIDATION_ERROR', 'Valid http(s) iCal (.ics) feed URL required.');
  }
  if (target.length > 1000) {
    throw new AppError('VALIDATION_ERROR', 'iCal feed URL is too long.');
  }
  return target;
}

export { MAX_ICAL_FEEDS_PER_ROOM };

export async function listRoomIcalFeeds(roomId: string): Promise<RoomIcalFeed[]> {
  const res = await dbQuery<FeedRow>(
    `SELECT ${FEED_COLUMNS} FROM stay_room_ical_feeds
     WHERE room_id = $1 ORDER BY created_at, id`,
    [roomId]
  );
  return res.rows.map(mapFeed);
}

/**
 * Register a channel's calendar for a room, or re-point an existing feed at a
 * new URL. Idempotent on (room, url): registering the same feed twice updates
 * the label instead of adding a second copy of the same nights.
 */
export async function upsertRoomIcalFeed(
  roomId: string,
  url: string,
  label = ''
): Promise<RoomIcalFeed> {
  const target = assertIcalUrl(url);
  const cleanLabel = label.trim().slice(0, 60);

  const roomRes = await dbQuery<{ id: string }>('SELECT id FROM stay_rooms WHERE id = $1', [
    roomId,
  ]);
  if (!roomRes.rows[0]) throw new AppError('NOT_FOUND', 'Room not found.');

  const existing = await dbQuery<FeedRow>(
    `SELECT ${FEED_COLUMNS} FROM stay_room_ical_feeds WHERE room_id = $1 AND url = $2`,
    [roomId, target]
  );
  if (existing.rows[0]) {
    if (!cleanLabel || String(existing.rows[0].label ?? '') === cleanLabel) {
      return mapFeed(existing.rows[0]);
    }
    const updated = await dbQuery<FeedRow>(
      `UPDATE stay_room_ical_feeds SET label = $1
       WHERE id = $2 RETURNING ${FEED_COLUMNS}`,
      [cleanLabel, existing.rows[0].id]
    );
    return mapFeed(updated.rows[0]!);
  }

  const countRes = await dbQuery<{ n: number | string }>(
    'SELECT COUNT(*)::int AS n FROM stay_room_ical_feeds WHERE room_id = $1',
    [roomId]
  );
  if (toNum(countRes.rows[0]?.n, 0) >= MAX_ICAL_FEEDS_PER_ROOM) {
    throw new AppError(
      'VALIDATION_ERROR',
      `A room can import at most ${MAX_ICAL_FEEDS_PER_ROOM} external calendars.`
    );
  }

  const created = await dbQuery<FeedRow>(
    `INSERT INTO stay_room_ical_feeds (id, room_id, url, label)
     VALUES ($1, $2, $3, $4) RETURNING ${FEED_COLUMNS}`,
    [crypto.randomUUID(), roomId, target, cleanLabel]
  );
  return mapFeed(created.rows[0]!);
}

/**
 * Stop importing a channel. Its locks cascade away with the feed row, so the
 * caller re-syncs the room afterwards: any night another channel still blocks
 * comes straight back, and a night only this channel held is released.
 */
export async function removeRoomIcalFeed(feedId: string): Promise<{ roomId: string }> {
  const res = await dbQuery<{ room_id: string }>(
    'DELETE FROM stay_room_ical_feeds WHERE id = $1 RETURNING room_id',
    [feedId]
  );
  const row = res.rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'iCal feed not found.');
  return { roomId: String(row.room_id) };
}

/** Air/Booking answer in well under a second; 8s is already generous. */
const ICAL_FETCH_TIMEOUT_MS = 8000;

/**
 * The host reads this string verbatim in the calendar panel, so it has to name
 * the problem in plain words. `AbortError: This operation was aborted` and
 * `fetch failed` tell a host nothing about which of their two links to fix.
 */
function describeIcalFetchError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? 'unknown error');
  const name = err instanceof Error ? err.name : '';
  if (name === 'AbortError' || /abort/i.test(message)) {
    return `the calendar server did not answer within ${ICAL_FETCH_TIMEOUT_MS / 1000}s`;
  }
  const http = /^HTTP (\d{3})$/.exec(message);
  if (http) {
    return `the calendar server answered HTTP ${http[1]} — the link may have expired`;
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT|network|ssl|certificate/i.test(message)) {
    return 'the calendar server could not be reached — check the link is still valid';
  }
  return message.slice(0, 160);
}

async function fetchIcsBody(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ICAL_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'text/calendar, text/plain' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function syncRoomIcalFeeds(roomId: string): Promise<RoomIcalSyncResult> {
  const roomRes = await dbQuery<{ id: string; units_total: number }>(
    'SELECT id, units_total FROM stay_rooms WHERE id = $1',
    [roomId]
  );
  const room = roomRes.rows[0];
  if (!room) throw new AppError('NOT_FOUND', 'Room not found.');

  const feeds = await listRoomIcalFeeds(roomId);
  const syncedAt = new Date().toISOString();

  if (feeds.length === 0) {
    // Nothing left to import: clear the legacy mirror the catalogue still reads.
    await dbQuery(
      `UPDATE stay_rooms SET ical_url = NULL, ical_sync_status = 'idle', ical_last_synced_at = NOW()
       WHERE id = $1`,
      [roomId]
    );
    return { roomId, feeds: [], blockedDates: [], blockedDatesCount: 0, failedFeeds: 0, syncedAt };
  }

  // Phase 1 — fetch. Done outside the transaction so a slow channel cannot hold
  // row locks open, and so one dead feed never blocks the others.
  const fetched = await Promise.all(
    feeds.map(async (feed) => {
      try {
        const parsed = parseIcalBlockedDates(await fetchIcsBody(feed.url));
        return { feed, dates: parsed.blockedDates, error: null as string | null };
      } catch (err) {
        return {
          feed,
          dates: null,
          error: describeIcalFetchError(err),
        };
      }
    })
  );

  const unitsTotal = toNum(room.units_total, 1);
  const union = new Set<string>();
  for (const item of fetched) {
    for (const date of item.dates ?? []) union.add(date);
  }

  await dbTransaction(async (tx) => {
    // Phase 2a — release. Every answering feed gives back all of its own nights
    // first; phase 2b re-claims the ones it still holds. Splitting it this way
    // keeps the result independent of feed order when two channels block the
    // same night, and a feed that errored is simply skipped: its nights stay
    // locked until it answers again.
    for (const item of fetched) {
      if (item.dates === null) continue;
      await tx.query(
        `UPDATE room_night_locks SET blocked_units = 0, ical_feed_id = NULL
         WHERE ical_feed_id = $1 AND booked_units > 0`,
        [item.feed.id]
      );
      await tx.query('DELETE FROM room_night_locks WHERE ical_feed_id = $1', [item.feed.id]);
    }

    // Phase 2b — re-claim, attributing each night to the first feed that holds
    // it (COALESCE keeps an existing attribution, so feeds cannot steal nights
    // from each other mid-run).
    for (const item of fetched) {
      if (item.dates === null) continue;
      for (const dateIso of item.dates) {
        await tx.query(
          `INSERT INTO room_night_locks (id, room_id, stay_date, booked_units, blocked_units, ical_feed_id)
           VALUES ($1, $2, $3::date, 0, $4, $5)
           ON CONFLICT (room_id, stay_date)
           DO UPDATE SET
             blocked_units = GREATEST(room_night_locks.blocked_units, GREATEST(0, $4 - room_night_locks.booked_units)),
             ical_feed_id = COALESCE(room_night_locks.ical_feed_id, EXCLUDED.ical_feed_id)`,
          [crypto.randomUUID(), roomId, dateIso, unitsTotal, item.feed.id]
        );
      }
    }

    for (const item of fetched) {
      await tx.query(
        `UPDATE stay_room_ical_feeds
         SET last_synced_at = NOW(), last_status = $1, blocked_count = $2
         WHERE id = $3`,
        [
          item.dates === null
            ? `error: ${item.error}`
            : `synced (${item.dates.length} dates locked)`,
          item.dates?.length ?? item.feed.blockedCount,
          item.feed.id,
        ]
      );
    }

    // The catalogue and the host console still read one status per room, so the
    // feeds are mirrored onto stay_rooms: first feed's URL, and the worst outcome
    // of the run — all failed reads as the old single-feed error did, a partial
    // failure says so instead of pretending everything synced.
    const failures = fetched.filter((item) => item.dates === null);
    const mirrorStatus =
      failures.length === 0
        ? `synced (${union.size} dates locked)`
        : failures.length === fetched.length
          ? `error: ${failures[0]!.error}`
          : `partial: ${failures.length}/${fetched.length} feeds failed (${union.size} dates locked)`;
    await tx.query(
      `UPDATE stay_rooms SET ical_url = $1, ical_last_synced_at = NOW(), ical_sync_status = $2
       WHERE id = $3`,
      [feeds[0]!.url, mirrorStatus, roomId]
    );
  });

  const blockedDates = Array.from(union).sort();
  return {
    roomId,
    feeds: await listRoomIcalFeeds(roomId),
    blockedDates,
    blockedDatesCount: blockedDates.length,
    failedFeeds: fetched.filter((item) => item.dates === null).length,
    syncedAt,
  };
}

/**
 * Adopt a room's legacy single `stay_rooms.ical_url` as a feed row, then sync
 * every feed the room has. Kept as the entry point the host API and the daily
 * cron call, so a room registered before feeds existed keeps working and a room
 * with three channels syncs all three.
 */
export async function syncRoomIcalFeed(
  roomId: string,
  overrideUrl?: string
): Promise<{
  roomId: string;
  icalUrl: string;
  blockedDatesCount: number;
  blockedDates: string[];
  syncedAt: string;
}> {
  const roomRes = await dbQuery<{ id: string; ical_url: string | null }>(
    'SELECT id, ical_url FROM stay_rooms WHERE id = $1',
    [roomId]
  );
  const room = roomRes.rows[0];
  if (!room) throw new AppError('NOT_FOUND', 'Room not found.');

  const wanted = (overrideUrl ?? room.ical_url ?? '').trim();
  if (!wanted) {
    throw new AppError('VALIDATION_ERROR', 'Valid http(s) iCal (.ics) feed URL required.');
  }
  assertIcalUrl(wanted);
  await upsertRoomIcalFeed(roomId, wanted);

  const result = await syncRoomIcalFeeds(roomId);
  if (result.failedFeeds === result.feeds.length && result.feeds.length > 0) {
    const failed = result.feeds.find((feed) => (feed.lastStatus ?? '').startsWith('error:'));
    throw new AppError(
      'UNAVAILABLE',
      `Failed to fetch iCal feed from ${wanted}: ${
        failed?.lastStatus?.replace(/^error: /, '') ?? 'network error'
      }`,
      502
    );
  }
  return {
    roomId,
    icalUrl: wanted,
    blockedDatesCount: result.blockedDatesCount,
    blockedDates: result.blockedDates,
    syncedAt: result.syncedAt,
  };
}

export async function syncAllRegisteredIcals() {
  const res = await dbQuery<{ room_id: string }>(
    `SELECT DISTINCT f.room_id FROM stay_room_ical_feeds f
     UNION
     SELECT sr.id FROM stay_rooms sr
     WHERE sr.ical_url IS NOT NULL AND TRIM(sr.ical_url) <> ''`
  );

  const results: Array<{ roomId: string; status: string; blockedDatesCount?: number }> = [];
  for (const row of res.rows) {
    try {
      const synced = await syncRoomIcalFeed(String(row.room_id));
      results.push({
        roomId: String(row.room_id),
        status: 'ok',
        blockedDatesCount: synced.blockedDatesCount,
      });
    } catch (err) {
      results.push({
        roomId: String(row.room_id),
        status: err instanceof Error ? err.message : 'error',
      });
    }
  }
  return results;
}
