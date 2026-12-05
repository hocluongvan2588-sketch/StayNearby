import { requireRole } from '@/lib/auth/session';
import { errJson, okJson } from '@/lib/http';
import { getServerPreferences } from '@/lib/preferences';
import { searchAddresses } from '@/lib/geocode';

/**
 * Address autocomplete candidates for the listing editor's location section:
 * OpenStreetMap Nominatim proxied server-side (Vietnam-only, host locale),
 * so the host types an address instead of pasting a Google Maps link.
 */
export async function GET(req: Request) {
  try {
    await requireRole(['host', 'admin']);
    const { locale } = await getServerPreferences();
    const q = new URL(req.url).searchParams.get('q') ?? '';
    const candidates = await searchAddresses(q, locale);
    return okJson({ candidates });
  } catch (err) {
    return errJson(err);
  }
}
