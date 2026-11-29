/**
 * P5B — Stay Extension end-to-end screenshots.
 *
 * Drives the REAL flow against a running dev server and the P5B demo fixtures:
 *   guest quote → guest request → host approve → guest confirm price → guest pay
 *   (sandbox) → booking extended, milestones re-dated → admin queue.
 *
 *   npm run db:reset && npx tsx scripts/seed-p5b-demo.ts && npx tsx scripts/seed-p5-demo.ts
 *   npm run dev            # separate terminal, then:
 *   PREVIEW_BASE=http://localhost:3000 LD_LIBRARY_PATH=/tmp/al2023libs/lib \
 *     node scripts/screenshot-p5b-extension.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium').default;

const BASE = process.env.PREVIEW_BASE || 'http://localhost:3000';
const OUT = path.join(process.cwd(), 'artifacts');
const GUEST = { email: 'nomad@vietnomad.demo', password: 'NomadPass!2026' };
const HOST = { email: 'host@vietnomad.demo', password: 'HostFlow!2026' };
const ADMIN = { email: 'admin@vietnomad.demo', password: 'AdminOps!2026' };
const CODE = 'P5B-EXT-DEMO';

const results = [];
function check(name, ok, extra = '') {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` · ${extra}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function hideDevOverlay(page) {
  await page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
  });
}

async function shot(page, name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file });
  const kb = Math.round(fs.statSync(file).size / 1024);
  check(name, kb > 20, `${kb} kB`);
}

async function login(page, creds) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle0' });
  await page.evaluate(async (c) => {
    await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(c),
    });
  }, creds);
}

/** Click inside a root element by visible text — in-page click, no layout races. */
async function clickIn(page, rootSelector, regex) {
  return page.evaluate(
    (selector, source) => {
      const root = selector ? document.querySelector(selector) : document.body;
      if (!root) return false;
      const re = new RegExp(source, 'i');
      const target = Array.from(root.querySelectorAll('button, a')).find(
        (el) => re.test((el.textContent || '').trim()) && el.offsetParent !== null && !el.disabled,
      );
      if (!target) return false;
      target.scrollIntoView({ block: 'center' });
      target.click();
      return true;
    },
    rootSelector,
    regex.source,
  );
}

const panelSelector = () => `[data-booking-code="${CODE}"]`;
const clickPanel = (page, regex) => clickIn(page, panelSelector(), regex);

async function openTripTab(page, label) {
  return page.evaluate((text) => {
    const tab = Array.from(document.querySelectorAll('button')).find((el) =>
      (el.textContent || '').trim().startsWith(text),
    );
    if (!tab || tab.offsetParent === null) return false;
    tab.scrollIntoView({ block: 'center' });
    tab.click();
    return true;
  }, label);
}

/** Wait for the extension panel of the demo booking, switching tabs if needed. */
async function waitPanel(page) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const found = await page.$(panelSelector());
    if (found) return found;
    await openTripTab(page, 'In stay');
    await sleep(600);
  }
  return null;
}

async function state(page) {
  return page.evaluate((code) => {
    const panel = document.querySelector(`[data-booking-code="${code}"]`);
    return {
      url: location.pathname,
      codes: Array.from(document.querySelectorAll('[data-stay-extension]')).map((el) =>
        el.getAttribute('data-booking-code'),
      ),
      tabs: Array.from(document.querySelectorAll('button'))
        .map((el) => (el.textContent || '').trim())
        .filter((t) => /^(Upcoming|In stay|Completed)/.test(t)),
      text: panel ? panel.innerText : '',
    };
  }, CODE);
}

