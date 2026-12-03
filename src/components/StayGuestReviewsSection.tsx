'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  MapPin,
  Star,
} from 'lucide-react';
import type { SessionUser } from '@/lib/auth/session';
import { buildStayAreaMapsUrlFromLabel } from '@/lib/card-location';
import { localizeGuestError } from '@/lib/error-copy';
import {
  formatCountNoun,
  formatStayDateLabel,
  type Locale,
} from '@/lib/i18n';
import type { StayGuestReviewItem } from '@/modules/catalog';
import type { HostHouseRules } from '@/modules/host';
import { StayPolicyGroups } from '@/components/StayPolicyGroups';
import type { LivingCosts } from '@/lib/living-costs';

export function StayGuestReviewsSection({
  slug,
  user,
  locale,
  checkinFrom,
  checkoutBefore,
  defaultMinNights,
  cancellationPolicy,
  houseRules,
  livingCosts,
  costNights,
  costGuests,
  petFriendly,
  initialReviews,
  initialAvg,
  destinationSlug,
  destinationName,
  areaLabel,
  destinationTagline,
}: {
  slug: string;
  user: SessionUser | null;
  locale: Locale;
  checkinFrom: string;
  checkoutBefore: string;
  defaultMinNights: number;
  cancellationPolicy: string;
  houseRules: HostHouseRules;
  /** P8 — declared costs + deposit, shown inside the same three groups. */
  livingCosts: LivingCosts;
  /** P8 — guests and nights the costs are computed for (default stay length). */
  costNights: number;
  costGuests: number;
  /** Pets policy comes from `stays.pet_friendly`, not from the rules JSON. */
  petFriendly: boolean;
  initialReviews: StayGuestReviewItem[];
  initialAvg: number | null;
  destinationSlug: string;
  destinationName: string;
  /** The allowlisted area label the detail headline prints (card-location). */
  areaLabel: string;
  destinationTagline: string;
}) {
  const isVi = locale === 'vi';
  // One object feeds the shared policy groups (same shape the booking snapshot uses).
  const policy = {
    houseRules,
    petFriendly,
    checkinFrom,
    checkoutBefore,
    minNights: defaultMinNights,
    cancellationPolicy,
    livingCosts,
    nights: costNights,
    guests: costGuests,
  };
  const [reviews, setReviews] = useState<StayGuestReviewItem[]>(initialReviews);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  // Wi-Fi quality (optional — skipped when all three stay null). Server only
  // accepts these from completed stays.
  const [wifiSpeed, setWifiSpeed] = useState<number | null>(null);
  const [wifiStability, setWifiStability] = useState<number | null>(null);
  const [wifiWork, setWifiWork] = useState<number | null>(null);
  const [wifiComment, setWifiComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // Record 1 view event per browser session
  useEffect(() => {
    try {
      const key = `vn_viewed_${slug}`;
      if (typeof sessionStorage !== 'undefined' && !sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        fetch(`/api/stays/${encodeURIComponent(slug)}/view`, { method: 'POST' }).catch(() => {});
      }
    } catch {
      // ignore storage errors
    }
  }, [slug]);

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault();
    if (!comment.trim()) return;
    setSubmitting(true);
    setErrMsg('');
    setNotice('');
    try {
      const wifiGiven = wifiSpeed !== null || wifiStability !== null || wifiWork !== null;
      const res = await fetch(`/api/stays/${encodeURIComponent(slug)}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating,
          comment: comment.trim(),
          ...(wifiGiven
            ? {
                ...(wifiSpeed !== null ? { speed: wifiSpeed } : {}),
                ...(wifiStability !== null ? { stability: wifiStability } : {}),
                ...(wifiWork !== null ? { workFromHome: wifiWork } : {}),
                ...(wifiComment.trim() ? { wifiComment: wifiComment.trim() } : {}),
              }
            : {}),
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setErrMsg(localizeGuestError(json.error?.message, locale));
        return;
      }
      if (json.review) {
        setReviews((prev) => [
          {
            id: json.review.id,
            guestName: user?.fullName ?? 'Guest',
            rating: json.review.rating,
            comment: json.review.comment,
            hostReply: null,
            hostRepliedAt: null,
            createdAt: json.review.createdAt,
            wifiSpeedRating: wifiSpeed,
            wifiStabilityRating: wifiStability,
            wifiWorkRating: wifiWork,
            wifiComment: wifiComment.trim() || null,
          },
          ...prev,
        ]);
      }
      setComment('');
      setWifiSpeed(null);
      setWifiStability(null);
      setWifiWork(null);
      setWifiComment('');
      setNotice(isVi ? 'Cảm ơn bạn đã gửi đánh giá.' : 'Thank you for your review.');
    } finally {
      setSubmitting(false);
    }
  }

  // Privacy (Local Discovery spec §7): the area link deliberately searches by
  // neighborhood/city NAME — never the stay's exact coordinates, which must
  // not leak to unauthenticated clients. The label below is the same string the
  // "Where you'll be" heading renders, so the link can never name a place the
  // page does not.
  // The label arrives pre-allowlisted from the page (the same string the
  // headline prints), and the Maps query is built from that same label — so the
  // link can never name a ward or street the page does not show.
  const areaMapsUrl = buildStayAreaMapsUrlFromLabel(areaLabel, destinationName);

  // Right-column summary panel — VietNomad reviews only, real data only
  // (never invented ratings; Google scores are no longer displayed).
  const directCount = reviews.length;
  const directAvg =
    directCount > 0
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / directCount
      : null;
  const ratingBreakdown = [5, 4, 3, 2, 1]
    .map((n) => ({ n, count: reviews.filter((r) => r.rating === n).length }))
    .filter((row) => row.count > 0);
  const wifiAverage = (pick: (r: StayGuestReviewItem) => number | null) => {
    const vals = reviews
      .map(pick)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const wifiSpeedAvg = wifiAverage((r) => r.wifiSpeedRating);
  const wifiStabilityAvg = wifiAverage((r) => r.wifiStabilityRating);
  const wifiWorkAvg = wifiAverage((r) => r.wifiWorkRating);
  const hasWifiSummary =
    wifiSpeedAvg !== null || wifiStabilityAvg !== null || wifiWorkAvg !== null;
  const showSummaryPanel = directCount > 0;

  return (
    <div className="divide-y divide-[#E5DFD3]">
      {/* Section 11A: Guest Reviews (Open Section Layout) */}
      <section id="guest-reviews" className="py-10">
        <h2 className="text-[22px] font-semibold tracking-tight text-[#17221E] sm:text-[24px]">
          {initialAvg !== null
            ? `${initialAvg.toFixed(1)} · ${formatCountNoun(
                reviews.length,
                'guest review',
                'guest reviews',
                'đánh giá từ khách VietNomad',
                locale
              )}`
            : isVi
              ? 'Đánh giá từ khách lưu trú'
              : 'Guest reviews'}
        </h2>

        <div className="mt-4 flex flex-col gap-8 md:flex-row md:items-start">
          <div className="min-w-0 flex-1">
        {reviews.length === 0 ? (
          <p className="text-sm text-[#53635D]">
            {isVi
              ? 'Chưa có đánh giá trực tiếp từ khách đặt qua VietNomad Stays cho chỗ ở này.'
              : 'No direct VietNomad Stays guest reviews have been posted for this place yet.'}
          </p>
        ) : (
          <div className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-2">
            {reviews.map((rv) => {
              const guestInitials =
                rv.guestName
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() ?? '')
                  .join('') || 'G';
              return (
                <article key={rv.id} className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F2EDE3] text-xs font-semibold text-[#17221E]">
                        {guestInitials}
                      </span>
                      <div>
                        <div className="text-sm font-semibold text-[#17221E]">
                          {rv.guestName}
                        </div>
                        <div className="text-xs text-[#53635D]">
                          {formatStayDateLabel(rv.createdAt, locale)}
                        </div>
                      </div>
                    </div>

                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#17221E]">
                      <Star className="h-3.5 w-3.5 text-[#17221E]" fill="#17221E" />
                      {rv.rating.toFixed(1)}
                    </span>
                  </div>

                  <p className="text-[15px] leading-relaxed text-[#17221E]/90">
                    {rv.comment}
                  </p>

                  {(rv.wifiSpeedRating ||
                    rv.wifiStabilityRating ||
                    rv.wifiWorkRating) && (
                    <p className="text-xs text-[#53635D]">
                      <span className="font-semibold text-[#164E3F]">Wi-Fi:</span>{' '}
                      {[
                        rv.wifiSpeedRating
                          ? `${isVi ? 'tốc độ' : 'speed'} ${rv.wifiSpeedRating}★`
                          : null,
                        rv.wifiStabilityRating
                          ? `${isVi ? 'ổn định' : 'stability'} ${rv.wifiStabilityRating}★`
                          : null,
                        rv.wifiWorkRating
                          ? `${isVi ? 'làm việc từ xa' : 'remote work'} ${rv.wifiWorkRating}★`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      {rv.wifiComment ? ` — ${rv.wifiComment}` : ''}
                    </p>
                  )}

                  {rv.hostReply && (
                    <div className="border-l-2 border-[#E5DFD3] pl-3.5 text-xs text-[#53635D]">
                      <span className="font-semibold text-[#164E3F]">
                        {isVi ? 'Phản hồi của chủ nhà: ' : 'Host reply: '}
                      </span>
                      {rv.hostReply}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {user && (
          <form
            onSubmit={handleSubmitReview}
            className="mt-8 max-w-xl space-y-3 border-t border-[#E5DFD3] pt-6 text-sm"
          >
            <div className="font-semibold text-[#17221E]">
              {isVi ? 'Chia sẻ trải nghiệm lưu trú của bạn' : 'Leave a guest review'}
            </div>
            {notice && (
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#164E3F]">
                <CheckCircle2 className="h-4 w-4" />
                <span>{notice}</span>
              </div>
            )}
            {errMsg && <div className="text-xs font-medium text-[#C25E28]">{errMsg}</div>}
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[#53635D]">{isVi ? 'Chấm điểm:' : 'Rating:'}</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(n)}
                  className={`rounded-lg border px-2.5 py-1 font-semibold transition ${
                    rating >= n
                      ? 'border-[#164E3F] bg-[#E7F1EC] text-[#164E3F]'
                      : 'border-[#E5DFD3] bg-white text-[#53635D]'
                  }`}
                >
                  {n}★
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={
                isVi
                  ? 'Chia sẻ về không gian, sự sạch sẽ, vị trí hoặc hỗ trợ của chủ nhà...'
                  : 'Share your thoughts on the space, neighborhood, and host communication...'
              }
              className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#164E3F]"
            />
            {/* Wi-Fi quality — optional criteria; all empty = skipped. */}
            <div className="space-y-2.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-3.5">
              <div className="text-xs font-semibold text-[#17221E]">
                {isVi
                  ? 'Chất lượng Wi-Fi (không bắt buộc)'
                  : 'Wi-Fi quality (optional)'}
              </div>
              <p className="text-[11px] leading-relaxed text-[#53635D]">
                {isVi
                  ? 'Chỉ khách đã hoàn thành kỳ lưu trú mới được chấm Wi-Fi. Bỏ qua nếu bạn không dùng Wi-Fi trong kỳ lưu trú. Đánh giá phản ánh trải nghiệm thực tế, không phải kiểm chứng thông số Mbps do chủ nhà khai báo.'
                  : 'Only guests who completed their stay can rate Wi-Fi. Skip this if you did not use the Wi-Fi. Ratings reflect real experience — they do not verify the host-declared Mbps figures.'}
              </p>
              {(
                [
                  {
                    key: 'speed' as const,
                    label: isVi ? 'Tốc độ Internet' : 'Internet speed',
                    value: wifiSpeed,
                    set: setWifiSpeed,
                  },
                  {
                    key: 'stability' as const,
                    label: isVi ? 'Độ ổn định' : 'Stability',
                    value: wifiStability,
                    set: setWifiStability,
                  },
                  {
                    key: 'work' as const,
                    label: isVi
                      ? 'Phù hợp làm việc từ xa'
                      : 'Fit for remote work',
                    value: wifiWork,
                    set: setWifiWork,
                  },
                ]
              ).map((c) => (
                <div key={c.key} className="flex items-center gap-2 text-xs">
                  <span className="w-40 shrink-0 text-[#53635D]">{c.label}</span>
                  <span className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        aria-label={`${c.label} ${n}`}
                        onClick={() => c.set(c.value === n ? null : n)}
                        className={`rounded-md border px-2 py-0.5 font-semibold transition ${
                          (c.value ?? 0) >= n
                            ? 'border-[#164E3F] bg-[#E7F1EC] text-[#164E3F]'
                            : 'border-[#E5DFD3] bg-white text-[#53635D]'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => c.set(null)}
                      className="ml-1 text-[11px] text-[#53635D] underline-offset-2 hover:underline"
                    >
                      {isVi ? 'bỏ qua' : 'skip'}
                    </button>
                  </span>
                </div>
              ))}
              <textarea
                rows={2}
                value={wifiComment}
                onChange={(e) => setWifiComment(e.target.value)}
                placeholder={
                  isVi
                    ? 'Nhận xét về Wi-Fi (không bắt buộc)…'
                    : 'Comments about the Wi-Fi (optional)…'
                }
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#164E3F]"
              />
            </div>
            <button
              type="submit"
              disabled={submitting || !comment.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#164E3F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0F392E] disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {isVi ? 'Gửi đánh giá' : 'Submit review'}
            </button>
          </form>
        )}
          </div>

          {showSummaryPanel && (
            <aside className="order-first rounded-2xl bg-[#FAF8F3] p-5 md:order-none md:w-72 md:shrink-0">
              {directCount > 0 && directAvg !== null && (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-2xl font-semibold text-[#17221E]">
                        {directAvg.toFixed(1)}
                      </span>
                      <span className="flex gap-0.5">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star
                            key={n}
                            className="h-3.5 w-3.5 text-[#17221E]"
                            fill={n <= Math.round(directAvg) ? '#17221E' : 'transparent'}
                          />
                        ))}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#53635D]">
                      {isVi
                        ? `${directCount} đánh giá trực tiếp`
                        : `${directCount} direct reviews`}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    {ratingBreakdown.map((row) => (
                      <div
                        key={row.n}
                        className="flex items-center gap-2 text-[11px] text-[#53635D]"
                      >
                        <span className="w-5 shrink-0">{row.n}★</span>
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#E5DFD3]">
                          <span
                            className="block h-full rounded-full bg-[#164E3F]"
                            style={{
                              width: `${Math.round((row.count / directCount) * 100)}%`,
                            }}
                          />
                        </span>
                        <span className="w-4 shrink-0 text-right">{row.count}</span>
                      </div>
                    ))}
                  </div>

                  {hasWifiSummary && (
                    <div className="space-y-1 text-[11px] text-[#53635D]">
                      <div className="font-semibold text-[#164E3F]">
                        {isVi ? 'Wi-Fi (khách đánh giá)' : 'Wi-Fi (guest-rated)'}
                      </div>
                      {wifiSpeedAvg !== null && (
                        <div>
                          {isVi ? 'Tốc độ' : 'Speed'}: {wifiSpeedAvg.toFixed(1)}★
                        </div>
                      )}
                      {wifiStabilityAvg !== null && (
                        <div>
                          {isVi ? 'Ổn định' : 'Stability'}: {wifiStabilityAvg.toFixed(1)}★
                        </div>
                      )}
                      {wifiWorkAvg !== null && (
                        <div>
                          {isVi ? 'Làm việc từ xa' : 'Remote work'}:{' '}
                          {wifiWorkAvg.toFixed(1)}★
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      </section>

      {/* Section 11B: Neighborhood Location Context */}
      <section className="py-10">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-[22px] font-semibold tracking-tight text-[#17221E] sm:text-[24px]">
              {isVi ? 'Khu vực chỗ ở' : 'Where you’ll be'}
            </h2>
            <div className="flex items-center gap-1.5 text-sm font-medium text-[#17221E]">
              <MapPin className="h-4 w-4 text-[#C25E28]" />
              <span>{areaLabel}</span>
            </div>
            {destinationTagline && (
              <p className="text-[15px] leading-relaxed text-[#53635D]">
                {destinationTagline}
              </p>
            )}
            <p className="text-xs text-[#53635D]">
              {isVi
                ? 'Địa chỉ chính xác và hướng dẫn nhận phòng chi tiết sẽ được chia sẻ ngay sau khi xác nhận đặt phòng.'
                : 'Exact street address and check-in instructions are shared right after booking confirmation.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href={areaMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#17221E] bg-white px-4 py-2.5 text-xs font-semibold text-[#17221E] transition hover:bg-[#FAF8F3]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {isVi ? 'Xem khu vực trên Google Maps' : 'Open area in Google Maps'}
            </a>
            <Link
              href={`/destinations/${destinationSlug}`}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#FAF8F3] px-4 py-2.5 text-xs font-semibold text-[#164E3F] hover:bg-[#E7F1EC]"
            >
              {isVi ? `Cẩm nang ${destinationName}` : `${destinationName} guide`}
            </Link>
          </div>
        </div>
      </section>
      {/* Section 10: Policies & House Rules (Open Section Layout, no Cards) */}
      <section className="py-10">
        <h2 className="text-[22px] font-semibold tracking-tight text-[#17221E] sm:text-[24px]">
          {isVi ? 'Những điều cần biết' : 'Things to know'}
        </h2>

        <div className="mt-6">
          <StayPolicyGroups policy={policy} locale={locale} />
        </div>
      </section>

    </div>
  );
}
