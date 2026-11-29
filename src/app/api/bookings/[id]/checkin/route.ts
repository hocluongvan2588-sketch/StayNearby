import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { confirmStayCheckIn } from '@/modules/booking-lifecycle';

const bodySchema = z
  .object({
    // Admins may confirm on either side; guests/hosts are locked to their own.
    side: z.enum(['guest', 'host']).optional(),
  })
  .optional();

/**
 * Explicit check-in confirmation. Guests confirm their own arrival; hosts
 * confirm the handover (and record direct rent settlement). Never triggered
 * by the calendar date alone.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(['nomad', 'host', 'admin']);
    const { id } = await context.params;
    const raw = await req.json().catch(() => null);
    const parsed = bodySchema.safeParse(raw ?? undefined);
    if (!parsed.success) {
      return okJson({ ok: false, error: { message: 'Invalid payload.' } }, 400);
    }
    const result = await confirmStayCheckIn(actor, id, parsed.data?.side);
    return okJson({ ok: true, journey: result });
  } catch (err) {
    return errJson(err);
  }
}
