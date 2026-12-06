import { getCurrentUser } from '@/lib/auth/session';
import { dbQuery } from '@/lib/db';
import { parseStaySearchParams } from '@/lib/stay-search-params';
import { getDestinations, getLifestyles, searchStays } from '@/modules/catalog';
import { getPlatformFeeConfig } from '@/modules/platform-settings';
import { SearchStaysClient } from '@/components/SearchStaysClient';

export const dynamic = 'force-dynamic';

export default async function StaysPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const platformConfig = await getPlatformFeeConfig();
  // The browse page opens on the month tier: guests comparing whole stays
  // start from the longest commitment and dial down.
  const { filters, query } = parseStaySearchParams(sp, {
    defaultMinNights: platformConfig.defaultMinNights,
    defaultNights: 30,
  });

  const [user, destinations, lifestyles, stays] = await Promise.all([
    getCurrentUser(),
    getDestinations(),
    getLifestyles(),
    // Advertising surface: the search results.
    searchStays({ ...query, surface: 'search' }),
  ]);

  let savedIds: string[] = [];
  if (user) {
    const sv = await dbQuery<{ stay_id: string }>(
      'SELECT stay_id FROM saved_stays WHERE user_id = $1',
      [user.id]
    );
    savedIds = sv.rows.map((r) => r.stay_id);
  }

  return (
    <SearchStaysClient
      stays={stays}
      destinations={destinations}
      lifestyles={lifestyles}
      filters={filters}
      savedIds={savedIds}
      isAuthenticated={Boolean(user)}
      // This grid is the search advertising placement: the same surface the
      // campaigns were sold on, so its sponsored cards report their exposure.
      advertisingSurface="search"
    />
  );
}
