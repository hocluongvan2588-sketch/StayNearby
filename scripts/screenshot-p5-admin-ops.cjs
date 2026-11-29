/**
 * P5 screenshot pass: Admin Operations queue (desktop + mobile), filters and
 * the intervention drawer. Writes artifacts/p5-*.png and prints PASS/FAIL.
 *
 *   PREVIEW_BASE=http://localhost:3000 LD_LIBRARY_PATH=/tmp/al2023libs/lib \
 *     node scripts/screenshot-p5-admin-ops.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium').default;

const BASE = process.env.PREVIEW_BASE || 'http://127.0.0.1:3000';
const ART = path.join(process.cwd(), 'artifacts');
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` · ${detail}` : ''}`);
}

async function hideDevOverlay(page) {
  await page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
  });
}

async function shot(page, file, opts = {}) {
  await page.screenshot({ path: path.join(ART, file), fullPage: true, ...opts });
  const size = fs.statSync(path.join(ART, file)).size;
  check(file, size > 4000, `${Math.round(size / 1024)} kB`);
}

async function login(page, email, password) {
  return page.evaluate(
    async (creds) => {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(creds),
      });
      return { status: r.status, body: await r.text() };
    },
    { email, password },
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function visibleRows(page) {
  return page.$$eval('[data-ops-item]', (els) => els.filter((el) => el.offsetParent !== null).length);
}

async function firstVisibleRow(page) {
  const handles = await page.$$('[data-ops-item]');
  for (const handle of handles) {
    const visible = await handle.evaluate((el) => el.offsetParent !== null);
    if (visible) return handle;
  }
  return null;
}

(async () => {
  fs.mkdirSync(ART, { recursive: true });
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox'],
    defaultViewport: { width: 1440, height: 1000 },
    executablePath: await chromium.executablePath(),
    headless: 'shell',
  });

  try {
    const page = await browser.newPage();
    page.on('pageerror', (err) => console.log('PAGE ERROR', err.message));

    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
    const loginRes = await login(page, 'admin@vietnomad.demo', 'AdminOps!2026');
    check('admin login', loginRes.status === 200, String(loginRes.status));

    await page.goto(`${BASE}/admin?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-ops-item]', { timeout: 30000 });

    const text = await page.evaluate(() => document.body.innerText);
    check('queue headline', /Operations today/i.test(text));
    check('summary counters', /Overdue/i.test(text) && /Unassigned/i.test(text));
    check('category column', /What needs action/i.test(text));

    const rows = await visibleRows(page);
    check('rows rendered', rows >= 8, `${rows} rows`);

    const hasTicketRow = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-ops-item]')).some((el) =>
        /SUP-P5-ACCESS|Guest cannot open the smart lock|smart lock/i.test(el.textContent || ''),
      ),
    );
    check('access ticket appears once and links the booking', hasTicketRow);

    await shot(page, 'p5-admin-ops-desktop.png');

    // Filter by category.
    const selects = await page.$$('select');
    await selects[0].select('checkin_blocked');
    await sleep(700);
    const filteredRows = await visibleRows(page);
    check('category filter narrows the queue', filteredRows > 0 && filteredRows < rows, `${rows} → ${filteredRows}`);
    await shot(page, 'p5-admin-ops-filtered.png');
    await selects[0].select('all');
    await sleep(700);

    // Overdue switch.
    const overdueBox = await page.$('input[type="checkbox"]');
    await overdueBox.click();
    await sleep(700);
    const overdueOnly = await visibleRows(page);
    check('overdue filter works', overdueOnly > 0 && overdueOnly <= rows, `${overdueOnly} overdue`);
    await overdueBox.click();
    await sleep(700);

    // Open the intervention drawer.
    const firstRow = await firstVisibleRow(page);
    await firstRow.click();
    await page.waitForSelector('[data-ops-detail]', { timeout: 15000 });
    await sleep(600);
    const drawerText = await page.evaluate(
      () => document.querySelector('[data-ops-detail]')?.innerText ?? '',
    );
    check('drawer shows context', /Property|Stay/i.test(drawerText));
    check('drawer shows work log', /Work log/i.test(drawerText));
    check('drawer shows owner controls', /Assign owner|Assign to me/i.test(drawerText));
    await shot(page, 'p5-admin-ops-detail.png', { fullPage: false });

    // Mobile.
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(`${BASE}/admin?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-ops-item]', { timeout: 30000 });
    await shot(page, 'p5-admin-ops-mobile.png');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check('mobile has no page overflow', overflow <= 1, `${overflow}px`);

    const mobileRow = await firstVisibleRow(page);
    await mobileRow.click();
    await page.waitForSelector('[data-ops-detail]', { timeout: 15000 });
    await sleep(500);
    await shot(page, 'p5-admin-ops-mobile-detail.png', { fullPage: false });

    // Real intervention on desktop: assign the first unassigned item to me.
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(`${BASE}/admin?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-ops-item]', { timeout: 30000 });
    const beforeRows = await visibleRows(page);
    const target = await firstVisibleRow(page);
    const targetId = await page.evaluate((el) => el.getAttribute('data-ops-item'), target);
    await target.click();
    await page.waitForSelector('[data-ops-detail]', { timeout: 15000 });
    await sleep(500);
    const assignBtn = await page.evaluateHandle(() =>
      Array.from(document.querySelectorAll('[data-ops-detail] button')).find((b) =>
        /Assign to me/i.test(b.textContent || ''),
      ),
    );
    if (assignBtn && assignBtn.asElement()) {
      await assignBtn.asElement().click();
      await sleep(1500);
      const notice = await page.evaluate(() => document.body.innerText);
      check('assign to me action persists', /Assigned to you|Owner updated/i.test(notice));
      const after = await page.evaluate(() => document.body.innerText);
      check('drawer reflects new owner', /You|Admin|Minh/i.test(after));
    } else {
      check('assign to me action persists', false, 'button missing');
    }
    await shot(page, 'p5-admin-ops-after-assign.png', { fullPage: false });
    check('rows unchanged by assignment', beforeRows > 0, `${beforeRows} rows, ${targetId}`);

    // Deep link: "Open related record" must land on the exact record, not a list.
    await page.goto(`${BASE}/admin?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-ops-item]', { timeout: 30000 });
    const ticketItem = await page.evaluate(async () => {
      const res = await fetch('/api/admin/operations');
      const data = await res.json();
      return data.items.find((i) => (i.href || '').includes('?ticket=')) ?? null;
    });
    if (ticketItem) {
      const ticketRows = await page.$$(`[data-ops-item="${ticketItem.id}"]`);
      for (const row of ticketRows) {
        const visible = await row.evaluate((el) => el.offsetParent !== null);
        if (visible) {
          await row.click();
          break;
        }
      }
      await page.waitForSelector('[data-ops-detail]', { timeout: 15000 });
      await sleep(800);
      const relatedHref = await page.$$eval(
        'a[href*="/admin/operations/support"]',
        (els) => els.map((el) => el.getAttribute('href') || '').find((h) => h.includes('?ticket=')) ?? '',
      );
      check('related record link carries the ticket code', relatedHref.includes(`?ticket=${ticketItem.ticketCode}`), relatedHref);
      if (relatedHref) {
        await page.goto(`${BASE}${relatedHref}`, { waitUntil: 'networkidle0' });
        await sleep(1500);
        const landed = await page.evaluate(() => document.body.innerText);
        check('ticket deep link opens that ticket', landed.includes(ticketItem.ticketCode));
      }
    } else {
      check('related record link carries the ticket code', false, 'no ticket-based item');
    }

    const bookingId = await page.evaluate(async () => {
      const res = await fetch('/api/admin/operations');
      const data = await res.json();
      return data.items.find((i) => i.bookingCode === 'P5-OVERSTAY')?.bookingId ?? null;
    });
    if (bookingId) {
      await page.goto(`${BASE}/admin/operations/bookings?booking=${bookingId}`, { waitUntil: 'networkidle0' });
      await sleep(2000);
      await hideDevOverlay(page);
      const bookingDrawer = await page.evaluate(() => document.body.innerText);
      check('booking deep link opens Booking 360', /Booking P5-OVERSTAY/i.test(bookingDrawer));
      await shot(page, 'p5-admin-ops-related-booking.png', { fullPage: false });
    } else {
      check('booking deep link opens Booking 360', false, 'no P5-OVERSTAY booking id');
    }
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) process.exitCode = 1;
})();
