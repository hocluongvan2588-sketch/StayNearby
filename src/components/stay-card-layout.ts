/**
 * One stay-card width for the whole homepage.
 *
 * The featured rail and the long-stay deals grid used to size cards differently
 * (rail 23% of the container, deals a third of a grid), so the same card looked
 * bigger in one section than the other. Both now read this single token:
 * 43% ≈ two cards plus a sliver of the third on phones, three at md, four at lg.
 *
 * It is a width, never a stretch: with fewer cards than columns the remaining
 * space stays empty instead of widening the cards.
 */
export const HOME_STAY_CARD_WIDTH = 'w-[43%] md:w-[31%] lg:w-[23%]';

/** Rail item: same width, plus the snap/scroll behaviour only a rail needs. */
export const HOME_STAY_RAIL_ITEM = `${HOME_STAY_CARD_WIDTH} shrink-0 snap-start`;
