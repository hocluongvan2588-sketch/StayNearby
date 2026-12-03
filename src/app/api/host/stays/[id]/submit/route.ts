import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { getServerPreferences } from '@/lib/preferences';
import { submitHostStayForReview } from '@/modules/host';

/** Host submits their draft listing for review: draft → pending_review. */
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireRole(['host', 'admin']);
    const { id } = await context.params;
    // The rejection copy is written for the host, so it follows their locale.
    const { locale } = await getServerPreferences();
    const result = await submitHostStayForReview(user, id, { locale });
    return okJson(result);
  } catch (err) {
    return errJson(err);
  }
}
