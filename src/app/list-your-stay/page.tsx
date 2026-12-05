import type { Metadata } from 'next';
import Link from 'next/link';
import { getCurrentUser } from '@/lib/auth/session';
import { getServerPreferences } from '@/lib/preferences';
import { getResumeDraftId } from '@/modules/host';
import { ListYourStayClient } from '@/components/ListYourStayClient';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getServerPreferences();
  const isVi = locale === 'vi';
  return {
    title: isVi
      ? 'Đăng chỗ ở trên Stayora — khách tuần và khách tháng'
      : 'List your stay on Stayora — weekly & monthly guests',
    description: isVi
      ? 'Đăng chỗ ở miễn phí trên Stayora: tự đặt giá theo tuần và theo tháng, nhận tiền thuê trực tiếp từ khách và giữ nguyên các kênh đặt phòng bạn đang dùng.'
      : 'List for free on Stayora: set weekly and monthly rates yourself, collect the rent directly from guests, and keep the booking channels you already use.',
  };
}

export default async function ListYourStayPage() {
  const user = await getCurrentUser();
  const { locale } = await getServerPreferences();
  const isVi = locale === 'vi';
  const isHost = user?.role === 'host' || user?.role === 'admin';
  const draftStayId = isHost && user ? await getResumeDraftId(user) : null;
  return (
    <div>
      {isHost && (
        <div className="border-b border-[#E5DFD3]">
          <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3 text-[13px] sm:px-8 lg:px-10">
            <span className="text-[#53635D]">
              {isVi
                ? 'Bạn đã có tài khoản chủ nhà Stayora?'
                : 'Already have a Stayora host account?'}
            </span>
            <Link
              href="/host/listings/create"
              className="font-semibold text-[#164E3F] underline underline-offset-4 hover:no-underline"
            >
              {isVi ? 'Vào trình đăng chỗ ở' : 'Go to the listing editor'}
            </Link>
          </div>
        </div>
      )}
      <ListYourStayClient user={user} draftStayId={draftStayId} />
    </div>
  );
}
