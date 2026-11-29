import { AdminAccessWall, requireAdminPageAccess } from '@/lib/admin-page-guard';
import { canPerform } from '@/modules/admin-rbac';
import { getAdminOperationsData } from '@/modules/admin-ops';
import { AdminOpsClient } from '@/components/admin/bos/AdminOpsClient';

export const dynamic = 'force-dynamic';

export default async function AdminOperationsPage() {
  const access = await requireAdminPageAccess('overview', 'view');
  if (!access.allowed) {
    return <AdminAccessWall reason={access.reason} email={access.email} />;
  }

  const actor = access.actor;
  const data = await getAdminOperationsData(actor);

  return (
    <AdminOpsClient
      initialData={data}
      permissions={{
        canAssign: canPerform(actor, 'tasks', 'assign'),
        canNote: canPerform(actor, 'tasks', 'edit'),
        canResolve: canPerform(actor, 'support', 'edit'),
        canIntervene: canPerform(actor, 'bookings', 'edit'),
        canRetry: canPerform(actor, 'notifications', 'edit'),
        hasPii: actor.hasPiiAccess,
      }}
    />
  );
}
