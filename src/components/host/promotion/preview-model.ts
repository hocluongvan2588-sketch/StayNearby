/**
 * Pure model behind the placement preview.
 *
 * The preview shows where a paid listing really lands, so the ordering here is
 * the ordering the storefront applies: on the recommended sort a promoted
 * listing sits at the head of the sponsored tier, right after the listings
 * that can receive guests tonight, and everything else keeps the order the
 * surface returned. Nothing in this file invents a listing or moves one to a
 * position the ranking code would not give it.
 */
import type { StayCardItem } from '@/modules/catalog';
import type { PlacementKey } from '@/modules/platform-settings';
import type { PromotionPreviewData } from '@/modules/promotion-console';
import type { PromotionStayOption } from '@/modules/sponsorships';

export type PreviewViewport = 'desktop' | 'mobile';

/** The widths the storefront really lays out at: `max-w-7xl` and a phone. */
export const MODEL_WIDTH: Record<PreviewViewport, number> = {
  desktop: 1280,
  mobile: 390,
};

/**
 * How many cards of the section a viewport shows without scrolling: the home
 * rail shows four on a desktop and peeks a third on a phone, the results grid
 * is three columns by nine cards on a desktop and two by four on a phone.
 */
export const MODEL_CELLS: Record<PreviewViewport, { rail: number; grid: number }> = {
  desktop: { rail: 4, grid: 6 },
  mobile: { rail: 3, grid: 4 },
};

export interface SurfaceModel {
  placement: PlacementKey;
  viewport: PreviewViewport;
  /** The host's own listing, marked the way the surface marks a promotion. */
  promoted: StayCardItem | null;
  /** The real result order, with the promoted listing where it really lands. */
  ordered: StayCardItem[];
  /** Cells the model draws, and which of them is the advertising position. */
  cells: number;
  visible: StayCardItem[];
  promotedIndex: number;
  /** True when the position sits past the first screenful of results. */
  scrolled: boolean;
  /** Real numbers the surface prints. */
  totalResults: number;
  destinationNameVi: string;
  destinationNameEn: string;
  checkInLabelVi: string;
  checkInLabelEn: string;
  nights: number;
  heroCheckInLabelVi: string;
  heroCheckInLabelEn: string;
  heroNights: number;
}

/**
 * The tier a card ranks in on the recommended sort: ready-to-host first, then
 * sponsored, then the organic order the surface already decided. A stable sort
 * on these two flags keeps every other card exactly where the surface put it.
 */
function tier(card: StayCardItem): number {
  return (card.isReadyNow ? 0 : 2) + (card.sponsored ? 0 : 1);
}

/**
 * Marks the host's listing as promoted and returns the order the surface would
 * show. When the listing is not in this surface's result set — a destination
 * page for another city, a filter that excludes it — it is not inserted, and
 * the preview says so instead of pretending.
 */
export function composeSurfaceOrder(
  list: StayCardItem[],
  promoted: StayCardItem | null
): { ordered: StayCardItem[]; promotedIndex: number } {
  if (!promoted) return { ordered: list, promotedIndex: -1 };
  const present = list.some((card) => card.id === promoted.id);
  if (!present) return { ordered: list, promotedIndex: -1 };
  const ordered = list
    .map((card) => (card.id === promoted.id ? { ...card, sponsored: true } : card))
    .sort((a, b) => tier(a) - tier(b));
  return { ordered, promotedIndex: ordered.findIndex((card) => card.id === promoted.id) };
}

/**
 * The cells a viewport shows. When the advertising position falls past the
 * first screenful, the model scrolls to it — a real viewport does the same —
 * and reports that it did, so the rank stays honest.
 */
export function visibleCells(
  ordered: StayCardItem[],
  promotedIndex: number,
  cells: number
): { visible: StayCardItem[]; scrolled: boolean } {
  const from =
    promotedIndex >= cells ? Math.max(0, promotedIndex - cells + 1) : 0;
  const scrolled = from > 0;
  return { visible: ordered.slice(from, from + cells), scrolled };
}

/** Builds the model for one placement, one viewport and the chosen listing. */
export function buildSurfaceModel(params: {
  preview: PromotionPreviewData;
  stay: PromotionStayOption | null;
  placement: PlacementKey;
  viewport: PreviewViewport;
}): SurfaceModel {
  const { preview, stay, placement, viewport } = params;
  const promoted = stay ? preview.cards[stay.stayId] ?? null : null;

  // The home rail is rendered without dates, so the only numbers it carries
  // are its own result count and the search bar shown above it.
  const slug = stay?.destinationSlug ?? '';
  const destination = preview.destinations[slug];
  const source =
    placement === 'homepage'
      ? {
          list: preview.home.list,
          total: preview.home.total,
          checkInLabelVi: '',
          checkInLabelEn: '',
          nights: 0,
        }
      : placement === 'search'
        ? {
            list: preview.search.list,
            total: preview.search.total,
            checkInLabelVi: preview.search.checkInLabelVi,
            checkInLabelEn: preview.search.checkInLabelEn,
            nights: preview.search.nights,
          }
        : {
            list: destination?.list ?? [],
            total: destination?.total ?? 0,
            checkInLabelVi: destination?.checkInLabelVi ?? '',
            checkInLabelEn: destination?.checkInLabelEn ?? '',
            nights: destination?.nights ?? 0,
          };

  const { ordered, promotedIndex } = composeSurfaceOrder(source.list, promoted);
  const cells =
    placement === 'homepage' ? MODEL_CELLS[viewport].rail : MODEL_CELLS[viewport].grid;
  const { visible, scrolled } = visibleCells(ordered, promotedIndex, cells);

  return {
    placement,
    viewport,
    promoted,
    ordered,
    cells,
    visible,
    promotedIndex,
    scrolled,
    totalResults: source.total,
    destinationNameVi: stay?.destinationNameVi ?? '',
    destinationNameEn: stay?.destinationNameEn ?? '',
    checkInLabelVi: source.checkInLabelVi,
    checkInLabelEn: source.checkInLabelEn,
    nights: source.nights,
    heroCheckInLabelVi: preview.hero.checkInLabelVi,
    heroCheckInLabelEn: preview.hero.checkInLabelEn,
    heroNights: preview.hero.nights,
  };
}
