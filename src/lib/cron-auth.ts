import { getConfig } from '@/lib/config';
import { AppError } from '@/lib/errors';
import { secureCompare } from '@/lib/secure-compare';

/**
 * Cron endpoint authentication (P6 §5).
 *
 * Every scheduled job must present `Authorization: Bearer <CRON_SECRET>`.
 * Fail-closed in production: if the secret is missing the job is disabled
 * (503) instead of leaving publicly triggerable sweeps open.
 * Local dev/test keeps working without a secret so the app can boot offline.
 */
export function assertCronAuthorized(req: Request): void {
  const secret = getConfig().cronSecret;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new AppError(
        'UNCONFIGURED',
        'CRON_SECRET is not configured — cron endpoints are disabled.',
        503,
      );
    }
    return;
  }
  const header = req.headers.get('authorization') ?? '';
  const token = header.replace(/^Bearer\s+/i, '').trim();
  if (!secureCompare(token, secret)) {
    throw new AppError('UNAUTHORIZED', 'Invalid cron authorization token.', 401);
  }
}
