import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { quoteStayExtension } from '@/modules/stay-extensions';

/** Read-only availability + price for a new check-out date (P5B). */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireRole(['nomad', 'admin']);
    const { id } = await context.params;
    const checkOut = new URL(req.url).searchParams.get('checkOut') ?? '';
    const quote = await quoteStayExtension(actor, id, checkOut);
    return okJson(quote);
  } catch (err) {
    return errJson(err);
  }
}
