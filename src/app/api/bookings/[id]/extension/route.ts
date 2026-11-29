import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { createStayExtensionRequest } from '@/modules/stay-extensions';

const bodySchema = z.object({
  requestedCheckOut: z.string().min(10).max(10),
  guestNote: z.string().max(500).optional(),
  // P8 — the guest must re-confirm costs/rules for the extra nights.
  acceptedPolicy: z.literal(true),
});

/** Guest submits a stay-extension request (P5B). */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireRole(['nomad', 'admin']);
    const { id } = await context.params;
    const raw = await req.json().catch(() => null);
    const parsed = bodySchema.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'A valid new check-out date is required.');
    }
    const result = await createStayExtensionRequest(actor, id, parsed.data);
    return okJson(result, 201);
  } catch (err) {
    return errJson(err);
  }
}
