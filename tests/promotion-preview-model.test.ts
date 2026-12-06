/**
 * The ordering the placement preview shows.
 *
 * The preview is only useful if it puts the host's listing where the storefront
 * really puts it, so these tests pin that rule against the ranking code: on the
 * recommended sort a promoted listing heads the sponsored tier, right after the
 * listings that can receive guests tonight, and every other listing keeps the
 * order the surface returned. Nothing here may invent a listing or a position.
 */
import { describe, expect, it } from 'vitest';
import {
  MODEL_CELLS,
  MODEL_WIDTH,
  buildSurfaceModel,
  composeSurfaceOrder,
  visibleCells,
} from '@/components/host/promotion/preview-model';
import type { StayCardItem } from '@/modules/catalog';
import type { PromotionPreviewData } from '@/modules/promotion-console';
import type { PromotionStayOption } from '@/modules/sponsorships';

function card(id: string, overrides: Partial<StayCardItem> = {}): StayCardItem {
  return {
    id,
    slug: id,
    titleEn: id,
    titleVi: id,
    isReadyNow: false,
    isFeatured: false,
    featuredRank: 100,
    sponsored: false,
    ...overrides,
  } as unknown as StayCardItem;
}

const STAY: PromotionStayOption = {
  stayId: 'own-1',
  slug: 'own-1',
  titleEn: 'Own Stay',
  titleVi: 'Chỗ ở của tôi',
  destinationSlug: 'da-nang',
  destinationNameEn: 'Da Nang',
  destinationNameVi: 'Đà Nẵng',
  eligible: true,
  reasons: [],
};

function preview(list: StayCardItem[], nights = 30): PromotionPreviewData {
  const own = list.find((item) => item.id === STAY.stayId) ?? null;
  return {
    cards: own ? { [own.id]: own } : {},
    home: { list, total: list.length },
    hero: { checkInLabelVi: '13 thg 12', checkInLabelEn: '13 Dec', nights: 14 },
    search: {
      list,
      total: list.length,
      checkIn: '2026-12-13',
      checkInLabelVi: '13 thg 12',
      checkInLabelEn: '13 Dec 2026',
      nights,
    },
    destinations: {
      'da-nang': {
        list,
        total: list.length,
        checkIn: '2026-12-13',
        checkInLabelVi: '13 thg 12',
        checkInLabelEn: '13 Dec 2026',
        nights: 7,
      },
    },
  };
}

describe('composeSurfaceOrder', () => {
  it('heads the sponsored tier, after the listings that can host tonight', () => {
    const list = [
      card('ready-1', { isReadyNow: true }),
      card('plain-1'),
      card('own-1'),
      card('ready-2', { isReadyNow: true }),
      card('featured-1', { isFeatured: true, featuredRank: 1 }),
    ];
    const { ordered, promotedIndex } = composeSurfaceOrder(list, card('own-1'));
    expect(ordered.map((item) => item.id)).toEqual([
      'ready-1',
      'ready-2',
      'own-1',
      'plain-1',
      'featured-1',
    ]);
    expect(promotedIndex).toBe(2);
    // The card is marked the way a running campaign marks it, so the preview
    // shows the sponsored label guests would see.
    expect(ordered[promotedIndex].sponsored).toBe(true);
  });

  it('keeps the surface order of every other listing', () => {
    const list = [card('a'), card('own-1'), card('b'), card('c')];
    const { ordered } = composeSurfaceOrder(list, card('own-1'));
    expect(ordered.slice(1).map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('does not insert a listing the surface does not return', () => {
    const list = [card('a'), card('b')];
    const { ordered, promotedIndex } = composeSurfaceOrder(list, card('own-1'));
    expect(ordered).toEqual(list);
    expect(promotedIndex).toBe(-1);
  });

  it('leaves the list alone when no listing is chosen', () => {
    const list = [card('a'), card('b')];
    expect(composeSurfaceOrder(list, null)).toEqual({ ordered: list, promotedIndex: -1 });
  });
});

describe('visibleCells', () => {
  const ordered = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => card(id));

  it('shows the first cells while the position is on screen', () => {
    const { visible, scrolled } = visibleCells(ordered, 1, 4);
    expect(visible.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(scrolled).toBe(false);
  });

  it('scrolls to the position when it is past the first screenful', () => {
    const { visible, scrolled } = visibleCells(ordered, 5, 4);
    expect(visible.map((item) => item.id)).toEqual(['c', 'd', 'e', 'f']);
    expect(scrolled).toBe(true);
  });

  it('never pads a real result with an invented one', () => {
    const { visible } = visibleCells(ordered.slice(0, 2), 1, 4);
    expect(visible).toHaveLength(2);
  });
});

describe('buildSurfaceModel', () => {
  it('models each placement from its own surface', () => {
    const list = [card('ready', { isReadyNow: true }), card('own-1'), card('other')];
    const data = preview(list);

    const home = buildSurfaceModel({
      preview: data,
      stay: STAY,
      placement: 'homepage',
      viewport: 'desktop',
    });
    expect(home.cells).toBe(MODEL_CELLS.desktop.rail);
    // The home rail carries no dates; the search bar above it does.
    expect(home.nights).toBe(0);
    expect(home.heroNights).toBe(14);

    const search = buildSurfaceModel({
      preview: data,
      stay: STAY,
      placement: 'search',
      viewport: 'desktop',
    });
    expect(search.cells).toBe(MODEL_CELLS.desktop.grid);
    expect(search.nights).toBe(30);
    expect(search.totalResults).toBe(3);

    const destination = buildSurfaceModel({
      preview: data,
      stay: STAY,
      placement: 'destination',
      viewport: 'desktop',
    });
    expect(destination.nights).toBe(7);
    expect(destination.destinationNameVi).toBe('Đà Nẵng');
  });

  it('uses the phone measurements when the host switches the viewport', () => {
    const data = preview([card('own-1')]);
    const mobile = buildSurfaceModel({
      preview: data,
      stay: STAY,
      placement: 'search',
      viewport: 'mobile',
    });
    expect(mobile.cells).toBe(MODEL_CELLS.mobile.grid);
    expect(MODEL_WIDTH.mobile).toBeLessThan(MODEL_WIDTH.desktop);
  });

  it('reports a placement whose surface has no data for this listing', () => {
    const data = preview([card('own-1')]);
    const model = buildSurfaceModel({
      preview: { ...data, destinations: {} },
      stay: STAY,
      placement: 'destination',
      viewport: 'desktop',
    });
    expect(model.promotedIndex).toBe(-1);
    expect(model.visible).toEqual([]);
    expect(model.totalResults).toBe(0);
  });
});
