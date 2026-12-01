import { z } from 'zod';
import { requireUser } from '@/lib/auth/session';
import { MAX_NIGHTS, MIN_NIGHTS_TECHNICAL } from '@/lib/business-rules';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { issueQuote } from '@/modules/checkout-quote';

/**
 * P9A — price the current selection on the server and hand back a signed,
 * expiring quote. The guest reviews these exact numbers; the confirm step
 * refuses to book if the listing moved in the meantime.
 */
const schema = z.object({
  stayId: z.string().uuid(),
  roomId: z.string().uuid(),
  packageId: z.string().uuid(),
  checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nights: z.number().int().min(MIN_NIGHTS_TECHNICAL).max(MAX_NIGHTS),
  guestsCount: z.number().int().min(1).max(10).default(1),
  // Who is coming. Optional: an old client simply sends the head count.
  adultsCount: z.number().int().min(1).max(10).optional(),
  childrenCount: z.number().int().min(0).max(10).optional(),
  infantsCount: z.number().int().min(0).max(5).optional(),
  petsCount: z.number().int().min(0).max(5).optional(),
  applyVatFree: z.boolean().optional(),
  useRewardCredit: z.boolean().optional(),
  promotionCode: z.string().max(40).optional(),
  extrasSelection: z
    .array(z.object({ serviceId: z.string().uuid(), quantity: z.number().int().min(1).max(20) }))
    .max(10)
    .optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = schema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Invalid booking selection.');
    }
    const issued = await issueQuote(user, parsed.data);
    return okJson({ ...issued });
  } catch (err) {
    return errJson(err);
  }
}
