import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { getHostOperationsData } from '@/modules/host-ops';

export async function GET(req: Request) {
  try {
    const user = await requireRole(['host', 'admin']);
    const url = new URL(req.url);
    const stayId = url.searchParams.get('stayId') ?? undefined;
    const data = await getHostOperationsData(user, { stayId });
    return okJson({ ...data, ok: true });
  } catch (err) {
    return errJson(err);
  }
}
