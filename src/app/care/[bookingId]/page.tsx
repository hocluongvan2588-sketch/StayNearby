import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { getCareCheckin } from '@/modules/journey-notifications';
import { getServerPreferences } from '@/lib/preferences';
import { CareCheckinClient } from '@/components/CareCheckinClient';

export const dynamic = 'force-dynamic';

/**
 * Landing page for the post check-in care email. Two explicit answers, no
 * marketing, mobile-first. Silence is never treated as satisfaction.
 */
export default async function CareCheckinPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const { bookingId } = await params;
  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/care/${bookingId}`)}`);
  }
  const [care, prefs] = await Promise.all([getCareCheckin(user, bookingId), getServerPreferences()]);
  const locale = prefs.locale;
  if (!care) {
    return (
      <main className="mx-auto max-w-xl px-4 py-20 text-center">
        <h1 className="text-xl font-semibold text-[#17221E]">
          {locale === 'vi' ? 'Không tìm thấy kỳ lưu trú' : 'Stay not found'}
        </h1>
        <p className="mt-2 text-sm text-[#53635D]">
          {locale === 'vi'
            ? 'Liên kết này không thuộc tài khoản đang đăng nhập.'
            : 'This link does not belong to the signed-in account.'}
        </p>
        <Link href="/dashboard" className="mt-6 inline-block text-sm font-semibold text-[#164E3F] underline">
          {locale === 'vi' ? 'Về chuyến đi của tôi' : 'Back to my trips'}
        </Link>
      </main>
    );
  }
  return <CareCheckinClient care={care} locale={locale} />;
}
