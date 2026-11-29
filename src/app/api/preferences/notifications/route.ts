import { z } from 'zod';
import { requireUser } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { getNotificationPreferences, setNotificationPreferences } from '@/modules/journey-notifications';

const bodySchema = z.object({
  care: z.boolean().optional(),
  discovery: z.boolean().optional(),
});

/** Guest-controlled delivery for optional journey categories. */
export async function GET() {
  try {
    const actor = await requireUser();
    const preferences = await getNotificationPreferences(actor.id);
    return okJson({
      ok: true,
      preferences,
      // Business messages are transactional and cannot be turned off.
      editable: ['care', 'discovery'],
    });
  } catch (err) {
    return errJson(err);
  }
}

export async function PUT(req: Request) {
  try {
    const actor = await requireUser();
    const raw = await req.json().catch(() => null);
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      return okJson({ ok: false, error: { message: 'Invalid preferences.' } }, 400);
    }
    const preferences = await setNotificationPreferences(actor.id, parsed.data);
    return okJson({ ok: true, preferences });
  } catch (err) {
    return errJson(err);
  }
}
