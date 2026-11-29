import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { recordArrivalInfo } from '@/modules/booking-lifecycle';

const bodySchema = z.object({
  expectedArrivalTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullish(),
  arrivalNote: z.string().max(500).nullish(),
  flightInfo: z.string().max(200).nullish(),
});

/** Guest updates expected arrival time / flight / pickup note before check-in. */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(['nomad', 'admin']);
    const { id } = await context.params;
    const raw = await req.json().catch(() => null);
    const parsed = bodySchema.safeParse(raw ?? {});
    if (!parsed.success) {
      return okJson({ ok: false, error: { message: 'Invalid arrival details.' } }, 400);
    }
    const result = await recordArrivalInfo(actor, id, parsed.data);
    return okJson({ ok: true, journey: result });
  } catch (err) {
    return errJson(err);
  }
}
