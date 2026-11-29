/**
 * P3 screenshot pass: journey emails (desktop + mobile) and the new guest/admin
 * surfaces. Writes artifacts/p3-*.png and prints PASS/FAIL per check.
 *
 *   node scripts/screenshot-p3-journey.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium').default;

const BASE = process.env.PREVIEW_BASE || 'http://127.0.0.1:3000';
const ROOT = process.cwd();
const ART = path.join(ROOT, 'artifacts');
const EMAILS = path.join(ART, 'emails');
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` · ${detail}` : ''}`);
}

async function hideDevOverlay(page) {
  // Next dev injects a build/issue widget (nextjs-portal); it is never part of
  // the product UI, so screenshots strip it.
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
  const res = await page.evaluate(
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
  return res;
}

(async () => {
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox'],
    defaultViewport: { width: 1440, height: 1000 },
    executablePath: await chromium.executablePath(),
    headless: 'shell',
  });

  try {
    const page = await browser.newPage();
    page.on('pageerror', (err) => console.log('PAGEERROR', err.message));

    // 1. Emails, desktop width and mobile width.
    const emailKinds = [
      'booking_confirmed',
      'prepare_7d',
      'reminder_24h',
      'checkin_day',
      'care_24h',
      'discovery_in_stay',
      'extension_reminder',
      'checkout_24h',
      'review_invite',
    ];
    await page.setViewport({ width: 760, height: 1100, deviceScaleFactor: 1 });
    for (const kind of emailKinds) {
      const file = path.join(EMAILS, `${kind}-vi.html`);
      if (!fs.existsSync(file)) {
        check(`email html ${kind}`, false, 'missing');
        continue;
      }
      await page.goto(`file://${file}`, { waitUntil: 'load' });
      await shot(page, `p3-email-${kind}-desktop.png`);
    }

    await page.setViewport({ width: 390, height: 900, deviceScaleFactor: 2 });
    for (const kind of ['prepare_7d', 'care_24h', 'checkin_day']) {
      await page.goto(`file://${path.join(EMAILS, `${kind}-vi.html`)}`, { waitUntil: 'load' });
      await shot(page, `p3-email-${kind}-mobile.png`);
    }
    // English variant of the same care email, to show locale switching.
    await page.goto(`file://${path.join(EMAILS, 'care_24h-en.html')}`, { waitUntil: 'load' });
    await shot(page, 'p3-email-care_24h-en-mobile.png');

    // 2. Guest surfaces.
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
    const guestLogin = await login(page, 'nomad@vietnomad.demo', 'NomadPass!2026');
    check('guest login', guestLogin.status === 200, `status ${guestLogin.status}`);

    await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('#notification-preferences button');
    const prefsClosed = await page.evaluate(() => {
      const btn = document.querySelector('#notification-preferences button');
      return btn?.getAttribute('aria-expanded') === 'false';
    });
    check('notification preferences block starts collapsed', prefsClosed);
    await page.click('#notification-preferences button');
    await page.waitForFunction(
      () =>
        /Post check-in check|Hỏi thăm/i.test(
          document.querySelector('#notification-preferences')?.innerText || '',
        ),
      { timeout: 8000 },
    );
    const prefLabels = await page.evaluate(
      () => document.querySelector('#notification-preferences')?.innerText || '',
    );
    check(
      'preferences list care + discovery',
      /Hỏi thăm|Post check-in/i.test(prefLabels) && /Gợi ý|Local places/i.test(prefLabels),
    );
    check(
      'business messages are described as non-optional',
      /cannot be turned off|không thể tắt/i.test(prefLabels),
    );
    await page.evaluate(() => {
      const el = document.querySelector('#notification-preferences');
      el?.scrollIntoView({ block: 'center' });
    });
    await new Promise((r) => setTimeout(r, 400));
    await hideDevOverlay(page);
    await page.screenshot({
      path: path.join(ART, 'p3-preferences-desktop.png'),
      fullPage: false,
    });
    check('p3-preferences-desktop.png', fs.statSync(path.join(ART, 'p3-preferences-desktop.png')).size > 4000);

    await page.setViewport({ width: 390, height: 900, deviceScaleFactor: 2 });
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('[data-trip-tab="in_stay"]');
    await page.click('[data-trip-tab="in_stay"]');
    await page.waitForSelector('#notification-preferences button');
    await page.click('#notification-preferences button');
    await page.waitForFunction(
      () =>
        /Post check-in check|Hỏi thăm/i.test(
          document.querySelector('#notification-preferences')?.innerText || '',
        ),
      { timeout: 8000 },
    );
    await page.evaluate(() => {
      document.querySelector('#notification-preferences')?.scrollIntoView({ block: 'center' });
    });
    await new Promise((r) => setTimeout(r, 400));
    await hideDevOverlay(page);
    await page.screenshot({ path: path.join(ART, 'p3-preferences-mobile.png'), fullPage: false });
    check('p3-preferences-mobile.png', fs.statSync(path.join(ART, 'p3-preferences-mobile.png')).size > 4000);

    const prefsApi = await page.evaluate(async () => {
      const res = await fetch('/api/preferences/notifications');
      return res.status;
    });
    check('preferences api reachable', prefsApi === 200, `status ${prefsApi}`);

    const bookingRes = await page.evaluate(async () => {
      const res = await fetch('/api/bookings/VN-940218/care');
      return res.status;
    });
    check('care endpoint rejects invalid booking ids', bookingRes === 404 || bookingRes === 400);

    // Care page: the demo booking is checked in (scripts/seed-p3-demo.ts).
    const DEMO_BOOKING = '70000000-0000-4000-8000-000000000001';
    await page.setViewport({ width: 1440, height: 1050, deviceScaleFactor: 1 });
    await page.goto(`${BASE}/care/${DEMO_BOOKING}`, { waitUntil: 'networkidle2' });
    const careHasChoices = await page.evaluate(
      () =>
        /Mọi thứ đều ổn|Everything is fine/.test(document.body.innerText) &&
        /Tôi cần hỗ trợ|I need help/.test(document.body.innerText),
    );
    check('care page offers the two answers', careHasChoices);
    await hideDevOverlay(page);
    await page.screenshot({ path: path.join(ART, 'p3-care-desktop.png'), fullPage: false });
    check('p3-care-desktop.png', fs.statSync(path.join(ART, 'p3-care-desktop.png')).size > 4000);

    await page.setViewport({ width: 390, height: 900, deviceScaleFactor: 2 });
    await page.goto(`${BASE}/care/${DEMO_BOOKING}`, { waitUntil: 'networkidle2' });
    await hideDevOverlay(page);
    await page.screenshot({ path: path.join(ART, 'p3-care-mobile.png'), fullPage: true });
    check('p3-care-mobile.png', fs.statSync(path.join(ART, 'p3-care-mobile.png')).size > 4000);

    // Answer with "I need help": one support ticket, linked to the booking.
    const careResult = await page.evaluate(async (bookingId) => {
      const current = await fetch(`/api/bookings/${bookingId}/care`).then((r) => r.json());
      if (current?.care?.response) return { already: true, response: current.care.response };
      const res = await fetch(`/api/bookings/${bookingId}/care`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ response: 'need_help', note: 'Wifi drops on video calls' }),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    }, DEMO_BOOKING);
    const ticketOk =
      careResult.already === true || (careResult.status === 200 && Boolean(careResult.body?.care?.ticketId));
    check('care need_help opens a linked ticket', Boolean(ticketOk), JSON.stringify(careResult).slice(0, 120));

    await page.goto(`${BASE}/care/${DEMO_BOOKING}`, { waitUntil: 'networkidle2' });
    await hideDevOverlay(page);
    await page.screenshot({ path: path.join(ART, 'p3-care-answered-mobile.png'), fullPage: true });
    check(
      'p3-care-answered-mobile.png',
      fs.statSync(path.join(ART, 'p3-care-answered-mobile.png')).size > 4000,
    );

    // In-stay card: care entry point.
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('[data-trip-tab="in_stay"]');
    await page.click('[data-trip-tab="in_stay"]');
    await page.waitForSelector('[data-care-entry]');
    check('in-stay card exposes the care entry', true);
    await page.evaluate(() => {
      document.querySelector('[data-care-entry]')?.scrollIntoView({ block: 'center' });
    });
    await new Promise((r) => setTimeout(r, 300));
    await hideDevOverlay(page);
    await page.screenshot({ path: path.join(ART, 'p3-instay-care-entry-desktop.png'), fullPage: false });
    check(
      'p3-instay-care-entry-desktop.png',
      fs.statSync(path.join(ART, 'p3-instay-care-entry-desktop.png')).size > 4000,
    );

    // Admin delivery issues view.
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
    const adminLogin = await login(page, 'admin@vietnomad.demo', 'AdminOps!2026');
    check('admin login', adminLogin.status === 200, `status ${adminLogin.status}`);
    await page.goto(`${BASE}/admin/workspace/notifications`, { waitUntil: 'networkidle2' });
    const hasIssuesTab = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button')).some((b) =>
        /Delivery Issues/i.test(b.textContent || ''),
      ),
    );
    check('admin delivery issues tab', hasIssuesTab);
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        /Delivery Issues/i.test(b.textContent || ''),
      );
      btn?.click();
    });
    await new Promise((r) => setTimeout(r, 500));
    await hideDevOverlay(page);
    await page.screenshot({ path: path.join(ART, 'p3-admin-delivery-issues.png'), fullPage: false });
    check('p3-admin-delivery-issues.png', fs.statSync(path.join(ART, 'p3-admin-delivery-issues.png')).size > 4000);
  } finally {
    await browser.close();
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  if (passed !== results.length) process.exitCode = 1;
})();
