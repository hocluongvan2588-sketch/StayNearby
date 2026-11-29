import { getConfig } from '@/lib/config';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { retryPendingBookingNotifications } from '@/modules/notification-outbox';
import { runServiceRequestReminders } from '@/modules/stay-extras';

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
    // Retry queued action notifications that failed at send time. Rides on the
    // existing daily Hobby cron so no extra schedule is needed.
    const notifications = await retryPendingBookingNotifications();
    return okJson({ ok: true, ...summary, notifications });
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
