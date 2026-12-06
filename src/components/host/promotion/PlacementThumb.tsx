'use client';

/**
 * Placement thumbnail: a small wireframe of the surface the placement buys.
 *
 * Drawn with plain blocks in the brand palette — no stock image and no
 * decorative icon standing in for the layout, because the point of the picture
 * is the layout: where the section sits, how many cards are around it, and
 * which one is the advertising position.
 */
import type { PlacementKey } from '@/modules/platform-settings';

const BLOCK = 'rounded-[3px] bg-[#E5DFD3]';
const SLOT = 'rounded-[3px] bg-[#164E3F]';

function Frame({ children, selected }: { children: React.ReactNode; selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-[60px] w-[92px] shrink-0 flex-col overflow-hidden rounded-lg border bg-white p-1.5 ${
        selected ? 'border-[#164E3F]' : 'border-[#E5DFD3]'
      }`}
    >
      {children}
    </span>
  );
}

/** Home page: header, banner with the search panel, then the featured rail. */
function HomepageThumb({ selected }: { selected: boolean }) {
  return (
    <Frame selected={selected}>
      <span className={`mb-1.5 block h-1.5 w-8 ${BLOCK}`} />
      <span className="mb-1.5 flex h-6 flex-col justify-center gap-1 rounded-[3px] bg-[#0F392E] px-1.5">
        <span className="block h-1 w-10 rounded-[2px] bg-white/40" />
        <span className="block h-1.5 w-full rounded-[2px] bg-white/85" />
      </span>
      <span className="flex gap-1">
        <span className={`h-6 flex-1 ${SLOT}`} />
        <span className={`h-6 flex-1 ${BLOCK}`} />
        <span className={`h-6 flex-1 ${BLOCK}`} />
        <span className={`h-6 w-2 ${BLOCK}`} />
      </span>
    </Frame>
  );
}

/** Search results: header, toolbar, filter sidebar and the results grid. */
function SearchThumb({ selected }: { selected: boolean }) {
  return (
    <Frame selected={selected}>
      <span className={`mb-1.5 block h-1.5 w-8 ${BLOCK}`} />
      <span className={`mb-1.5 block h-1.5 w-full ${BLOCK}`} />
      <span className="flex gap-1.5">
        <span className="flex w-4 shrink-0 flex-col gap-1">
          <span className={`block h-1.5 w-full ${BLOCK}`} />
          <span className={`block h-1.5 w-full ${BLOCK}`} />
          <span className={`block h-1.5 w-3/4 ${BLOCK}`} />
        </span>
        <span className="grid flex-1 grid-cols-3 gap-1">
          <span className={`h-4 ${SLOT}`} />
          <span className={`h-4 ${BLOCK}`} />
          <span className={`h-4 ${BLOCK}`} />
          <span className={`h-4 ${BLOCK}`} />
          <span className={`h-4 ${BLOCK}`} />
          <span className={`h-4 ${BLOCK}`} />
        </span>
      </span>
    </Frame>
  );
}

/** Destination page: header, city title, section nav, then the stays grid. */
function DestinationThumb({ selected }: { selected: boolean }) {
  return (
    <Frame selected={selected}>
      <span className={`mb-1.5 block h-1.5 w-8 ${BLOCK}`} />
      <span className={`mb-1 block h-2.5 w-16 ${BLOCK}`} />
      <span className="mb-1.5 flex gap-1.5">
        <span className="block h-1 w-6 rounded-[2px] bg-[#164E3F]" />
        <span className={`block h-1 w-6 ${BLOCK}`} />
        <span className={`block h-1 w-6 ${BLOCK}`} />
      </span>
      <span className="grid flex-1 grid-cols-3 gap-1">
        <span className={`h-5 ${SLOT}`} />
        <span className={`h-5 ${BLOCK}`} />
        <span className={`h-5 ${BLOCK}`} />
        <span className={`h-5 ${BLOCK}`} />
        <span className={`h-5 ${BLOCK}`} />
        <span className={`h-5 ${BLOCK}`} />
      </span>
    </Frame>
  );
}

export function PlacementThumb({
  placement,
  selected = false,
}: {
  placement: PlacementKey;
  selected?: boolean;
}) {
  if (placement === 'search') return <SearchThumb selected={selected} />;
  if (placement === 'destination') return <DestinationThumb selected={selected} />;
  return <HomepageThumb selected={selected} />;
}
