import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { PLACEMENT_KEYS } from '@/modules/platform-settings';
import { createSponsorshipOrder, getPromotionOptions } from '@/modules/sponsorships';

const placementEnum = z.enum(PLACEMENT_KEYS as [string, ...string[]]);

const schema = z.object({
  stayId: z.string().uuid(),
  placement: placementEnum,
  days: z.number().int().positive(),
  /** Optional start date; empty means "start when the payment confirms". */
  scheduledStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});

/**
 * Promotion module of the host console: what may be promoted, which placements
 * are on sale with a free slot, and the host's own campaigns. Registration is
 * voluntary and separate from listing creation and editing.
 */
export async function GET() {
  try {
    const user = await requireRole(['host', 'admin']);
    const options = await getPromotionOptions(user.id);
    return okJson({ promotions: options });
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
      throw new AppError(
        'VALIDATION_ERROR',
        'Choose a stay, an advertising placement and a period to register.'
      );
    }
    const order = await createSponsorshipOrder(user, {
      stayId: parsed.data.stayId,
      placement: parsed.data.placement as (typeof PLACEMENT_KEYS)[number],
      days: parsed.data.days,
      scheduledStart: parsed.data.scheduledStart ?? null,
    });
    return okJson({ sponsorship: order }, 201);
  } catch (err) {
    return errJson(err);
  }
}
