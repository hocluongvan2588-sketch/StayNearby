'use client';

/**
 * Placement preview for the promotion create flow.
 *
 * It models the guest surface the placement buys — home page, search results
 * or destination page — and puts the host's real listing where the ranking
 * code would really put it, among the real listings around it. The frame on
 * that one card exists only here; the storefront never draws it.
 */
import { useState, useSyncExternalStore } from 'react';
import { usePreferences } from '@/components/PreferencesProvider';
import { StorefrontMock } from './StorefrontMock';
import { buildSurfaceModel, type PreviewViewport } from './preview-model';
import type { PromotionPreviewData } from '@/modules/promotion-console';
import type { PlacementDefinition, PromotionStayOption } from '@/modules/sponsorships';

/** Below the `lg` breakpoint the form takes the whole width, so the preview
 * column is a phone width too. */
const NARROW_QUERY = '(max-width: 1023px)';

function subscribeToNarrow(onStoreChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener('change', onStoreChange);
  return () => query.removeEventListener('change', onStoreChange);
}

function isNarrow() {
  return typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches;
}

/** The server renders the desktop model; the client narrows it after hydration. */
function isNarrowOnServer() {
  return false;
}

export function PromotionPlacementPreview({
  placement,
  stay,
  preview,
}: {
  placement: PlacementDefinition | null;
  stay: PromotionStayOption | null;
  preview: PromotionPreviewData | null;
}) {
  const { locale } = usePreferences();
  const isVi = locale === 'vi';
  // The desktop model is a whole 1280px page scaled into this column, so on a
  // phone it opens on the phone model, which fits the column almost 1:1 and
  // stays readable. A deliberate choice always wins over that default.
  const narrow = useSyncExternalStore(subscribeToNarrow, isNarrow, isNarrowOnServer);
  const [chosen, setChosen] = useState<PreviewViewport | null>(null);
  const viewport: PreviewViewport = chosen ?? (narrow ? 'mobile' : 'desktop');

  const model =
    placement && preview
      ? buildSurfaceModel({ preview, stay, placement: placement.key, viewport })
      : null;
  const card = model?.promoted ?? null;

  return (
    <section className="rounded-2xl border border-[#E5DFD3] bg-white p-4" data-testid="promotion-preview">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#17221E]">
            {isVi ? 'Xem trước vị trí quảng bá' : 'Placement preview'}
          </h2>
          <p className="text-xs text-[#53635D]">
            {placement ? (isVi ? placement.whereVi : placement.whereEn) : ''}
          </p>
        </div>
        <div className="flex shrink-0 rounded-lg border border-[#E5DFD3] p-0.5 text-xs" role="group">
          {(['desktop', 'mobile'] as PreviewViewport[]).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setChosen(option)}
              className={`rounded-md px-2.5 py-1 font-medium ${
                viewport === option ? 'bg-[#164E3F] text-white' : 'text-[#53635D] hover:text-[#17221E]'
              }`}
              data-testid={`preview-${option}`}
            >
              {option === 'desktop' ? 'Desktop' : isVi ? 'Di động' : 'Mobile'}
            </button>
          ))}
        </div>
      </div>

      {!model || !card ? (
        <p className="py-10 text-center text-sm text-[#53635D]">
          {isVi
            ? 'Chọn một chỗ ở đã được duyệt để xem trước.'
            : 'Choose an approved stay to see the preview.'}
        </p>
      ) : (
        <StorefrontMock model={model} isVi={isVi} />
      )}

      {model && card ? (
        <div className="mt-3 space-y-1">
          {model.promotedIndex < 0 ? (
            <p className="text-xs text-[#8A3D14]">
              {isVi
                ? 'Chỗ ở của bạn không nằm trong kết quả mặc định của trang này với ngày nhận phòng hiện tại.'
                : 'Your listing is not in this page\'s default results for the current check-in date.'}
            </p>
          ) : null}
          {model.scrolled ? (
            <p className="text-xs text-[#53635D]">
              {isVi
                ? `Khung xem trước đã cuộn tới vị trí của bạn: ${model.promotedIndex} kết quả tự nhiên xếp trước đó.`
                : `The preview is scrolled to your position: ${model.promotedIndex} organic results come before it.`}
            </p>
          ) : null}
          <p className="text-xs text-[#53635D]">
            {isVi
              ? 'Các chiến dịch cùng vị trí được luân phiên, nên thứ tự giữa chúng không cố định. Khung màu chỉ có trong bản xem trước.'
              : 'Campaigns on the same placement rotate, so their order is not fixed. The frame is only in this preview.'}
          </p>
        </div>
      ) : null}
    </section>
  );
}
