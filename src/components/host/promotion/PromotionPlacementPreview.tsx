'use client';

/**
 * Placement preview for the promotion create flow.
 *
 * It renders the real storefront component (`StayCard`) with the real listing
 * data, at the two widths the storefront actually uses, and marks the
 * advertising position with a frame. No iframe and no page copy: the preview is
 * the component guests see, nothing heavier.
 */
import { useState } from 'react';
import { usePreferences } from '@/components/PreferencesProvider';
import { StayCard } from '@/components/StayCard';
import type { StayCardItem } from '@/modules/catalog';
import type { PlacementDefinition } from '@/modules/sponsorships';

type Viewport = 'desktop' | 'mobile';

/**
 * Widths measured on the live surfaces: a desktop grid rail renders cards at
 * about 384px, a phone rail at about 168px. StayCard answers to its own width,
 * so setting the frame width reproduces both layouts.
 */
const CARD_WIDTH: Record<Viewport, string> = {
  desktop: 'w-[384px]',
  mobile: 'w-[168px]',
};

export function PromotionPlacementPreview({
  placement,
  card,
  context,
}: {
  placement: PlacementDefinition | null;
  card: StayCardItem | null;
  context: StayCardItem[];
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';
  const [viewport, setViewport] = useState<Viewport>('desktop');

  const neighbours = viewport === 'desktop' ? context.slice(0, 2) : context.slice(0, 2);

  return (
    <section
      className="rounded-2xl border border-[#E5DFD3] bg-white p-4"
      data-testid="promotion-preview"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Xem trước vị trí quảng bá' : 'Placement preview'}
          </h2>
          <p className="text-xs text-[#53635D]">
            {placement ? (isVi ? placement.whereVi : placement.whereEn) : ''}
          </p>
        </div>
        <div className="flex rounded-lg border border-[#E5DFD3] p-0.5 text-xs" role="group">
          {(['desktop', 'mobile'] as Viewport[]).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setViewport(option)}
              className={`rounded-md px-2.5 py-1 font-medium ${
                viewport === option
                  ? 'bg-[#17221E] text-white'
                  : 'text-[#53635D] hover:text-[#17221E]'
              }`}
              data-testid={`preview-${option}`}
            >
              {option === 'desktop'
                ? isVi
                  ? 'Desktop'
                  : 'Desktop'
                : isVi
                  ? 'Mobile'
                  : 'Mobile'}
            </button>
          ))}
        </div>
      </div>

      {!card ? (
        <p className="py-10 text-center text-sm text-[#53635D]">
          {isVi
            ? 'Chọn một chỗ ở đã được duyệt để xem trước.'
            : 'Choose an approved stay to see the preview.'}
        </p>
      ) : (
        <div
          className={`overflow-x-auto bg-[#FAF8F3] p-4 ${
            viewport === 'mobile' ? 'rounded-xl' : 'rounded-xl'
          }`}
        >
          <div
            className={`flex gap-3 ${viewport === 'mobile' ? 'w-max' : 'flex-wrap'}`}
            // The preview is a picture of the storefront, not a storefront:
            // carousel, save and link interactions are disabled inside it.
            style={{ pointerEvents: 'none' }}
            aria-hidden="true"
          >
            <div className={`${CARD_WIDTH[viewport]} shrink-0`}>
              <div className="rounded-2xl ring-2 ring-[#164E3F] ring-offset-2 ring-offset-[#FAF8F3]">
                <StayCard stay={card} />
              </div>
              <p className="mt-2 text-[11px] font-medium text-[#164E3F]">
                {isVi ? 'Vị trí quảng cáo của bạn' : 'Your advertising position'}
              </p>
            </div>
            {neighbours.map((neighbour) => (
              <div key={neighbour.id} className={`${CARD_WIDTH[viewport]} shrink-0`}>
                <StayCard stay={neighbour} />
                <p className="mt-2 text-[11px] text-[#53635D]">
                  {isVi ? 'Kết quả tự nhiên' : 'Organic result'}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="mt-3 text-xs text-[#53635D]">
        {isVi
          ? 'Thứ tự giữa các chiến dịch đang chạy được luân phiên, nên vị trí không cố định.'
          : 'Concurrent campaigns rotate, so the position is not fixed.'}
      </p>
    </section>
  );
}
