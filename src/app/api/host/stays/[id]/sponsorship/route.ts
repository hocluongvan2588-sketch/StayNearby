import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { createSponsorshipOrder } from '@/modules/sponsorships';

const schema = z.object({
  days: z.literal(7).or(z.literal(14)).or(z.literal(30)),
});

/**
 * Featured Stay self-serve: open a sponsorship order for one of the host's
 * own listings. The order stays unpaid until the host completes it through
 * the shared payment gateway (purpose stay_sponsorship).
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireRole(['host', 'admin']);
    const { id } = await params;
    const raw = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Featured placement runs 7, 14 or 30 days.');
    }
    const order = await createSponsorshipOrder(user, id, parsed.data.days);
    return okJson({ sponsorship: order }, 201);
  } catch (err) {
    return errJson(err);
  }
}
