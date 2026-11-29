import { getConfig } from '@/lib/config';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { retryPendingBookingNotifications } from '@/modules/notification-outbox';
import { runJourneyNotifications } from '@/modules/journey-notifications';
import { runServiceRequestReminders } from '@/modules/stay-extras';
import { expireStaleStayExtensions } from '@/modules/stay-extensions';

async function handleCron(req: Request) {
  try {
    const secret = getConfig().cronSecret;
    if (secret) {
      const auth = req.headers.get('authorization');
      if (auth !== `Bearer ${secret}`) {
        throw new AppError('UNAUTHORIZED', 'Invalid cron authorization token.');
      }
    }
    const summary = await runServiceRequestReminders();
    // Journey milestones (P3): enqueue what is due in each stay's timezone,
    // cancel what no longer applies (cancel / no-show / re-dated), then send.
    // Sequential on purpose: one worker, no concurrent sweep on a daily cron.
    const journey = await runJourneyNotifications();
    // P5B: expire extension requests the host never answered, and release the
    // room holds guests did not pay within the hold window.
    const extensions = await expireStaleStayExtensions();
    // Retry queued notifications (journey + action) that failed at send time.
    // Rides on the existing daily Hobby cron so no extra schedule is needed.
    const notifications = await retryPendingBookingNotifications();
    return okJson({ ok: true, ...summary, journey, extensions, notifications });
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
