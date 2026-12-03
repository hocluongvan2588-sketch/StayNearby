import { fold, isPublicAreaTerm } from '@/lib/card-location';

/**
 * Title place-guard — the allowlist's other half.
 *
 * `card-location.ts` limits what a public CARD may reveal to the city or an
 * allowlisted broad area. The host-written title sits on that same card, so a
 * title naming a street, ward, building or lake hands over exactly what the
 * allowlist withheld — and the exact address is never public at all (it
 * unlocks on the member dashboard once a booking is RESERVED_LOCKED).
 *
 * This module is a VALIDATION, never a rewrite: the host keeps their own
 * wording, they just cannot publish a locator through it. On a hit the host
 * module refuses the save (or the submit-for-review) with a message that quotes
 * the offending words in the host's own language and says what to do instead.
 *
 * Four rules, most specific first; one leak per term per language, because the
 * same name is usually caught twice (once from the address, once as a named
 * feature) and the host only needs telling once:
 *
 *  1. `admin_unit` — ward/district numbers and names: too fine whatever the
 *     language calls them;
 *  2. `street_marker` — street/alley markers, i.e. the address by another
 *     route;
 *  3. `address_token` — a place name lifted from THIS stay's own address and
 *     neighbourhood fields. This rule needs no gazetteer: whatever the host
 *     filed as their address becomes the fence for their title;
 *  4. `named_feature` — a KNOWN place name beside a natural-feature word
 *     (lake, river, bridge, bay…), for names the address does not contain.
 *
 * Deliberate non-rules, each one a false positive found by reading the live
 * catalogue: a feature word alone proves nothing ("Jade Lake Residence" is
 * branding, not a coordinate); unaccented `quan`/`phuong`/`xa` are ordinary
 * Vietnamese words and given names ("quan trọng", Phương, "xa xôi") so they
 * only count with a unit number; bare "duong" is the surname Dương, so only
 * the accented `đường` marks a street; "st" needs its dot or it matches St
 * Moritz; and "Căn Hộ" is an apartment, never a lake, even though "hộ" and
 * "hồ" fold to the same string.
 */

export interface TitlePlaceGuardInput {
  titleEn: string;
  titleVi: string;
  destinationNameEn: string;
  destinationNameVi: string;
  neighborhoodEn?: string | null;
  neighborhoodVi?: string | null;
  exactAddress?: string | null;
}

export type TitlePlaceLeakKind =
  | 'admin_unit'
  | 'street_marker'
  | 'address_token'
  | 'named_feature';

export interface TitlePlaceLeak {
  /** The host's own spelling of the offending name, as typed in the title. */
  term: string;
  kind: TitlePlaceLeakKind;
  titleLocale: 'en' | 'vi';
  evidence: string;
}

/**
 * A JS regex word boundary cannot delimit Vietnamese text: `\w` is only
 * `[A-Za-z0-9_]`, so `đ` and `õ`/`ộ`/`ự` are NON-word characters. `\bđường`
 * never matches (no boundary before a non-word `đ` after a space) and `\bngõ`
 * never matches either (no boundary after a non-word `õ`). Boundaries have to
 * be spelled out, and the character class has to include `Đ`/`đ`, which sits
 * outside the `À-ỹ` block.
 */
const V_WORD = 'A-Za-zÀ-ỹĐđ0-9';
const LEADING = `(?<![${V_WORD}])`;
const TRAILING = `(?![${V_WORD}])`;

/**
 * Administrative units: too fine for a public card whatever they are called.
 *
 * The accented Vietnamese and the English forms are unambiguous, so they match
 * with or without a unit number. Their unaccented spellings do NOT: "quan" is
 * also "quan trọng", "phuong" is also the given name Phương, "xa" is also "xa
 * xôi". Those only count when a unit number follows, which no ordinary word does.
 *
 * The match is captured so the message can quote the host's own capitalisation;
 * `matchAll` results must therefore read group 1, not group 0.
 */
const ADMIN_UNIT_RE = new RegExp(
  `${LEADING}(` +
    [
      '(?:phường|quận|huyện|thị trấn|xã|tổ dân phố|khu phố|ward|district|township|commune)(?:\\s*\\d+|\\s+[A-Za-zÀ-ỹ]+)?',
      '(?:phuong|quan|huyen|thi tran|to dan pho|khu pho|xa)\\s+\\d+',
    ].join('|') +
    `)${TRAILING}`,
  'gi'
);

/**
 * Street-level markers, in both languages, including the Vietnamese alley, plus
 * up to three words of the name that follows so the message can quote it back.
 *
 * Only unambiguous tokens: "Đường" with its diacritic, never bare "duong",
 * because Dương is a common surname and "Duong Family Villa" is not an address.
 * "St" needs its dot so a title naming St Moritz passes.
 */
