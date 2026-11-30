/**
 * Brand constants — one source for the wordmark, tagline and contact addresses.
 *
 * Colours, typography and layout are deliberately unchanged (see
 * docs/UI_PRINCIPLES.md): this file only centralises what the name is, so a
 * future rename touches one place instead of ~200 files.
 *
 * Internal identifiers keep their historical `vietnomad*` spelling on purpose
 * (cookies, env-variable names, PGlite directory, database enum values,
 * `@vietnomad.demo` fixtures). Renaming those would invalidate sessions and
 * deployed configuration without changing a single pixel. See
 * docs/BRAND_STAYORA.md for the full list.
 */
export const BRAND = {
  /** Wordmark. */
  name: 'Stayora',
  /** Positioning line, used in metadata and the footer. */
  tagline: 'Stay. Work. Live. Explore.',
  /** Compact form under the wordmark in the header. */
  lockup: 'Stay · Work · Live · Explore',
  /** Placeholder origin until the domain is purchased. */
  siteUrl: 'https://stayora.app',
  /** Default sender; override with RESEND_FROM_EMAIL in production. */
  emailFrom: 'Stayora <bookings@stayora.app>',
  /** Host support address shown in the Host Help Centre. */
  hostsEmail: 'hosts@stayora.app',
} as const;

/** `Stayora` + tagline, for page titles and social cards. */
export const BRAND_TITLE = `${BRAND.name} | ${BRAND.tagline}`;

/**
 * Brand mentions we are allowed to strip from a page title before the root
 * layout template (`%s · Stayora`) appends its own suffix.
 */
const BRAND_SUFFIX =
  /[\s]*(?:[|·—–-]\s*)(?:Stayora(?:\s+(?:Community|Stays|Editorial Team))?|VietNomad(?:\s+Stays)?)\s*$/i;

/**
 * Drops a trailing `| Stayora`-style suffix so titles do not render twice, e.g.
 * a CMS `seoTitle` stored before the rename.
 */
export function stripBrandSuffix(title: string): string {
  const cleaned = title.replace(BRAND_SUFFIX, '').trim();
  return cleaned || title;
}
