/**
 * Homepage evidence — section order, lifestyle tiles, de-duplication, carousel
 * controls and personalisation, on desktop and mobile, in VI and EN.
 *
 *   npm run dev
 *   LD_LIBRARY_PATH=/tmp/al2023libs/lib node scripts/screenshot-home.cjs
 *
 * Screens land in artifacts/home-sections/.
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = process.env.PREVIEW_BASE || 'http://localhost:3000';
const ART = path.join(process.cwd(), 'artifacts', 'home-sections');
const GUEST = { email: 'nomad@vietnomad.demo', password: 'NomadPass!2026' };

const EXPECTED_LIFESTYLES_VI = [
  'Sống gần biển',
  'Gần gũi thiên nhiên',
  'Nhịp sống đô thị',
  'Coliving & cộng đồng',
  'Không gian yên tĩnh',
  'Làm việc & nghỉ dưỡng',
];

const EXPECTED_ORDER = [
  'featured',
  'lifestyle',
  'destinations',
  'deals',
  'local',
  'community',
  'guides',
];

const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` · ${extra}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const setLocale = (page, locale) =>
  page.setCookie(
    { name: 'vn_locale', value: locale, domain: 'localhost', path: '/' },
    { name: 'vn_currency', value: 'VND', domain: 'localhost', path: '/' }
  );

/**
 * Load every photo before the screenshot.
 *
 * Walking the scroll position is not enough: a fast jump can skip past a lazy
 * image, which then never enters the viewport and never loads — leaving empty
 * frames in the evidence. So each image is scrolled into view in turn, and the
 * wait is capped so a slow asset can never hang the run.
 */
const warmImages = async (page) => {
  await page.evaluate(async () => {
    const images = [...document.images];
    // Vertical only: scrolling each photo into view must not nudge the
    // horizontal rails, or the arrow checks below would see a scrolled rail.
    for (const img of images) {
      const top = img.getBoundingClientRect().top + window.scrollY - window.innerHeight / 2;
      window.scrollTo(0, Math.max(0, top));
      await new Promise((r) => setTimeout(r, 70));
    }
    window.scrollTo(0, 0);
    await Promise.all(
      images.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              const done = () => resolve();
              img.addEventListener('load', done, { once: true });
              img.addEventListener('error', done, { once: true });
              setTimeout(done, 4000);
            })
      )
    );
  });
  await sleep(300);
};

const hideOverlays = (page) =>
  page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
  });

async function shot(page, name, options = {}) {
  await hideOverlays(page);
  await page.screenshot({ path: path.join(ART, name), ...options });
  console.log('  · shot', name);
}

async function shotSection(page, name, selector) {
  await hideOverlays(page);
  const el = await page.$(selector);
  if (!el) return;
  await el.screenshot({ path: path.join(ART, name) });
  console.log('  · shot', name);
}

