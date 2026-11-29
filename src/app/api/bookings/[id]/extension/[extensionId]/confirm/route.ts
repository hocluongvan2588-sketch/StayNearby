import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { confirmStayExtensionQuote } from '@/modules/stay-extensions';

/** Guest confirms the final extension price before paying the platform fee. */
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string; extensionId: string }> },
) {
  try {
    const actor = await requireRole(['nomad', 'admin']);
    const { extensionId } = await context.params;
    const result = await confirmStayExtensionQuote(actor, extensionId);
    return okJson(result);
  } catch (err) {
    return errJson(err);
  }
}
