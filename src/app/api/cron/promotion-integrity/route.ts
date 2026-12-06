import { assertCronAuthorized } from '@/lib/cron-auth';
import { errJson, okJson } from '@/lib/http';
import { runDeliveryIntegrityJob } from '@/modules/promotion-integrity';

/**
 * Daily check that every running campaign can really be delivered on the
 * placement it was bought for, and that the host and the admins hear about the
 * ones that cannot.
 *
 * The job only looks and only tells: it never pauses a campaign, never extends
 * one, never moves money. What should happen to a campaign that cannot be
 * delivered is a policy decision, written up for the owner in
 * docs/PROMOTION_LIFECYCLE_PROPOSAL.md and not implemented until it is approved.
 */
async function handleCron(req: Request) {
  try {
    assertCronAuthorized(req);
    const result = await runDeliveryIntegrityJob();
    return okJson({ ok: true, ...result });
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
