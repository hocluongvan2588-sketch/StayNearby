import Link from 'next/link';
import { getCurrentUser } from '@/lib/auth/session';
import { getServerPreferences } from '@/lib/preferences';
import { getResumeDraftId } from '@/modules/host';
import { ListYourStayClient } from '@/components/ListYourStayClient';

export const dynamic = 'force-dynamic';

export default async function ListYourStayPage() {
  const user = await getCurrentUser();
  const { locale } = await getServerPreferences();
  const isVi = locale === 'vi';
  const isHost = user?.role === 'host' || user?.role === 'admin';
  const draftStayId = isHost && user ? await getResumeDraftId(user) : null;
  return (
    <div>
      {isHost && (
        <div className="border-b border-[#E5DFD3] bg-[#E7F1EC] px-4 py-3">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 text-xs">
            <span className="font-medium text-[#164E3F]">
              {isVi
                ? 'Bạn đã có tài khoản Host — tạo chỗ ở mới trong editor với lưu nháp tự động.'
                : 'You already have a Host account — create a listing in the editor with autosave.'}
            </span>
            <Link
              href="/host/listings/create"
              className="rounded-lg bg-[#164E3F] px-3.5 py-1.5 font-semibold text-white hover:bg-[#0F392E]"
            >
              {isVi ? 'Mở editor đăng chỗ ở →' : 'Open the listing editor →'}
            </Link>
          </div>
        </div>
      )}
      <ListYourStayClient user={user} draftStayId={draftStayId} />
    </div>
  );
}
