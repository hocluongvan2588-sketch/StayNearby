import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { listHostStayExtensions } from '@/modules/stay-extensions';

/** Host inbox: extension requests waiting for a decision (P5B). */
export async function GET() {
  try {
    const actor = await requireRole(['host', 'admin']);
    const data = await listHostStayExtensions(actor);
    return okJson(data);
  } catch (err) {
    return errJson(err);
  }
}
