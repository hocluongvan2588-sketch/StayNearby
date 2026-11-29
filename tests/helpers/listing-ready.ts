import type { SessionUser } from '@/lib/auth/session';
import { dbQuery } from '@/lib/db';
import { EMPTY_ITEM, EMPTY_LIVING_COSTS, type LivingCosts } from '@/lib/living-costs';
import { updateHostStayConfiguration } from '@/modules/host';

/**
 * P8 fixture helper: a NEW listing cannot be sent for review until the four
 * mandatory declarations exist (electricity, water, internet, deposit yes/no)
 * and every room states its own private area. Drafts stay free-form.
 *
 * Tests that are about other rules call this first so they keep testing their
 * own subject instead of the declaration gate.
 */
export async function makeListingReadyForReview(
  host: SessionUser,
  stayId: string
): Promise<LivingCosts> {
  const costs: LivingCosts = {
    version: 1,
    items: {
      electricity: { ...EMPTY_ITEM, mode: 'included' },
      water: { ...EMPTY_ITEM, mode: 'included' },
      internet: { ...EMPTY_ITEM, mode: 'included' },
    },
    other: [],
    deposit: { ...EMPTY_LIVING_COSTS.deposit, required: false },
  };
  await updateHostStayConfiguration(host, stayId, { livingCosts: costs });
  await dbQuery(
    `UPDATE stay_rooms SET area_sqm = COALESCE(area_sqm, 28) WHERE stay_id = $1`,
    [stayId]
  );
  return costs;
}
