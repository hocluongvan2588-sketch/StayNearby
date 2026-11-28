// Emoji anchors for destination suggestion chips/rows (Airbnb-style
// suggestion lists); unknown slugs fall back to a neutral pin.
export const DEST_EMOJI: Record<string, string> = {
  'da-nang': '🌊',
  'ha-noi': '🏯',
  'hoi-an': '🏮',
  'ho-chi-minh': '🌆',
  hcmc: '🌆',
  saigon: '🌆',
  'da-lat': '🌲',
  'phu-quoc': '🏝️',
};

export function destEmoji(slug: string): string {
  return DEST_EMOJI[slug] ?? '📍';
}
