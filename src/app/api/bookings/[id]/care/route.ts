import { z } from 'zod';
import { requireUser } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { getCareCheckin, recordCareResponse } from '@/modules/journey-notifications';

const bodySchema = z.object({
  response: z.enum(['ok', 'need_help']),
  note: z.string().max(500).optional(),
});

/** Post check-in care answer: "everything is fine" or "I need help". */
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    const view = await getCareCheckin(actor, id);
    if (!view) return okJson({ ok: false, error: { message: 'Booking not found.' } }, 404);
    return okJson({ ok: true, care: view });
  } catch (err) {
    return errJson(err);
  }
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    const raw = await req.json().catch(() => null);
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return okJson({ ok: false, error: { message: 'Choose one of the two answers.' } }, 400);
    }
    const result = await recordCareResponse(actor, id, parsed.data);
    return okJson({ ok: true, care: result });
  } catch (err) {
    return errJson(err);
  }
}
