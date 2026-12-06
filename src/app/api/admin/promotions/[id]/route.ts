import { AppError } from '@/lib/errors';
import { requireAdminPermission } from '@/modules/admin-rbac';
import { errJson, okJson } from '@/lib/http';
import { cancelSponsorship } from '@/modules/sponsorships';

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdminPermission('campaigns', 'edit');
    const { id } = await params;
    const raw = await req.json().catch(() => ({}));
    if (raw?.status !== 'cancelled') {
      throw new AppError('VALIDATION_ERROR', 'Only cancellation is supported here.');
    }
    const cancelled = await cancelSponsorship(actor.user, id);
    if (!cancelled) throw new AppError('NOT_FOUND', 'No running campaign with this ID.');
    return okJson({ sponsorship: cancelled });
  } catch (err) {
    return errJson(err);
  }
}