const STREET_MARKER_RE = new RegExp(
  `${LEADING}(` +
    [
      'đường', 'ngõ', 'hẻm', 'ngách', 'kiệt', 'đại lộ', 'quốc lộ',
      'street', 'st\\.', 'road', 'rd\\.', 'alley', 'lane', 'avenue', 'ave\\.',
      'boulevard', 'blvd\\.', 'highway',
    ].join('|') +
    `)(?:\\s+[${V_WORD}.]{2,}){0,3}${TRAILING}`,
  'gi'
);

/**
 * Natural features. A feature word alone proves nothing — "Lake House" is
 * branding — so rule 4 only fires when the name beside it is a known place.
 * Folded (diacritics dropped) so one list serves both languages. Multi-word
 * entries ("thung lung") are matched as a unit by the two-pass scan below.
 */
const FEATURE_WORDS = [
  'ho', 'lake', 'song', 'river', 'suoi', 'stream', 'thac', 'waterfall',
  'doi', 'hill', 'nui', 'mountain', 'thung lung', 'valley', 'ban dao',
  'peninsula', 'cau', 'bridge', 'bai', 'beach', 'vinh', 'bay', 'dam',
  'lagoon', 'mui', 'cape', 'bien', 'sea', 'dao', 'island',
];

/**
 * Real place names that are finer than a card may show, but that do not appear
 * in the stay's own address — so rule 3 cannot see them. Seeded from the live
 * catalogue (the listings this guard was written for) plus the landmarks
 * guests actually navigate by. Same philosophy as `PUBLIC_AREAS` in
 * card-location.ts: a name not listed is treated as branding and allowed, and
 * widening the list later is a one-line change here.
 */
const KNOWN_MICRO_PLACES: Record<string, string[]> = {
  '*': [
    // Sông Hương is in Huế, not Hội An — a live listing named "Perfume River
    // Suites" sits in Hội An, so the name is both too fine and misleading.
    // Matched one word at a time: "Sông Hương" and "Perfume River" both pair a
    // feature word with the name, which is the only shape rule 4 recognises.
    'huong',
    'perfume',
  ],
  'Da Lat': ['xuan huong', 'tuyen lam', 'lang hoa', 'cam ly'],
  'Da Nang': ['han', 'rong', 'my khe', 'non nuoc', 'tien sa', 'nam o'],
  Hanoi: ['guom', 'hoan kiem', 'truc bach', 'giang vo', 'kim lien'],
  'Ho Chi Minh City': ['nhieu loc', 'thi nghe', 'ben nghe', 'ben thanh'],
  'Phu Quoc': ['cua duong', 'cua can', 'duong dong', 'an thoi', 'bai dai'],
  'Hoi An': ['an bang', 'cua dai', 'cam thanh', 'tan thanh'],
};

/**
 * Words that appear in addresses but locate nothing on their own.
 *
 * Only the GENERIC feature words are dropped. The short Vietnamese ones are
 * kept, because in a proper name they are part of the name: "Hồ Tùng Mậu" is a
 * street, "Cầu Giấy" is a district, "Đảo Ngọc" is an island. Stripping "ho"
 * from the first would quote "Tung Mau" back to a host who wrote "Ho Tung Mau".
 */
const ADDRESS_STOPWORDS = new Set([
  'road', 'street', 'st', 'rd', 'alley', 'lane', 'terrace', 'coast', 'beach',
  'city', 'town', 'province', 'district', 'ward', 'quarter', 'village',
  'hamlet', 'group', 'block', 'apartment', 'building', 'floor', 'room',
  'duong', 'pho', 'phuong', 'quan', 'huyen', 'thanh', 'tinh', 'thon',
  'ap', 'khu', 'to', 'so', 'nha', 'chung', 'cu', 'toa', 'tang', 'hem', 'ngo',
  'lake', 'river', 'valley', 'hill', 'mountain', 'bay', 'sea', 'island',
  'bridge', 'stream', 'waterfall', 'peninsula', 'lagoon', 'cape', 'ridge',
  'view', 'central', 'park', 'corner', 'side',
]);

/**
 * Drafts carry a placeholder instead of an address ("Address unlocked upon
 * confirmation"). Reading it as vocabulary would turn its own words into
 * candidate place names, so a value with no house number and no comma is not
 * treated as an address at all.
 */
function isRealAddress(raw: string | null | undefined): boolean {
  const value = String(raw ?? '').trim();
  if (!value) return false;
  return /\d/.test(value) || value.includes(',');
}

