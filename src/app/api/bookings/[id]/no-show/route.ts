import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { reportNoShow } from '@/modules/booking-lifecycle';

const bodySchema = z.object({ note: z.string().min(4).max(500) });

/** Explicit no-show report by host/admin — never inferred automatically. */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(['host', 'admin']);
    const { id } = await context.params;
    const raw = await req.json().catch(() => null);
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return okJson({ ok: false, error: { message: 'A short note is required.' } }, 400);
    }
    const result = await reportNoShow(actor, id, parsed.data.note);
    return okJson({ ok: true, journey: result });
  } catch (err) {
    return errJson(err);
  }
}
