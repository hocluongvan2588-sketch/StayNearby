import { z } from 'zod';
import { requireRole } from '@/lib/auth/session';
import { AppError } from '@/lib/errors';
import { errJson, okJson } from '@/lib/http';
import { decideStayExtensionAsHost } from '@/modules/stay-extensions';

const bodySchema = z.object({
  decision: z.enum(['approve', 'reject']),
  hostNote: z.string().max(500).optional(),
});

/** Host approves (room held for payment) or rejects an extension request. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireRole(['host', 'admin']);
    const { id } = await context.params;
    const raw = await req.json().catch(() => null);
    const parsed = bodySchema.safeParse(raw ?? {});
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Decision must be approve or reject.');
    const result = await decideStayExtensionAsHost(actor, id, parsed.data);
    return okJson(result);
  } catch (err) {
    return errJson(err);
  }
}