/** Split a comma-separated address into its place segments. */
function addressSegments(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The locating words of one address segment: house numbers, unit words and
 * generic feature words removed, folded. Returns null when nothing significant
 * is left ("Ward 4", "Da Lat") or when only one word survives — a single short
 * word matches too much ordinary vocabulary to be evidence on its own.
 */
function segmentName(
  segment: string,
  destinationTokens: Set<string>
): string | null {
  const words = fold(segment)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0 && !/^\d+$/.test(w) && !ADDRESS_STOPWORDS.has(w));
  const kept = words.filter((w) => !destinationTokens.has(w));
  if (kept.length < 2) return null;
  return kept.join(' ');
}

/** Whole-word occurrence of a folded multi-word name inside a folded title. */
function containsName(foldedTitle: string, name: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(
    foldedTitle
  );
}

/**
 * The host's own spelling of a name the guard matched on folded text, so the
 * message can quote "An Thượng" back to them instead of "an thuong". Rules 3
 * and 4 compare diacritic-free, which is why "Tuyền Lâm" in a Vietnamese title
 * matches "Tuyen Lam" in an English address.
 */
function originalSpelling(title: string, foldedName: string): string | null {
  const words = title.split(/\s+/).filter(Boolean);
  const wanted = foldedName.split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return null;
  for (let i = 0; i + wanted.length <= words.length; i += 1) {
    const slice = words.slice(i, i + wanted.length);
    const matches = slice.every(
      (word, j) => fold(word.replace(/[^A-Za-zÀ-ỹĐđ0-9]/g, '')) === wanted[j]
    );
    if (matches) return slice.join(' ');
  }
  return null;
}

/**
 * Find the place names in a listing title that are finer than the public card
 * is allowed to be. Empty array means the title is safe to publish. An empty
 * title string means "not being checked" — the caller passes only the halves
 * the host actually rewrote, so grandfathered wording is never re-judged.
 */
export function findTitlePlaceLeaks(input: TitlePlaceGuardInput): TitlePlaceLeak[] {
  const leaks: TitlePlaceLeak[] = [];
  const seen = new Set<string>();
  // One entry per term, not per rule: the same name is usually caught twice
  // (once from the address, once as a named feature) and the host only needs to
  // be told once. The rules run most-specific first, so that kind is the one kept.
  const push = (leak: TitlePlaceLeak) => {
    const key = `${leak.titleLocale}:${fold(leak.term)}`;
    if (seen.has(key)) return;
    seen.add(key);
    leaks.push(leak);
  };

  const destinationTokens = new Set([
    ...fold(input.destinationNameEn).split(/[^a-z0-9]+/),
    ...fold(input.destinationNameVi).split(/[^a-z0-9]+/),
  ].filter(Boolean));

  // Rule 3's vocabulary: every place name this stay's own address and
  // neighbourhood strings contain, minus the city and minus the areas the card
  // is allowed to show anyway.
  const addressNames = new Set<string>();
  for (const raw of [
    isRealAddress(input.exactAddress) ? input.exactAddress : null,
    input.neighborhoodEn,
    input.neighborhoodVi,
  ]) {
    for (const segment of addressSegments(raw)) {
      if (isPublicAreaTerm(input.destinationNameEn, segment)) continue;
      if (destinationTokens.has(fold(segment).replace(/[^a-z0-9 ]/g, '').trim())) continue;
      const name = segmentName(segment, destinationTokens);
      if (name) addressNames.add(name);
    }
  }

  // Rule 4's vocabulary, plus anything the host declared as their neighbourhood
  // — a name the host themselves filed under "neighbourhood" is by definition
  // more specific than the city.
  const knownPlaces = new Set<string>(KNOWN_MICRO_PLACES['*'] ?? []);
  for (const name of KNOWN_MICRO_PLACES[input.destinationNameEn.trim()] ?? []) {
    knownPlaces.add(fold(name));
  }
  for (const raw of [input.neighborhoodEn, input.neighborhoodVi]) {
    for (const segment of addressSegments(raw)) {
      if (isPublicAreaTerm(input.destinationNameEn, segment)) continue;
      const name = segmentName(segment, destinationTokens);
      if (name) knownPlaces.add(name);
    }
  }

  const titles: Array<{ locale: 'en' | 'vi'; raw: string }> = [
    { locale: 'en', raw: input.titleEn },
    { locale: 'vi', raw: input.titleVi },
  ];

  for (const { locale, raw } of titles) {
    const title = raw.trim();
    if (!title) continue;
    const foldedTitle = fold(title);

    // 1. Administrative units.
    for (const m of title.matchAll(ADMIN_UNIT_RE)) {
      push({
        term: (m[1] ?? m[0]).trim(),
        kind: 'admin_unit',
        titleLocale: locale,
        evidence: 'administrative unit',
      });
    }

    // 2. Street-level markers.
    for (const m of title.matchAll(STREET_MARKER_RE)) {
      push({
        term: (m[1] ?? m[0]).trim(),
        kind: 'street_marker',
        titleLocale: locale,
        evidence: 'street or alley marker',
      });
    }

    // 3. Names lifted from this stay's own address.
    for (const name of addressNames) {
      if (containsName(foldedTitle, name)) {
        push({
          term: originalSpelling(title, name) ?? name,
          kind: 'address_token',
          titleLocale: locale,
          evidence: 'the property address',
        });
      }
    }

    // 4. A known place next to a natural-feature word. Scanned in two passes:
    // one alternation cannot serve, because a greedy branch on the left consumes
    // the words the right branch needed ("gac lung cau rong" matches "… cau"
    // first and the scan resumes past it, hiding "cau rong").
    for (const feature of FEATURE_WORDS) {
      const passes = [
        new RegExp(`(?<![a-z0-9])${feature}\\s+([a-z0-9]+(?:\\s+[a-z0-9]+)?)`, 'g'),
        new RegExp(`([a-z0-9]+(?:\\s+[a-z0-9]+)?)\\s+${feature}(?![a-z0-9])`, 'g'),
      ];
      for (const pattern of passes) {
        for (const m of foldedTitle.matchAll(pattern)) {
          const name = (m[1] ?? '').trim();
          if (!name || name.length < 3) continue;
          // "Căn Hộ" is Vietnamese for apartment; its "hộ" is not a lake.
          if (feature === 'ho' && /(^|[^a-z0-9])can\s+ho($|[^a-z0-9])/.test(foldedTitle)) {
            const beforeCan = new RegExp(`can\\s+ho\\s+${name.replace(/\s+/g, '\\s+')}`);
            if (beforeCan.test(foldedTitle)) continue;
          }
          // The gazetteer stores names both with and without their feature word
          // ("cau rong" for Cầu Rồng, "xuan huong" for Hồ Xuân Hương), and the
          // title may put the feature on either side, so all three spellings are
          // candidates. A name that matches none is branding and passes.
          const hit = [name, `${feature} ${name}`, `${name} ${feature}`].find((c) =>
            knownPlaces.has(c)
          );
          if (!hit) continue;
          push({
            term: originalSpelling(title, hit) ?? hit,
            kind: 'named_feature',
            titleLocale: locale,
            evidence: `a known place name next to "${feature}"`,
          });
        }
      }
    }
  }

  return leaks;
}

