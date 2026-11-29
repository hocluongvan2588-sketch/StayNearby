import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { confirmStayCheckOut } from '@/modules/booking-lifecycle';

/** Host confirms the property is back after the stay. Date alone never does this. */
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(['host', 'admin']);
    const { id } = await context.params;
    const result = await confirmStayCheckOut(actor, id);
    return okJson({ ok: true, journey: result });
  } catch (err) {
    return errJson(err);
  }
}
