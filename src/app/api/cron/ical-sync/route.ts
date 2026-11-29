import { assertCronAuthorized } from '@/lib/cron-auth';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { syncAllRegisteredIcals } from '@/lib/ical';

async function handleCron(req: Request) {
  try {
    assertCronAuthorized(req);
    const summary = await syncAllRegisteredIcals();
    return okJson({ ok: true, ...summary });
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
