import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { parseCheckoutSelection } from '@/lib/checkout-selection';
import { addDaysIso, getTodayIsoVietnam } from '@/lib/dates';
import { getStayDetailBySlug } from '@/modules/catalog';
import { CheckoutClient } from '@/components/CheckoutClient';

/**
 * Standalone checkout page (Airbnb-style): the stay page only picks dates and
 * guests, everything the guest must review and confirm lives here.
 *
 * The selection arrives in the URL, so refresh, Back and deep links all work.
 * Quote review, consent, booking creation and payment reuse the existing P9
 * flow unchanged (`/api/bookings/quote` → `/api/bookings` → gateway panel).
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Xác nhận và thanh toán · VietNomad Stays',
  robots: { index: false, follow: false },
};

export default async function StayCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const stay = await getStayDetailBySlug(slug);
  if (!stay) notFound();

  const user = await getCurrentUser();
  const initialSelection = parseCheckoutSelection(query, {
    rooms: stay.rooms.map((room) => ({ id: room.id, maxGuests: room.maxGuests })),
    defaultCheckIn: addDaysIso(getTodayIsoVietnam(), 7),
    // A hand-edited `&p=2` must not smuggle pets into a stay that refuses them.
    petFriendly: stay.petFriendly,
  });

  return (
    <CheckoutClient stay={stay} user={user} initialSelection={initialSelection} />
  );
}
