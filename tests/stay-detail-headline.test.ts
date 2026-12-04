/**
 * One heading per stay page — pinned in the source, because the page itself is
 * a server component that no jsdom test can render without a database.
 *
 * `/stays/[slug]` used to say the same thing twice: the `<h1>` carried the
 * host's own title, and the "Property Overview" section below opened with an
 * `<h2>` reading "Toàn bộ căn hộ dịch vụ tại Thảo Điền, TP.HCM" — the property
 * type and the area the header had already shown. A guest reads that as a
 * duplicate, and it is the second heading that would drift: it interpolates the
 * area label, so any future copy of it must stay on the allowlist too.
 *
 * These assertions keep it deleted, and keep the two facts that made it worth
 * writing in the first place honest:
 *  - the area string on this page still comes from `formatCardLocation`, i.e.
 *    the SAME allowlisted label the card prints (never the raw neighbourhood
 *    from stays.neighborhood_*);
 *  - the overview section still leads with its stats line, so removing the
 *    heading removed no information about capacity or room configuration.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const pageSource = readFileSync(
  join(process.cwd(), 'src/app/stays/[slug]/page.tsx'),
  'utf-8'
);

describe('stay detail page — the title above is the only headline', () => {
  it('no longer builds the "Toàn bộ … tại …" overview heading', () => {
    expect(pageSource).not.toContain('overviewTitle');
    expect(pageSource).not.toContain('Toàn bộ ${');
    expect(pageSource).not.toContain('Entire ${');
    expect(pageSource).not.toContain('Phòng riêng trong ${');
    expect(pageSource).not.toContain('Private room in ${');
    // The property-type label existed only to feed that heading, so it goes too:
    // an unused import here is the lint baseline's problem, and a re-added one
    // is how the duplicate heading comes back.
    expect(pageSource).not.toContain('formatPropertyTypeLabel');
    expect(pageSource).not.toContain('propertyLabel');
  });

  it('keeps exactly one h1 — the host-written title', () => {
    expect(pageSource.match(/<h1/g)).toHaveLength(1);
    const h1 = pageSource.slice(pageSource.indexOf('<h1'));
    expect(h1.slice(0, h1.indexOf('</h1>'))).toContain('{title}');
  });

  it('still takes every area string from the allowlisted card label', () => {
    expect(pageSource).toContain('formatCardLocation(stay, prefs.locale)');
    // The raw neighbourhood columns must not come back as a page heading, in
    // the reviews section, the Maps link or the neighbourhood explorer copy.
    expect(pageSource).not.toContain('stay.neighborhoodVi');
    expect(pageSource).not.toContain('stay.neighborhoodEn');
    expect(pageSource).toContain('areaLabel={areaLabel}');
  });

  it('keeps the overview section, now led by its stats line', () => {
    const section = pageSource.slice(pageSource.indexOf('{/* Section 3: Property Overview */}'));
    const body = section.slice(0, section.indexOf('</section>'));
    expect(body).toContain('overviewStats.join');
    // No heading element left at the top of that section: the first tag after
    // the opening <section> is the stats paragraph, not an <h2>.
    expect(body.indexOf('<h2')).toBe(-1);
    expect(body.indexOf('<section')).toBeLessThan(body.indexOf('overviewStats.join'));
  });
});
