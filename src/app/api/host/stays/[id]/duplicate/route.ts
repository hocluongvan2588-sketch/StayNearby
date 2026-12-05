import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { duplicateHostStay } from '@/modules/host';

/**
 * Duplicate a listing into a brand-new draft: content, rooms, rate packages,
 * services and local picks are copied; identity, trust, coordinates, iCal
 * feeds and review state are not. The host lands in the editor of the copy.
 */
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireRole(['host', 'admin']);
    const { id } = await context.params;
    const result = await duplicateHostStay(user, id);
    return okJson(result);
  } catch (err) {
    return errJson(err);
  }
}