async function fail(page, label) {
  const s = await state(page);
  console.log(`DIAG ${label}:`, JSON.stringify({ ...s, text: s.text.slice(0, 200) }));
  await page.screenshot({ path: path.join(OUT, `p5b-debug-${label}.png`) });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox'],
    defaultViewport: { width: 1440, height: 1000 },
    executablePath: await chromium.executablePath(),
    headless: 'shell',
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', String(e).slice(0, 200)));

  try {
    // ---------------------------------------------------------------- guest
    await login(page, GUEST);
    await page.goto(`${BASE}/dashboard?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-stay-extension]', { timeout: 30000 });
    await sleep(1200);

    let panel = await waitPanel(page);
    check('guest sees the extension panel for the demo trip', Boolean(panel));
    if (!panel) {
      await fail(page, 'guest-panel');
      throw new Error('extension panel missing');
    }

    const idleText = await page.$eval(panelSelector(), (el) => el.innerText);
    check('panel shows the current check-out', /Current check-out/i.test(idleText));
    await page.$eval(panelSelector(), (el) => el.scrollIntoView({ block: 'center' }));
    await sleep(400);
    await shot(page, 'p5b-extension-guest-idle.png');

    check('guest can open the date picker', await clickPanel(page, /^Pick a new check-out date$/));
    await sleep(400);
    check('guest can request a quote', await clickPanel(page, /Check room & price/));
    await sleep(2500);
    const quoteText = await page.$eval(panelSelector(), (el) => el.innerText);
    check('quote shows nights, extra rent and platform fee', /Nights/i.test(quoteText) && /Extra rent/i.test(quoteText) && /Platform fee/i.test(quoteText));
    check('quote is available for the requested nights', !/already taken/i.test(quoteText), quoteText.replace(/\n+/g, ' ').slice(0, 120));
    await shot(page, 'p5b-extension-guest-quote.png');

    check('guest can send the request', await clickPanel(page, /Send extension request/));
    await sleep(3000);
    await page.reload({ waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await sleep(1200);
    panel = await waitPanel(page);
    if (!panel) {
      await fail(page, 'guest-pending');
      throw new Error('panel missing after request');
    }
    const pendingText = await page.$eval(panelSelector(), (el) => el.innerText);
    check('request waits for the host', /Waiting for the host/i.test(pendingText));
    check('guest sees the host response deadline', /host/i.test(pendingText) && /\d{1,2}:\d{2}/.test(pendingText));
    await page.$eval(panelSelector(), (el) => el.scrollIntoView({ block: 'center' }));
    await sleep(400);
    await shot(page, 'p5b-extension-guest-pending.png');

    // ------------------------------------------------------------- mobile
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    await sleep(800);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check('guest mobile has no page overflow', overflow <= 0, `${overflow}px`);
    await waitPanel(page);
    await page.$eval(panelSelector(), (el) => el.scrollIntoView({ block: 'center' })).catch(() => {});
    await sleep(600);
    await shot(page, 'p5b-extension-guest-mobile.png');

    // ---------------------------------------------------------------- host
    await page.setViewport({ width: 1440, height: 1000 });
    await login(page, HOST);
    await page.goto(`${BASE}/host?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-host-extensions]', { timeout: 30000 });
    await sleep(800);
    const hostText = await page.$eval('[data-host-extensions]', (el) => el.innerText);
    check('host sees the extension queue', /Extension requests/i.test(hostText));
    check('host sees the guest quote', /Extra rent/i.test(hostText) && /Platform fee/i.test(hostText));
    check('host sees our demo request', hostText.includes(CODE));
    await page.$eval('[data-host-extensions]', (el) => el.scrollIntoView({ block: 'start' }));
    await page.evaluate(() => window.scrollBy(0, -96));
    await sleep(500);
    await shot(page, 'p5b-extension-host-decisions.png');

    const approved = await page.evaluate((code) => {
      const card = Array.from(document.querySelectorAll('[data-extension-request]')).find((el) =>
        (el.textContent || '').includes(code),
      );
      if (!card) return false;
      const btn = Array.from(card.querySelectorAll('button')).find((b) =>
        /Approve & hold room/i.test(b.textContent || ''),
      );
      if (!btn) return false;
      btn.click();
      return true;
    }, CODE);
    check('host can approve the request', approved);
    await sleep(3500);
    const approveText = await page.evaluate(() => document.body.innerText);
    check('approval holds the room for 24 hours', /held for 24 hours/i.test(approveText));
    await shot(page, 'p5b-extension-host-approved.png');

    await page.setViewport({ width: 390, height: 844, isMobile: true });
    await sleep(800);
    const hostOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check('host mobile has no page overflow', hostOverflow <= 0, `${hostOverflow}px`);
    await page.$eval('[data-host-extensions]', (el) => el.scrollIntoView({ block: 'start' })).catch(() => {});
    await page.evaluate(() => window.scrollBy(0, -72));
    await sleep(500);
    await shot(page, 'p5b-extension-host-mobile.png');

    // ------------------------------------------------- guest confirms & pays
    await page.setViewport({ width: 1440, height: 1000 });
    await login(page, GUEST);
    await page.goto(`${BASE}/dashboard?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await sleep(1200);
    panel = await waitPanel(page);
    if (!panel) {
      await fail(page, 'guest-awaiting');
      throw new Error('panel missing for awaiting_payment');
    }
    const awaitingText = await page.$eval(panelSelector(), (el) => el.innerText);
    check('guest is asked to confirm the price', /confirm the price/i.test(awaitingText));
    check('guest sees the 24h hold deadline', /Room held until/i.test(awaitingText));
    await page.$eval(panelSelector(), (el) => el.scrollIntoView({ block: 'center' }));
    await sleep(400);
    await shot(page, 'p5b-extension-guest-awaiting.png');

    check('guest can confirm the final price', await clickPanel(page, /^Confirm the final price$/));
    await sleep(3000);
    const checkoutText = await page.$eval(panelSelector(), (el) => el.innerText);
    check('payment panel opens for the platform fee', /Generate VietQR/i.test(checkoutText), checkoutText.replace(/\n+/g, ' ').slice(0, 100));
    await shot(page, 'p5b-extension-guest-payment.png');

    check('guest can create a VietQR session', await clickPanel(page, /Generate VietQR/));
    await sleep(3000);
    const qrText = await page.$eval(panelSelector(), (el) => el.innerText);
    check('payment session shows a transfer reference', /Transfer memo/i.test(qrText));
    await shot(page, 'p5b-extension-guest-qr.png');

    check('sandbox fee payment succeeds', await clickPanel(page, /Confirm payment \(Sandbox\)/));
    await sleep(5000);
    await page.reload({ waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await sleep(1200);
    panel = await waitPanel(page);
    if (!panel) {
      await fail(page, 'guest-confirmed');
      throw new Error('panel missing after payment');
    }
    const finalText = await page.$eval(panelSelector(), (el) => el.innerText);
    check('extension is confirmed in My Trips', /Extension confirmed/i.test(finalText));
    check(
      'panel says reminders moved to the new date',
      /reminders and the review request moved/i.test(finalText),
    );
    await page.$eval(panelSelector(), (el) => el.scrollIntoView({ block: 'center' }));
    await sleep(400);
    await shot(page, 'p5b-extension-guest-confirmed.png');

    const dates = await page.evaluate((code) => {
      const panel = document.querySelector(`[data-booking-code="${code}"]`);
      const text = panel ? panel.innerText : '';
      const current = /Current check-out\s+(.+)/i.exec(text);
      const block = /New check-out\s*\n\s*(.+)/i.exec(text);
      return {
        current: current ? current[1].trim() : '',
        newCheckOut: block ? block[1].trim() : '',
        text,
      };
    }, CODE);
    check(
      'booking check-out moved to the new date in My Trips',
      Boolean(dates.current) && dates.current === dates.newCheckOut,
      `${dates.current} → ${dates.newCheckOut}`,
    );
    check('no refund banner is shown to the guest', Boolean(dates.text) && !/refund/i.test(dates.text));

    // ------------------------------------------------------- mobile (confirmed)
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    await sleep(900);
    await waitPanel(page);
    await page.$eval(panelSelector(), (el) => el.scrollIntoView({ block: 'center' })).catch(() => {});
    await sleep(600);
    await shot(page, 'p5b-extension-guest-confirmed-mobile.png');

    // ---------------------------------------------------------------- admin
    await page.setViewport({ width: 1440, height: 1000 });
    await login(page, ADMIN);
    await page.goto(`${BASE}/admin?lang=en`, { waitUntil: 'networkidle0' });
    await hideDevOverlay(page);
    await page.waitForSelector('[data-ops-item]', { timeout: 30000 });
    await sleep(800);
    const adminText = await page.evaluate(() => document.body.innerText);
    check('admin queue loads', /Operations|Exceptions/i.test(adminText));
    check(
      'admin sees the extension refund exception',
      /refund required/i.test(adminText) && adminText.includes('P5B-EXT-REFUND'),
    );
    check('admin sees the unanswered extension exception', /Extension request waits a decision|Extension request still unanswered/i.test(adminText));
    await shot(page, 'p5b-extension-admin-queue.png');
  } catch (err) {
    console.error('SCRIPT ERROR', err);
    results.push({ name: 'script completed', ok: false });
  } finally {
    await browser.close();
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  if (passed !== results.length) process.exitCode = 1;
})();
