import type { Metadata } from 'next';
import { getDestinations } from '@/modules/catalog';
import { getPublishedCmsContents } from '@/modules/cms';
import { listCmsCategories } from '@/modules/cms-vietnomad';
import { getServerPreferences } from '@/lib/preferences';
import { GuidesIndexView } from '@/components/GuidesIndexView';

export const dynamic = 'force-dynamic';

const GUIDE_CONTENT_TYPES = [
  'article',
  'destination_guide',
  'neighborhood_guide',
  'local_guide',
  'community_story',
  'landing_page',
  'faq',
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getServerPreferences();
  const isVi = locale === 'vi';
  return {
    title: isVi
      ? 'Cẩm nang địa phương | VietNomad Stays'
      : 'Local guides | VietNomad Stays',
    description: isVi
      ? 'Hướng dẫn từng khu vực, mẹo sinh hoạt và ghi chú internet cho kỳ lưu trú dài ngày tại Việt Nam, do đội ngũ VietNomad biên soạn.'
      : 'Neighborhood guides, living tips and internet notes for longer stays in Vietnam, written by the VietNomad team.',
  };
}

export default async function GuidesIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; destination?: string }>;
}) {
  const sp = await searchParams;
  const activeCategory = sp.category?.trim() || undefined;
  const activeDestination = sp.destination?.trim() || undefined;

  // One unfiltered pull of everything published, then the view is filtered in
  // memory — the same conditions the module applies (category slug or legacy
  // category key; destination slug) — so the category filter can also know
  // which categories actually carry published stories. The old chip row
  // listed every category in the taxonomy, so three of five chips led to an
  // empty page; counting drafts (as taxonomy article_count does) would have
  // kept that hole open.
  const [prefs, published, categories, destinations] = await Promise.all([
    getServerPreferences(),
    getPublishedCmsContents({ contentTypes: [...GUIDE_CONTENT_TYPES], limit: 100 }),
    listCmsCategories(),
    getDestinations(),
  ]);

  const inCategory = (slug: string) => (g: (typeof published)[number]) =>
    g.categorySlug === slug || g.category === slug;
  const inDestination = (slug: string) => (g: (typeof published)[number]) =>
    g.destinationSlug === slug;

  const guides = published.filter(
    (g) =>
      (!activeCategory || inCategory(activeCategory)(g)) &&
      (!activeDestination || inDestination(activeDestination)(g))
  );

  const publishedPerCategory = new Map<string, number>();
  for (const g of published) {
    const key = g.categorySlug ?? g.category;
    if (key) publishedPerCategory.set(key, (publishedPerCategory.get(key) ?? 0) + 1);
  }
  const liveCategories = categories.filter((c) => (publishedPerCategory.get(c.slug) ?? 0) > 0);

  return (
    <GuidesIndexView
      guides={guides}
      categories={liveCategories}
      destinations={destinations}
      locale={prefs.locale}
      activeCategory={activeCategory}
    />
  );
}
