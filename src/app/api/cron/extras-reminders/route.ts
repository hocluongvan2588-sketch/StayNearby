import { assertCronAuthorized } from '@/lib/cron-auth';
import { errJson, okJson } from '@/lib/http';
import { retryPendingBookingNotifications } from '@/modules/notification-outbox';
import { runJourneyNotifications } from '@/modules/journey-notifications';
import { runServiceRequestReminders } from '@/modules/stay-extras';
import { expireStaleStayExtensions } from '@/modules/stay-extensions';
import { expireAbandonedBookingHolds } from '@/modules/bookings';
import { downgradeExpiredMemberships } from '@/modules/membership-lifecycle';
import { pruneRateLimitBuckets } from '@/lib/rate-limit-store';

async function handleCron(req: Request) {
  try {
    assertCronAuthorized(req);
    const summary = await runServiceRequestReminders();
    // Journey milestones (P3): enqueue what is due in each stay's timezone,
    // cancel what no longer applies (cancel / no-show / re-dated), then send.
    // Sequential on purpose: one worker, no concurrent sweep on a daily cron.
    const journey = await runJourneyNotifications();
    // P5B: expire extension requests the host never answered, and release the
    // room holds guests did not pay within the hold window.
    const extensions = await expireStaleStayExtensions();
    // P9A: payment windows that lapsed release their room nights and close the
    // abandoned booking, so nothing is held beyond the checkout session.
    const lapsedBookings = await expireAbandonedBookingHolds();
    // Memberships whose twelve months ran out: entitlement already stops at
    // read time, this keeps the stored tier honest for every report that counts
    // members. Earned reward credit is left alone.
    const memberships = await downgradeExpiredMemberships();
    // P9B: old login/registration counters must not accumulate forever.
    const prunedRateLimits = await pruneRateLimitBuckets().catch(() => 0);
    // Retry queued notifications (journey + action) that failed at send time.
    // Rides on the existing daily Hobby cron so no extra schedule is needed.
    const notifications = await retryPendingBookingNotifications();
    return okJson({
      ok: true,
      ...summary,
      journey,
      extensions,
      lapsedBookings,
      memberships,
      prunedRateLimits,
      notifications,
    });
  } catch (err) {
    return errJson(err);
  }
}

export async function GET(req: Request) {
  return handleCron(req);
}

export async function POST(req: Request) {
  return handleCron(req);
}
