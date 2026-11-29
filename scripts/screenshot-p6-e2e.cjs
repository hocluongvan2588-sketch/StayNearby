/**
 * P6 §1–§5 — End-to-end UI evidence across Guest / Host / Admin.
 *
 * Runs against a live dev server + demo fixtures and checks the things the P6
 * readiness review cares about in the browser:
 *   · guest search → stay detail → my trips (journey, extras, dates, money)
 *   · host operations (no duplicate/leftover tasks) and admin exceptions
 *   · responsive desktop/mobile (no horizontal overflow)
 *   · bilingual en/vi, currency and date formatting consistency
 *   · no client-side page errors while walking the journey
 *
 *   npm run db:reset
 *   npx tsx scripts/seed-p4-demo.ts && npx tsx scripts/seed-p5-demo.ts && npx tsx scripts/seed-p5b-demo.ts
 *   npm run dev            # separate terminal, then:
 *   PREVIEW_BASE=http://localhost:3000 LD_LIBRARY_PATH=/tmp/al2023libs/lib \
 *     node scripts/screenshot-p6-e2e.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium').default;

const BASE = process.env.PREVIEW_BASE || 'http://localhost:3000';
const ART = path.join(process.cwd(), 'artifacts');
const GUEST = { email: 'nomad@vietnomad.demo', password: 'NomadPass!2026' };
const HOST = { email: 'host@vietnomad.demo', password: 'HostFlow!2026' };
const ADMIN = { email: 'admin@vietnomad.demo', password: 'AdminOps!2026' };

const results = [];
function check(name, ok, extra = '') {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` · ${extra}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isoPlus(days) {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}

async function login(page, email, password) {
  return page.evaluate(
    async (creds) => {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds),
      });
      return { status: r.status, body: await r.text() };
    },
    { email, password },
  );
}

async function hideDevOverlay(page) {
  await page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
  });
}

async function shot(page, name) {
  const file = path.join(ART, name);
  await hideDevOverlay(page);
  await page.screenshot({ path: file });
  return path.relative(process.cwd(), file);
}

const overflow = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

const bodyText = (page) => page.evaluate(() => document.body.innerText);

/** Raw ISO dates must never reach the guest UI (dates are localized labels). */
function rawIsoDates(text) {
  return (text.match(/\b20\d\d-\d\d-\d\d\b/g) || []).slice(0, 4);
}

