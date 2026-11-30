import Link from 'next/link';
import type { Locale } from '@/lib/i18n';

export interface LifestyleTile {
  slug: string;
  nameEn: string;
  nameVi: string;
  heroImage: string;
  /** Live stays tagged with this lifestyle; omitted when zero. */
  stayCount: number;
}

/**
 * "Explore by lifestyle" — Editorial Travel & Lifestyle style.
 *
 * - One large horizontal image for "Sống gần biển" (Beach/Sea)
 * - Two small images side by side for "Gần gũi thiên nhiên" & "Nhịp sống đô thị"
 * - Two small images side by side for "Coliving & cộng đồng" & "Không gian yên tĩnh"
 * - One large horizontal image for "Làm việc & nghỉ dưỡng"
 *
 * Mobile-first: different layout based on the tile index (editorial mosaic).
 * No stay count on image. No dark overlay (prefer image quality).
 * Keep original paths and filter logic.
 */
export function LifestyleGrid({ tiles, locale }: { tiles: LifestyleTile[]; locale: Locale }) {
  const isVi = locale === 'vi';
  if (tiles.length === 0) return null;

  // Define layout mapping for the 6 tiles (Editorial style)
  // 0: Large (Sea)
  // 1, 2: Small side by side (Nature, Urban)
  // 3, 4: Small side by side (Coliving, Quiet)
  // 5: Large (Work & Rest)
  
  // We'll map the tiles to a CSS grid that handles mobile 1 column vs desktop mosaic.
  // Mobile: Stacked (one per row) or specific mosaic. The prompt says:
  // "One large horizontal for Sống gần biển / Làm việc & nghỉ dưỡng"
  // "Two small side by side for ..."
  // On mobile, "side by side" usually means 2 columns or stacked depending on interpretation.
  // But "Editorial Travel & Lifestyle, different from StayCard" implies the mosaic structure.
  // Let's implement the mobile layout as:
  // Index 0: Large (aspect-w-2 aspect-h-1)
  // Index 1, 2: Small (aspect-square or 4/5) side by side (2 columns on mobile)
  // Index 3, 4: Small side by side (2 columns on mobile)
  // Index 5: Large (aspect-w-2 aspect-h-1)
  
  // Note: The prompt specifically asks to remove the stay count and dark overlay.
  
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-12">
      {tiles.map((tile, index) => {
        const label = isVi ? tile.nameVi : tile.nameEn;
        
        // Layout logic for editorial style
        let spanClass = 'col-span-12'; // Default mobile full width
        let aspectClass = 'aspect-[4/5]'; // Default portrait
        
        // Mobile-first specific layout logic
        // Large horizontal (Index 0 and 5) -> aspect-w-2 aspect-h-1 on mobile? 
        // Actually, on mobile, "side by side" means 2 columns (grid-cols-2).
        // Large horizontal on mobile might be full width but shorter height (aspect-w-2 aspect-h-1).
        // Small side by side means col-span-6 (half width) on mobile.
        
        if (index === 0 || index === 5) {
          // Large horizontal
          spanClass = 'col-span-12';
          aspectClass = 'aspect-[2/1] md:aspect-[3/2]'; // Horizontal
        } else if (index === 1 || index === 2 || index === 3 || index === 4) {
          // Small side by side (2 columns on mobile)
          spanClass = 'col-span-6 md:col-span-6'; // Keep 2 columns on mobile, 2 columns on md too?
          // Let's refine based on "Two small images side by side"
          // On mobile: grid-cols-2 means col-span-6 is half width.
          aspectClass = 'aspect-[4/5]'; // Portrait/Square
        }

        // Desktop (lg) layout for Editorial mosaic:
        // 0: Large (span 12)
        // 1, 2: Small (span 6 each)
        // 3, 4: Small (span 6 each)
        // 5: Large (span 12)
        // This matches the description.
        
        const desktopSpan = (index === 0 || index === 5) ? 'lg:col-span-12' : 'lg:col-span-6';

        return (
          <Link
            key={tile.slug}
            href={`/stays?lifestyle=${tile.slug}`}
            className={`group relative block overflow-hidden rounded-[12px] bg-[#F2EDE3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#164E3F] ${spanClass} ${desktopSpan}`}
          >
            <div className={`relative ${aspectClass} w-full`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={tile.heroImage}
                alt={label}
                loading="lazy"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
              />
              {/* No dark overlay, limited overlay, prioritize image quality */}
              <div className="absolute inset-0 bg-transparent transition duration-300 group-hover:bg-black/5" />
              
              <div className="absolute inset-x-0 bottom-0 flex min-h-[2.5rem] flex-col justify-end p-2 sm:p-3">
                <h3 className="line-clamp-2 font-serif-display text-[14px] font-semibold leading-snug text-[#17221E] sm:text-[15px]">
                  {label}
                </h3>
                {/* Removed stay count as per instruction: "Bỏ số lượng chỗ ở trên ảnh" */}
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
