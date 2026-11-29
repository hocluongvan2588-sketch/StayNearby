/**
 * P4 screenshot pass: Host Operations dashboard on desktop and mobile.
 * Writes artifacts/p4-*.png and prints PASS/FAIL per check.
 *
 *   PREVIEW_BASE=http://localhost:3000 node scripts/screenshot-p4-host-ops.cjs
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
    const loginRes = await login(page, 'host@vietnomad.demo', 'HostFlow!2026');
    check('host login', loginRes.status === 200, String(loginRes.status));

    await page.goto(`${BASE}/host`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-host-ops]', { timeout: 30000 });

    const text = await page.evaluate(() => document.body.innerText);
    check('headline', /What needs you today|Hôm nay bạn cần làm gì/.test(text));
    check('arrivals section', /Arriving soon|Khách sắp đến/.test(text));
    check('in-stay section', /In stay|Đang lưu trú/.test(text));
    check('departing section', /Departing soon|Sắp trả phòng/.test(text));
    check('no fake extension action', !/Approve extension|Duyệt gia hạn/.test(text));

    const tasks = await page.$$eval('[data-host-task]', (els) => els.length);
    check('task queue rendered', tasks > 0, `${tasks} tasks`);

    const cards = await page.$$eval('[data-booking-card]', (els) => els.length);
    check('booking cards rendered', cards > 0, `${cards} cards`);

    await shot(page, 'p4-host-ops-desktop.png');

    // Expanded queue (everything the host owes today).
    const expand = await page.$('[data-host-tasks-expand]');
    if (expand) {
      await expand.click();
      await new Promise((r) => setTimeout(r, 400));
      await hideDevOverlay(page);
      await shot(page, 'p4-host-ops-tasks-expanded-desktop.png');
      const expanded = await page.$$eval('[data-host-task]', (els) => els.length);
      check('task list expands', expanded > tasks, `${tasks} → ${expanded}`);
    } else {
      check('task list expands', false, 'expand control missing');
    }

    // English locale section headings.
    await page.goto(`${BASE}/host?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-host-ops]', { timeout: 30000 });

    // Mobile viewport.
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.reload({ waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-host-ops]', { timeout: 30000 });
    await shot(page, 'p4-host-ops-mobile.png');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check('mobile has no horizontal overflow', overflow <= 1, `${overflow}px`);

    // Mobile navigation reaches the dashboard.
    await page.goto(`${BASE}/host/reservations?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await shot(page, 'p4-host-nav-mobile.png');

    // Real actions, not mock buttons: mark a room ready and close a stay.
    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(`${BASE}/host?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    const readyButton = await page.$$eval('button', (els) =>
      els.findIndex((el) => /Mark room ready/i.test(el.textContent || '')),
    );
    if (readyButton >= 0) {
      const buttons = await page.$$('button');
      await buttons[readyButton].click();
      await page.waitForFunction(
        () => /Room ready/i.test(document.body.innerText),
        { timeout: 15000 },
      );
      check('room ready action persists', true);
    } else {
      check('room ready action persists', false, 'button missing');
    }

    const departingCards = await page.$$eval('[data-variant="departing"]', (els) => els.length);
    const checkoutButtons = await page.$$('[data-booking-card] button');
    const checkoutIndex = await page.$$eval('[data-booking-card] button', (els) =>
      els.findIndex((el) => /Confirm check-out/i.test(el.textContent || '')),
    );
    if (checkoutIndex >= 0 && departingCards > 0) {
      await checkoutButtons[checkoutIndex].click();
      await page.waitForFunction(
        () => /Check-out confirmed|Đã xác nhận trả phòng/.test(document.body.innerText),
        { timeout: 15000 },
      );
      await page.waitForFunction(
        (expected) => document.querySelectorAll('[data-variant="departing"]').length === expected,
        { timeout: 15000 },
        departingCards - 1,
      );
      const after = await page.$$eval('[data-variant="departing"]', (els) => els.length);
      check('check-out action persists', after === departingCards - 1, `${departingCards} → ${after} departing`);
    } else {
      check('check-out action persists', false, 'button missing');
    }
    await hideDevOverlay(page);
    await shot(page, 'p4-host-ops-after-actions.png');
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) process.exitCode = 1;
})();
