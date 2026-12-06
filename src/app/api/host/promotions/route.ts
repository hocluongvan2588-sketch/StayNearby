import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import {
  createSponsorshipOrder,
  getPromotionEligibilityForHost,
  listHostCampaigns,
} from '@/modules/sponsorships';

const schema = z.object({
  stayId: z.string().uuid(),
  days: z.number().int().positive(),
});

/**
 * Promotion console for hosts: what may be promoted, what is running, what
 * ran before. Registration is voluntary and separate from listing editing.
 */
export async function GET() {
  try {
    const user = await requireRole(['host', 'admin']);
    const [{ eligibility, config }, campaigns] = await Promise.all([
      getPromotionEligibilityForHost(user.id),
      listHostCampaigns(user.id),
    ]);
    return okJson({ eligibility, config, campaigns });
  } catch (err) {
    return errJson(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRole(['host', 'admin']);
    const raw = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Choose a stay and a package to register.');
    }
    const order = await createSponsorshipOrder(user, parsed.data.stayId, parsed.data.days);
    return okJson({ sponsorship: order }, 201);
  } catch (err) {
    return errJson(err);
  }
}