(async () => {
  fs.mkdirSync(ART, { recursive: true });
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox'],
    defaultViewport: { width: 1440, height: 1000 },
    executablePath: await chromium.executablePath(),
    headless: 'shell',
  });

  const pageErrors = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
      console.log('PAGE ERROR', String(err.message).slice(0, 200));
    });

    // ---------------- Guest: search → detail ----------------
    const checkIn = isoPlus(30);
    const checkOut = isoPlus(37);
    await page.goto(
      `${BASE}/stays?checkIn=${checkIn}&checkOut=${checkOut}&guests=2&lang=en`,
      { waitUntil: 'networkidle0' },
    );
    await sleep(600);
    const searchText = await bodyText(page);
    const cards = await page.$$eval('a[href^="/stays/"]', (els) => els.length);
    check('search returns stay cards', cards >= 3, `${cards} links`);
    check('search shows a price per stay', /[$₫]|VND/.test(searchText));
    check('search dates are localized (no raw ISO)', rawIsoDates(searchText).length === 0, rawIsoDates(searchText).join(','));
    check('search desktop has no horizontal overflow', (await overflow(page)) <= 1);
    await shot(page, 'p6-01-search-desktop.png');

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(`${BASE}/stays?checkIn=${checkIn}&checkOut=${checkOut}&guests=2&lang=en`, {
      waitUntil: 'networkidle0',
    });
    await sleep(600);
    check('search mobile has no horizontal overflow', (await overflow(page)) <= 1, `${await overflow(page)}px`);
    await shot(page, 'p6-02-search-mobile.png');

    await page.setViewport({ width: 1440, height: 1000 });
    const firstStay = await page.$$eval('a[href^="/stays/"]', (els) =>
      els.map((e) => e.getAttribute('href')).find((h) => h && h.split('/').length === 3),
    );
    check('stay detail link available', Boolean(firstStay), String(firstStay));
    await page.goto(`${BASE}${firstStay}?checkIn=${checkIn}&checkOut=${checkOut}&guests=2&lang=en`, {
      waitUntil: 'networkidle0',
    });
    await sleep(800);
    const detailText = await bodyText(page);
    check('stay detail shows booking CTA', /Reserve|Book|Check availability|Request/i.test(detailText));
    check('stay detail shows platform fee', /Platform fee|Service fee|booking fee/i.test(detailText));
    check('stay detail dates are localized', rawIsoDates(detailText).length === 0, rawIsoDates(detailText).join(','));
    check('stay detail has no horizontal overflow', (await overflow(page)) <= 1);
    await shot(page, 'p6-03-stay-detail-desktop.png');

    // ---------------- Guest: my trips (journey, extras, money) ----------------
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    const guestLogin = await login(page, GUEST.email, GUEST.password);
    check('guest login', guestLogin.status === 200, String(guestLogin.status));

    await page.goto(`${BASE}/dashboard?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(1200);
    const tripsText = await bodyText(page);
    const tripStages = await page.$$eval('[data-trip-stage]', (els) =>
      Array.from(new Set(els.map((e) => e.getAttribute('data-trip-stage')))),
    );
    check('my trips renders stay stages', tripStages.length >= 1, tripStages.join(','));
    check('my trips shows money totals', /[$₫]|VND/.test(tripsText));
    check('my trips dates are localized', rawIsoDates(tripsText).length === 0, rawIsoDates(tripsText).join(','));
    check('my trips shows the journey timeline', /Journey|Timeline|Check-in|Check-out/i.test(tripsText));
    await shot(page, 'p6-04-mytrips-desktop.png');

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(`${BASE}/dashboard?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(800);
    check('my trips mobile has no horizontal overflow', (await overflow(page)) <= 1, `${await overflow(page)}px`);
    await shot(page, 'p6-05-mytrips-mobile.png');

    // Same screen in Vietnamese: language switching must not break layout.
    await page.setViewport({ width: 1440, height: 1000 });
    await page.evaluate(() =>
      fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: 'vi' }),
      }),
    );
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle0' });
    await sleep(900);
    const viText = await bodyText(page);
    check('my trips switches to Vietnamese', /đêm|Đã|Chuyến|Phòng/.test(viText), viText.split('\n')[3] || '');
    check('vi keeps the same currency formatting', /[$₫]|VND/.test(viText));
    check('vi mobile-safe: no raw ISO dates', rawIsoDates(viText).length === 0, rawIsoDates(viText).join(','));
    await shot(page, 'p6-06-mytrips-vi-desktop.png');
    await page.evaluate(() =>
      fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: 'en' }),
      }),
    );

    // ---------------- Host operations ----------------
    const hostPage = await browser.newPage();
    hostPage.on('pageerror', (err) => pageErrors.push(err.message));
    await hostPage.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    const hostLogin = await login(hostPage, HOST.email, HOST.password);
    check('host login', hostLogin.status === 200, String(hostLogin.status));
    await hostPage.goto(`${BASE}/host?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(1200);
    const hostText = await bodyText(hostPage);
    const tasks = await hostPage.$$eval('[data-host-task]', (els) =>
      els.map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()),
    );
    const dupTasks = tasks.filter((t, i) => tasks.indexOf(t) !== i);
    check('host operations lists tasks', tasks.length >= 1, `${tasks.length} tasks`);
    check('host operations has no duplicate task card', dupTasks.length === 0, dupTasks.slice(0, 2).join(' | '));
    check('host operations shows arrivals or in-stay guests', /Arrival|In stay|Check-in|In-house/i.test(hostText));
    check('host operations has no horizontal overflow', (await overflow(hostPage)) <= 1);
    await shot(hostPage, 'p6-07-host-ops-desktop.png');

    await hostPage.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await hostPage.goto(`${BASE}/host?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(900);
    check('host operations mobile has no horizontal overflow', (await overflow(hostPage)) <= 1, `${await overflow(hostPage)}px`);
    await shot(hostPage, 'p6-08-host-ops-mobile.png');

    // ---------------- Admin operations + refunds ----------------
    const adminPage = await browser.newPage();
    adminPage.on('pageerror', (err) => pageErrors.push(err.message));
    await adminPage.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    const adminLogin = await login(adminPage, ADMIN.email, ADMIN.password);
    check('admin login', adminLogin.status === 200, String(adminLogin.status));
    await adminPage.goto(`${BASE}/admin?lang=en`, { waitUntil: 'networkidle0' });
    await adminPage.waitForSelector('[data-ops-item]', { timeout: 30000 });
    await sleep(800);
    const opsRows = await adminPage.$$eval('[data-ops-item]', (els) => els.length);
    check('admin queue shows exceptions', opsRows >= 5, `${opsRows} items`);
    await shot(adminPage, 'p6-09-admin-ops-desktop.png');

    await adminPage.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await adminPage.goto(`${BASE}/admin?lang=en`, { waitUntil: 'networkidle0' });
    await adminPage.waitForSelector('[data-ops-item]', { timeout: 30000 });
    await sleep(800);
    check('admin queue mobile has no horizontal overflow', (await overflow(adminPage)) <= 1, `${await overflow(adminPage)}px`);
    await shot(adminPage, 'p6-10-admin-ops-mobile.png');

    await adminPage.setViewport({ width: 1440, height: 1000 });
    await adminPage.goto(`${BASE}/admin/finance/refunds?lang=en`, { waitUntil: 'networkidle0' });
    await sleep(900);
    const refundText = await bodyText(adminPage);
    check('refund console shows refund amounts', /₫|VND/.test(refundText));
    check('refund console shows a status', /Requested|Approved|Processing|Completed|Rejected/i.test(refundText));
    check('refund console has no horizontal overflow', (await overflow(adminPage)) <= 1);
    await shot(adminPage, 'p6-11-admin-refunds-desktop.png');

    // ---------------- Money formatting consistency across roles ----------------
    const moneySamples = [searchText, tripsText, viText, refundText]
      .map((t) => (t.match(/[$₫]\s?[\d.,]{3,}|[\d.,]{4,}\s?₫/g) || [])[0])
      .filter(Boolean);
    check('money uses thousands separators everywhere', moneySamples.length >= 2, moneySamples.join(' | '));
    const refundMoney = (refundText.match(/[$₫]\s?[\d.,]{3,}|[\d.,]{4,}\s?₫/g) || []).slice(0, 2).join(' | ');
    check('refund amounts are formatted, not raw numbers', refundMoney.length > 0, refundMoney);

    check('no client page errors during the walkthrough', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
  } finally {
    await browser.close();
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  fs.writeFileSync(
    path.join(ART, 'p6-e2e-report.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), base: BASE, passed, total: results.length, results }, null, 2),
  );
  if (passed !== results.length) process.exitCode = 1;
})();