/** Where the name came from, in the language the host is reading. */
const EVIDENCE_COPY: Record<TitlePlaceLeakKind, { en: string; vi: string }> = {
  admin_unit: { en: 'an administrative unit', vi: 'đơn vị hành chính' },
  street_marker: { en: 'a street or alley marker', vi: 'tên đường hoặc hẻm' },
  address_token: { en: 'the property address', vi: 'địa chỉ căn' },
  named_feature: { en: 'a known place name', vi: 'địa điểm cụ thể' },
};

export function titlePlaceLeakMessage(leaks: TitlePlaceLeak[], locale: 'en' | 'vi'): string {
  if (leaks.length === 0) return '';
  // Quote the title the host is reading about. A Vietnamese host who is told to
  // remove "Xuan Huong" cannot find that string in what they typed — it says
  // "Hồ Xuân Hương" — so the leaks from their own language come first, and the
  // other language's leaks are only used when there is no match.
  const own = leaks.filter((leak) => leak.titleLocale === locale);
  const first = (own.length > 0 ? own : leaks)[0]!;
  const more = leaks.length > 1 ? ` (+${leaks.length - 1})` : '';
  const where = EVIDENCE_COPY[first.kind][locale];
  return locale === 'vi'
    ? `Tên chỗ ở có địa danh "${first.term}"${more} lấy từ ${where}. Tên hiển thị trên card tìm kiếm công khai, nên tên đường, phường, hồ hoặc cây cầu sẽ giúp khách tìm ra toà nhà và đặt phòng ngoài nền tảng. Hãy đặt tên cho chính không gian (ví dụ "Căn hộ gác lửng ban công"), và để khu vực cho ô "Khu vực" quyết định.`
    : `The listing title names "${first.term}"${more} from ${where}. Titles sit on public search cards, so a street, ward, lake or bridge name lets a guest find the building and book around the platform. Name the space itself instead (for example "Courtyard Loft with Balcony") and leave the area to the neighbourhood field.`;
}
