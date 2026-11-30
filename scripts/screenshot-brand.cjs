/**
 * Brand evidence — Stayora rename across guest, host and admin surfaces.
 *
 *   npm run dev
 *   LD_LIBRARY_PATH=/tmp/al2023libs/lib node scripts/screenshot-brand.cjs
 *
 * Screens land in artifacts/brand-stayora/. Uses the same puppeteer-core +
 * @sparticuz/chromium setup as scripts/screenshot-checkout.cjs.
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = process.env.PREVIEW_BASE || 'http://localhost:3000';
const ART = path.join(process.cwd(), 'artifacts', 'brand-stayora');
const HOST = { email: 'host@vietnomad.demo', password: 'HostFlow!2026' };
const ADMIN = { email: 'admin@vietnomad.demo', password: 'AdminOps!2026' };

const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` · ${extra}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const hideDevOverlay = (page) =>
  page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
  });

async function login(page, creds) {
  return page.evaluate(async (body) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.status;
  }, creds);
}

async function shot(page, name) {
  await hideDevOverlay(page);
  await page.screenshot({ path: path.join(ART, name) });
  console.log('  · shot', name);
}

(async () => {
  fs.mkdirSync(ART, { recursive: true });
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox', '--lang=vi-VN'],
    executablePath: await chromium.executablePath(),
    headless: 'shell',
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.setCookie(
    { name: 'vn_locale', value: 'vi', domain: 'localhost', path: '/' },
    { name: 'vn_currency', value: 'VND', domain: 'localhost', path: '/' },
  );

  // ---------------------------------------------------------------- guest
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await sleep(800);
  await shot(page, '01-home-header.png');

  const headerText = await page.evaluate(() => document.querySelector('header')?.innerText ?? '');
  check('header carries the new wordmark', /Stayora/.test(headerText), headerText.split('\n')[0]);
  check('header tagline lockup', /Stay\s*·\s*Work\s*·\s*Live/i.test(headerText));
  check('no old brand in the header', !/VietNomad/i.test(headerText));

  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight }));
  await sleep(700);
  await shot(page, '02-home-footer.png');
  const footerText = await page.evaluate(() => document.querySelector('footer')?.innerText ?? '');
  check(
    'footer wordmark + tagline',
    /Stayora/.test(footerText) && /stay\.\s*work\.\s*live\.\s*explore\./i.test(footerText),
  );
  check('footer no longer limits the brand to Vietnam', !/Sống như người bản địa tại Việt Nam/.test(footerText));

  const meta = await page.evaluate(() => ({
    title: document.title,
    og: document.querySelector('meta[property="og:site_name"]')?.getAttribute('content') ?? '',
    ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? '',
    twitter: document.querySelector('meta[name="twitter:card"]')?.getAttribute('content') ?? '',
  }));
  check('document title', /Stayora/.test(meta.title), meta.title);
  check('open graph site name', meta.og === 'Stayora', meta.og);
  check('open graph title', /Stay\. Work\. Live\. Explore\./.test(meta.ogTitle), meta.ogTitle);
  check('twitter card', meta.twitter === 'summary_large_image', meta.twitter);

  // mobile header
  const mobile = await browser.newPage();
  await mobile.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 });
  await mobile.setCookie(
    { name: 'vn_locale', value: 'vi', domain: 'localhost', path: '/' },
    { name: 'vn_currency', value: 'VND', domain: 'localhost', path: '/' },
  );
  await mobile.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await sleep(600);
  await shot(mobile, '03-home-mobile.png');
  check(
    'mobile header',
    /Stayora/.test(await mobile.evaluate(() => document.querySelector('header')?.innerText ?? '')),
  );

  // social card + icon bytes straight from the routes
  const ogRes = await page.goto(`${BASE}/opengraph-image`, { waitUntil: 'networkidle0' });
  const ogType = ogRes.headers()['content-type'] ?? '';
  const ogBytes = await ogRes.buffer();
  fs.writeFileSync(path.join(ART, '04-social-card.png'), ogBytes);
  check('social card renders as PNG', ogType.includes('image/png') && ogBytes.length > 10_000, `${ogBytes.length} bytes`);

  const iconRes = await page.goto(`${BASE}/icon.svg`);
  const iconType = iconRes.headers()['content-type'] ?? '';
  fs.writeFileSync(path.join(ART, '05-favicon.svg'), await iconRes.buffer());
  check('favicon served', iconType.includes('svg'));

  const manifest = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
  fs.writeFileSync(path.join(ART, '06-manifest.json'), JSON.stringify(manifest, null, 2));
  check('manifest name + short_name', manifest.name.startsWith('Stayora') && manifest.short_name === 'Stayora');
  check('manifest theme colour unchanged', manifest.theme_color === '#164E3F', manifest.theme_color);

  // ----------------------------------------------------------------- host
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  check('host login', (await login(page, HOST)) === 200);
  await page.goto(`${BASE}/host/help`, { waitUntil: 'networkidle0' });
  await sleep(700);
  await shot(page, '07-host-help.png');
  const hostText = await page.evaluate(() => document.body.innerText);
  check('host help uses Stayora', /Stayora/.test(hostText) && !/VietNomad/.test(hostText));
  check('host support address', /hosts@stayora\.app/.test(hostText));

  // ---------------------------------------------------------------- admin
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  check('admin login', (await login(page, ADMIN)) === 200);
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle0' });
  await sleep(900);
  await shot(page, '08-admin-bos.png');
  const adminText = await page.evaluate(() => document.body.innerText);
  check('admin shell uses Stayora', /Stayora/.test(adminText));
  check('no old brand in admin', !/VietNomad/.test(adminText));

  // guides (CMS content path) — DB content goes through the rebrand script
  await page.goto(`${BASE}/guides`, { waitUntil: 'networkidle0' });
  await sleep(600);
  await shot(page, '09-guides.png');
  const guidesText = await page.evaluate(() => document.body.innerText);
  check('CMS guide titles use Stayora', !/VietNomad/.test(guidesText));

  await browser.close();

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(ART, 'results.json'), JSON.stringify({ results }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
})();
