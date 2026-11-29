import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { cancelStayExtension } from '@/modules/stay-extensions';

const bodySchema = z.object({ reason: z.string().max(300).optional() });

/** Guest (or host) cancels an extension request; the room hold is released. */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string; extensionId: string }> },
) {
  try {
    const actor = await requireRole(['nomad', 'host', 'admin']);
    const { extensionId } = await context.params;
    const raw = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(raw ?? {});
    const result = await cancelStayExtension(actor, extensionId, parsed.success ? parsed.data.reason : undefined);
    return okJson(result);
  } catch (err) {
    return errJson(err);
  }
}
