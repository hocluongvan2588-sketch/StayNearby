import Link from 'next/link';
import { ArrowRight, CalendarCheck, Heart, History } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import { formatStayDateLabel } from '@/lib/i18n';

/**
 * Personalisation bar under the hero.
 *
 * Built only from data the platform already stores for this signed-in guest:
 * the next confirmed trip, saved stays and recently opened stay pages. Every
 * block disappears on its own when there is nothing real to show, so a guest
 * with no history never sees an empty shell (and no recommendation model is
 * introduced here).
 */
export interface PersonalBarTrip {
  slug: string;
  titleEn: string;
  titleVi: string;
  destinationEn: string;
  destinationVi: string;
  checkIn: string;
  checkOut: string;
}

export interface PersonalBarStay {
  slug: string;
  titleEn: string;
  titleVi: string;
  heroImage: string;
}

export function PersonalBar({
  locale,
  firstName,
  trip,
  savedCount,
  recentlyViewed,
}: {
  locale: Locale;
  firstName?: string | null;
  trip: PersonalBarTrip | null;
  savedCount: number;
  recentlyViewed: PersonalBarStay[];
}) {
  const isVi = locale === 'vi';
  if (!trip && savedCount === 0 && recentlyViewed.length === 0) return null;

  return (
    <section
      aria-label={isVi ? 'Dành cho bạn' : 'For you'}
      className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8"
    >
      <div className="flex flex-col gap-4 rounded-2xl border border-[#E5DFD3] bg-[#FAF8F3] p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-2">
          {firstName ? (
            <p className="text-sm font-semibold text-[#17221E]">
              {isVi ? `Chào ${firstName}` : `Welcome back, ${firstName}`}
            </p>
          ) : null}

          {trip ? (
            <Link
              href="/dashboard"
              className="group flex items-start gap-2.5 text-sm text-[#17221E] hover:text-[#164E3F]"
            >
              <CalendarCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#164E3F]" />
              <span className="min-w-0">
                <span className="font-semibold">
                  {isVi ? 'Kỳ lưu trú tiếp theo' : 'Your next stay'} ·{' '}
                  {isVi ? trip.titleVi : trip.titleEn}
                </span>
                <span className="block text-[13px] text-[#53635D]">
                  {isVi ? trip.destinationVi : trip.destinationEn} ·{' '}
                  {formatStayDateLabel(trip.checkIn, locale)} – {formatStayDateLabel(trip.checkOut, locale)}
                </span>
              </span>
            </Link>
          ) : null}

          {savedCount > 0 ? (
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 text-sm text-[#17221E] hover:text-[#164E3F]"
            >
              <Heart className="h-4 w-4 shrink-0 text-[#C25E28]" />
              <span className="font-semibold">
                {isVi
                  ? `${savedCount} chỗ ở đã lưu`
                  : `${savedCount} saved ${savedCount === 1 ? 'stay' : 'stays'}`}
              </span>
            </Link>
          ) : null}
        </div>

        {recentlyViewed.length > 0 ? (
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-1.5 text-[13px] font-medium text-[#53635D] sm:flex">
              <History className="h-4 w-4 text-[#164E3F]" />
              {isVi ? 'Đã xem gần đây' : 'Recently viewed'}
            </span>
            <ul className="flex items-center gap-2">
              {recentlyViewed.map((stay) => (
                <li key={stay.slug}>
                  <Link
                    href={`/stays/${stay.slug}`}
                    title={isVi ? stay.titleVi : stay.titleEn}
                    className="block overflow-hidden rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#164E3F]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={stay.heroImage}
                      alt={isVi ? stay.titleVi : stay.titleEn}
                      loading="lazy"
                      className="h-14 w-14 rounded-xl object-cover transition hover:opacity-90 sm:h-16 sm:w-16"
                    />
                  </Link>
                </li>
              ))}
            </ul>
            <Link
              href="/stays"
              className="hidden shrink-0 items-center gap-1 text-[13px] font-semibold text-[#164E3F] hover:underline sm:flex"
            >
              {isVi ? 'Xem thêm' : 'More'}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : null}
      </div>
    </section>
  );
}
