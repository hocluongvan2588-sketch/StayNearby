import { errJson, okJson } from '@/lib/http';
import { requireAdminPermission } from '@/modules/admin-rbac';
import { auditCampaignDelivery, notifyDeliveryAlerts } from '@/modules/promotion-integrity';

/**
 * Runs the delivery check on demand instead of waiting for the daily job.
 *
 * It looks and it tells: every running campaign is checked against the facts
 * that decide whether its listing can appear on the placement that was bought,
 * the host and the admins hear about it once per unresolved problem, and no
 * campaign is paused, extended or refunded. Those are decisions under
 * docs/PROMOTION_LIFECYCLE_PROPOSAL.md, not side effects of a check.
 */
export async function POST() {
  try {
    await requireAdminPermission('campaigns', 'edit');
    const audit = await auditCampaignDelivery();
    const notified = await notifyDeliveryAlerts(audit.alertsRaised);
    return okJson({ ...audit, ...notified });
  } catch (err) {
    return errJson(err);
  }
}
