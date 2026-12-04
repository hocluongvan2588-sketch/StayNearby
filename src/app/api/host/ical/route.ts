import { z } from 'zod';
import { requireUser } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import {
  addHostRoomIcalFeed,
  listHostRoomIcalFeeds,
  removeHostRoomIcalFeed,
  syncHostRoomIcalFeeds,
} from '@/modules/host';

/**
 * External calendar import — one feed per channel.
 *
 * A room listed on both Airbnb and Booking.com has two calendars and each
 * platform only exports its own, so this route takes a list rather than a
 * single URL: POST adds (or re-points) one channel and syncs all of them,
 * DELETE stops importing one and re-syncs so the remaining channels re-claim
 * the nights they still hold. GET returns the room's feeds with their own last
 * status, because "the calendar synced" is only true per channel.
 */
const addSchema = z.object({
  roomId: z.string().uuid(),
  // Omitted = "re-sync the feeds this room already has", which is what the
  // calendar's sync-all button and the daily cron mean.
  icalUrl: z.string().max(1000).optional(),
  label: z.string().max(60).optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const roomId = new URL(req.url).searchParams.get('roomId');
    if (!roomId) throw new AppError('VALIDATION_ERROR', 'roomId is required.');
    const feeds = await listHostRoomIcalFeeds(user, roomId);
    return okJson({ feeds });
  } catch (err) {
    return errJson(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const raw = await req.json().catch(() => ({}));
    const parsed = addSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Valid room ID and iCal feed URL required.');
    }
    if (!parsed.data.icalUrl) {
      return okJson(await syncHostRoomIcalFeeds(user, parsed.data.roomId));
    }
    const result = await addHostRoomIcalFeed(
      user,
      parsed.data.roomId,
      parsed.data.icalUrl,
      parsed.data.label ?? ''
    );
    return okJson(result, 201);
  } catch (err) {
    return errJson(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireUser();
    const feedId = new URL(req.url).searchParams.get('feedId');
    if (!feedId) throw new AppError('VALIDATION_ERROR', 'feedId is required.');
    const result = await removeHostRoomIcalFeed(user, feedId);
    return okJson(result);
  } catch (err) {
    return errJson(err);
  }
}
