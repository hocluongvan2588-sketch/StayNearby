import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { getConfig } from '@/lib/config';
import { dbQuery } from '@/lib/db';
import { MfaSetupPanel } from '@/components/admin/MfaSetupPanel';

export const dynamic = 'force-dynamic';

/**
 * Admin security settings — P9B P1-06.
 *
 * Reachable with the restricted session an unenrolled admin gets at login, so
 * this is the one BOS page that does not go through `requireAdminPageAccess`.
 */
export default async function AdminSecurityPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/admin/security');
  if (user.role !== 'admin') redirect('/dashboard');

  const res = await dbQuery<{ mfa_enabled_at: string | null }>(
    'SELECT mfa_enabled_at FROM users WHERE id = $1',
    [user.id],
  );
  const enabled = Boolean(res.rows[0]?.mfa_enabled_at);
  const required = getConfig().adminMfaRequired;

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <div>
        <h1 className="text-lg font-semibold text-[#17221E]">Security</h1>
        <p className="mt-1 text-xs text-[#53635D]">
          {required
            ? 'Two-factor authentication is required for admin accounts in this environment.'
            : 'Two-factor authentication is optional in this environment (ADMIN_MFA_REQUIRED is off).'}
        </p>
      </div>
      <MfaSetupPanel enabled={enabled} />
    </div>
  );
}