(async () => {
  fs.mkdirSync(ART, { recursive: true });
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox', '--lang=vi-VN'],
    executablePath: await chromium.executablePath(),
    headless: 'shell',
    protocolTimeout: 180000,
  });

  // ------------------------------------------------------------ guest, VI
  const desktop = await browser.newPage();
  await desktop.setViewport({ width: 1440, height: 900 });
  await setLocale(desktop, 'vi');
  await desktop.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await sleep(700);
  await warmImages(desktop);

  const order = await desktop.$$eval('[data-section]', (els) =>
    els.map((el) => el.getAttribute('data-section'))
  );
  check('sections render in the briefed order', JSON.stringify(order) === JSON.stringify(EXPECTED_ORDER), order.join(' → '));

  const chips = await desktop.$$eval('section [href="/deals"], section [href="/stays"]', (els) =>
    els.slice(0, 2).map((el) => el.textContent.trim())
  );
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  check('quick filters carry no decorative emoji', chips.every((label) => !emoji.test(label)), chips.join(' | '));

  // Lifestyle tiles: six, portrait 4:5, unique images, distinct from stay cards
  const tiles = await desktop.$$eval('[data-section="lifestyle"] a', (els) =>
    els.map((el) => {
      const img = el.querySelector('img');
      const box = el.getBoundingClientRect();
      return {
        href: el.getAttribute('href'),
        src: img ? img.getAttribute('src') : '',
        alt: img ? img.getAttribute('alt') : '',
        ratio: box.height / box.width,
      };
    })
  );
  check('six lifestyle tiles', tiles.length === 6, `${tiles.length}`);
  check(
    'tiles link to filtered search',
    tiles.every((t) => t.href && t.href.startsWith('/stays?lifestyle=')),
    tiles.map((t) => t.href).join(' ')
  );
  check(
    'tiles are portrait 4:5',
    tiles.every((t) => Math.abs(t.ratio - 1.25) < 0.02),
    tiles.map((t) => t.ratio.toFixed(2)).join(', ')
  );
  check('every tile has its own image', new Set(tiles.map((t) => t.src)).size === tiles.length);
  check(
    'lifestyle art is not StayCard art',
    tiles.every((t) => t.src.includes('/images/lifestyles/')),
    tiles.map((t) => path.basename(t.src)).join(', ')
  );

  const lifestyleLabels = await desktop.$$eval('[data-section="lifestyle"] h3', (els) =>
    els.map((el) => el.textContent.trim())
  );
  check(
    'lifestyle tiles use the six briefed labels, in order',
    JSON.stringify(lifestyleLabels) === JSON.stringify(EXPECTED_LIFESTYLES_VI),
    lifestyleLabels.join(' | ')
  );

  // One card size across both stay blocks: 3 deals must not stretch, and a
  // deal card must be exactly as wide as a featured card.
  const cardWidths = await desktop.evaluate(() => {
    const width = (section) => {
      const card = document.querySelector(`[data-section="${section}"] article`);
      return card ? Math.round(card.getBoundingClientRect().width) : 0;
    };
    return { featured: width('featured'), deals: width('deals') };
  });
  check(
    'featured and deal cards share one width',
    cardWidths.featured > 0 && Math.abs(cardWidths.featured - cardWidths.deals) <= 2,
    `${cardWidths.featured}px vs ${cardWidths.deals}px`
  );
  const dealRowFill = await desktop.evaluate(() => {
    const row = document.querySelector('[data-section="deals"] .flex.flex-wrap');
    if (!row) return null;
    const cards = [...row.children].map((el) => el.getBoundingClientRect().width);
    return { row: Math.round(row.clientWidth), widest: Math.round(Math.max(...cards)) };
  });
  check(
    'deals keep card width instead of stretching',
    dealRowFill ? dealRowFill.widest < dealRowFill.row * 0.5 : false,
    JSON.stringify(dealRowFill)
  );

  // De-duplication between featured and deals
  const featuredHrefs = await desktop.$$eval('[data-section="featured"] a[href^="/stays/"]', (els) =>
    els.map((el) => el.getAttribute('href'))
  );
  const dealHrefs = await desktop.$$eval('[data-section="deals"] a[href^="/stays/"]', (els) =>
    els.map((el) => el.getAttribute('href'))
  );
  const featuredUnique = new Set(featuredHrefs);
  const dealUnique = new Set(dealHrefs);
  const overlap = [...dealUnique].filter((href) => featuredUnique.has(href));
  check(
    'deals do not repeat featured stays',
    overlap.length === 0,
    `${featuredUnique.size} featured / ${dealUnique.size} deals`
  );

  // Carousel controls follow real scrollability
  const railState = await desktop.evaluate(() => {
    const rail = document.querySelector('[data-section="featured"] .rail-scroll');
    if (!rail) return null;
    const scroller = rail.parentElement;
    const buttons = [...scroller.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    return { scrollable: rail.scrollWidth - rail.clientWidth > 4, buttons };
  });
  check(
    'left arrow hidden at scroll start',
    railState && !railState.buttons.some((label) => /trái|left/i.test(label)),
    JSON.stringify(railState)
  );
  check(
    'right arrow only when there is more to scroll',
    railState && railState.scrollable === railState.buttons.some((label) => /phải|right/i.test(label)),
    JSON.stringify(railState)
  );

  const nonRailButtons = await desktop.$$eval('[data-section]:not([data-section="featured"]) .rail-scroll', (els) => els.length);
  check('no other section reuses the carousel', nonRailButtons === 0, `${nonRailButtons} rails`);

  // Guides keep covers
  const guideCovers = await desktop.$$eval('[data-section="guides"] img', (els) =>
    els.map((el) => el.getAttribute('src'))
  );
  check('guides all show a cover image', guideCovers.length >= 2, `${guideCovers.length}`);

  // Local + community use real rows
  const localCards = await desktop.$$eval('[data-section="local"] a[href^="/destinations/"]', (els) => els.length);
  check('local mosaic shows real places', localCards >= 5, `${localCards}`);

  // One photo should not carry two blocks: compare the first photo of each
  // homepage block (stay cards count with their hero only).
  const crossSection = await desktop.evaluate(() => {
    const firstOf = (section) => {
      const img = document.querySelector(`[data-section="${section}"] img`);
      return img ? img.getAttribute('src') : null;
    };
    // Cards carry a swipeable gallery, so compare the photo each card *shows*,
    // not every frame hidden inside its strip.
    const heroOf = (section) =>
      [...document.querySelectorAll(`[data-section="${section}"] article`)].map((card) => {
        const img = card.querySelector('img');
        return img ? img.getAttribute('src') : null;
      });
    return {
      featured: heroOf('featured'),
      deals: heroOf('deals'),
      lifestyle: [...document.querySelectorAll('[data-section="lifestyle"] img')].map((i) => i.getAttribute('src')),
      destinations: [...document.querySelectorAll('[data-section="destinations"] img')].map((i) => i.getAttribute('src')),
      local: [...document.querySelectorAll('[data-section="local"] img')].map((i) => i.getAttribute('src')),
      community: [...document.querySelectorAll('[data-section="community"] img')].map((i) => i.getAttribute('src')),
      guides: [...document.querySelectorAll('[data-section="guides"] img')].map((i) => i.getAttribute('src')),
    };
  });
  const seen = new Map();
  const crossDupes = [];
  for (const section of ['featured', 'lifestyle', 'destinations', 'deals', 'local', 'community', 'guides']) {
    for (const src of crossSection[section] ?? []) {
      if (!src) continue;
      if (seen.has(src) && seen.get(src) !== section) crossDupes.push(`${seen.get(src)} ↔ ${section}: ${path.basename(src)}`);
      else seen.set(src, section);
    }
  }
  check(
    'no photo carries two homepage blocks',
    crossDupes.length === 0,
    crossDupes.length ? crossDupes.join(' | ') : 'unique across blocks'
  );
  const communityCards = await desktop.$$eval('[data-section="community"] a[href^="/community/"]', (els) => els.length);
  check('community shows real events', communityCards >= 1, `${communityCards}`);
  check('personal bar hidden for guests', (await desktop.$('[aria-label="Dành cho bạn"]')) === null);

  await shot(desktop, '01-desktop-vi-full.png', { fullPage: true });
  await shot(desktop, '02-desktop-hero.png');
  await shotSection(desktop, '03-lifestyle-tiles.png', '[data-section="lifestyle"]');
  await shotSection(desktop, '04-destinations.png', '[data-section="destinations"]');
  await shotSection(desktop, '05-deals.png', '[data-section="deals"]');
  await shotSection(desktop, '06-local-life.png', '[data-section="local"]');
  await shotSection(desktop, '07-community.png', '[data-section="community"]');
  await shotSection(desktop, '08-guides.png', '[data-section="guides"]');

  // ---------------------------------------------------------- guest, EN
  await setLocale(desktop, 'en');
  await desktop.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await sleep(600);
  await warmImages(desktop);
  await shot(desktop, '09-desktop-en-full.png', { fullPage: true });
  const enHeadings = await desktop.$$eval('[data-section] h2', (els) => els.map((el) => el.textContent.trim()));
  check('EN headings translated', enHeadings.includes('Explore by lifestyle') && enHeadings.includes('Living & working guides'), enHeadings.join(' | '));

  // ------------------------------------------------------------- mobile
  const mobile = await browser.newPage();
  await mobile.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 });
  await setLocale(mobile, 'vi');
  await mobile.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await sleep(700);
  await warmImages(mobile);
  const mobileTiles = await mobile.$$eval('[data-section="lifestyle"] a', (els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      return box.height / box.width;
    })
  );
  check('mobile lifestyle keeps 4:5', mobileTiles.every((r) => Math.abs(r - 1.25) < 0.02));
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('no horizontal page overflow on mobile', overflow <= 1, `${overflow}px`);
  await shot(mobile, '10-mobile-vi-full.png', { fullPage: true });
  await shot(mobile, '11-mobile-hero.png');
  let mobileIndex = 20;
  for (const section of EXPECTED_ORDER) {
    mobileIndex += 1;
    await shotSection(mobile, `${mobileIndex}-mobile-${section}.png`, `[data-section="${section}"]`);
  }

  // --------------------------------------------- signed in with real history
  await desktop.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  const loginStatus = await desktop.evaluate(async (body) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.status;
  }, GUEST);
  check('guest login', loginStatus === 200);

  // Generate genuine history: open three stays (view events) and save one.
  const staysToOpen = ['my-khe-coastal-atelier-da-nang', 'tay-ho-jade-residence-hanoi', 'da-lat-misty-pine-sanctuary'];
  for (const slug of staysToOpen) {
    await desktop.goto(`${BASE}/stays/${slug}`, { waitUntil: 'networkidle0' });
    await sleep(400);
  }
  await desktop.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await sleep(600);
  const heartBefore = await desktop.evaluate(() => {
    const button = document.querySelector('[data-section="featured"] button[aria-label*="Lưu"]');
    return button ? button.className.includes('C25E28') : null;
  });
  const saveClicked = await desktop.evaluate(() => {
    const button = document.querySelector('[data-section="featured"] button[aria-label*="Lưu"]');
    if (!button) return false;
    button.click();
    return true;
  });
  await sleep(1400);
  const savedHearts = await desktop.$$eval('[data-section="featured"] button[aria-label*="Lưu"]', (els) =>
    els.map((el) => el.className)
  );
  const heartAfter = savedHearts.length > 0 ? savedHearts[0].includes('C25E28') : null;
  check(
    'save control toggles real state through the UI',
    saveClicked && heartBefore !== null && heartAfter !== heartBefore,
    `before=${heartBefore} after=${heartAfter}`
  );

  await desktop.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await sleep(800);
  await warmImages(desktop);
  const personal = await desktop.evaluate(() => {
    const bar = document.querySelector('[aria-label="Dành cho bạn"]');
    if (!bar) return null;
    return {
      text: bar.innerText,
      thumbs: [...bar.querySelectorAll('a img')].map((img) => img.getAttribute('src')),
    };
  });
  check('personal bar appears for returning guest', Boolean(personal), personal ? personal.text.replace(/\n/g, ' / ') : 'missing');
  check(
    'personal bar uses real history',
    Boolean(personal)
      ? /Kỳ lưu trú tiếp theo/.test(personal.text) &&
        /Đã xem gần đây/.test(personal.text) &&
        personal.thumbs.length >= 1
      : false,
    personal ? `${personal.thumbs.length} thumbs` : ''
  );
  await shot(desktop, '12-desktop-signed-in.png');
  await shotSection(desktop, '13-personal-bar.png', '[aria-label="Dành cho bạn"]');

  await browser.close();

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(ART, 'results.json'), JSON.stringify({ results }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
})();
