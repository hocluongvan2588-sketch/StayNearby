/**
 * Checkout page evidence — desktop + mobile, from the stay widget to a paid
 * booking. Reuses the repo's puppeteer-core + @sparticuz/chromium setup.
 *
 *   npm run db:reset && npx tsx scripts/seed-p4-demo.ts
 *   npm run dev
 *   LD_LIBRARY_PATH=/tmp/al2023libs/lib node scripts/screenshot-checkout.cjs
 *
 * Screens land in artifacts/checkout-flow/.
 */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = process.env.PREVIEW_BASE || 'http://localhost:3000';
const ART = path.join(process.cwd(), 'artifacts', 'checkout-flow');
const STAY = '/stays/my-khe-coastal-atelier-da-nang';
const MOBILE_STAY = '/stays/han-river-dragon-loft-da-nang';
const GUEST = { email: 'nomad@vietnomad.demo', password: 'NomadPass!2026' };

const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` · ${extra}` : ''}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Check-in dates inside the listing's open window (packages are sold ~12 months
 * ahead) and far away from the demo fixtures. Re-runs on the same database will
 * be refused as sold-out — reset the DB (see the header) before a new capture.
 */
function futureCheckIn(extraDays) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + extraDays);
  return d.toISOString().slice(0, 10);
}

async function setCheckIn(page, iso) {
  const ok = await page.evaluate((value) => {
    const input = [...document.querySelectorAll('input[type="date"]')].find(
      (el) => el.getBoundingClientRect().width > 0,
    );
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    ).set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, iso);
  if (!ok) throw new Error('check-in input not found');
  return iso;
}
const hideDevOverlay = (page) =>
  page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
  });

async function login(page) {
  const status = await page.evaluate(async (creds) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creds),
    });
    return res.status;
  }, GUEST);
  check('guest login', status === 200, `HTTP ${status}`);
}

const CTA_TEXT = /^(Đặt chỗ|Gửi yêu cầu đặt chỗ|Reserve|Request to book)$/;

/**
 * Click the checkout CTA. It stays disabled until the priced quote comes back,
 * so a plain click right after ticking the consent box can be lost.
 */
async function clickReserve(page) {
  await hideDevOverlay(page);
  await page.waitForFunction(
    (source) => {
      const re = new RegExp(source);
      return [...document.querySelectorAll('button')].some(
        (b) =>
          (b.offsetWidth || b.offsetHeight) &&
          !b.disabled &&
          re.test((b.textContent || '').trim()),
      );
    },
    { timeout: 20000 },
    CTA_TEXT.source,
  );
  const handle = await page.evaluateHandle((source) => {
    const re = new RegExp(source);
    const buttons = [...document.querySelectorAll('button')].filter(
      (b) =>
        (b.offsetWidth || b.offsetHeight) &&
        !b.disabled &&
        re.test((b.textContent || '').trim()),
    );
    return buttons[buttons.length - 1] || null;
  }, CTA_TEXT.source);
  const el = handle.asElement();
  if (!el) throw new Error('reserve CTA not found');
  try {
    await el.click();
  } catch {
    // Sticky layers in the way — dispatch the click directly.
    await el.evaluate((node) => node.click());
  }
}

async function shot(page, name, opts = {}) {
  await hideDevOverlay(page);
  await page.screenshot({ path: path.join(ART, name), ...opts });
  console.log('  · shot', name);
}

async function clickByText(page, selector, pattern) {
  await hideDevOverlay(page);
  const handle = await page.evaluateHandle(
    (sel, source) => {
      const re = new RegExp(source, 'i');
      const visible = (el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      };
      return (
        [...document.querySelectorAll(sel)].find(
          (el) => visible(el) && re.test(el.textContent || ''),
        ) || null
      );
    },
    selector,
    pattern.source,
  );
  const el = handle.asElement();
  if (!el) throw new Error(`not found: ${selector} ${pattern}`);
  try {
    await el.click();
  } catch {
    // Dev overlay or sticky layer in the way — dispatch the click directly.
    await el.evaluate((node) => node.click());
  }
  return el;
}

(async () => {
  fs.mkdirSync(ART, { recursive: true });
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox', '--lang=vi-VN'],
    defaultViewport: { width: 1440, height: 1000 },
    executablePath: await chromium.executablePath(),
    headless: 'shell',
  });

  const pageErrors = [];
  try {
    const page = await browser.newPage();
    await page.setCookie(
      { name: 'vn_locale', value: 'vi', domain: 'localhost', path: '/' },
      { name: 'vn_currency', value: 'VND', domain: 'localhost', path: '/' },
    );
    page.on('pageerror', (err) => {
      pageErrors.push(String(err.message));
      console.log('PAGE ERROR', String(err.message).slice(0, 240));
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.log('CONSOLE', msg.text().slice(0, 200));
    });

    // ---------------------------------------------------------------- desktop
    await page.goto(`${BASE}${STAY}`, { waitUntil: 'networkidle0' });
    await sleep(600);
    check('desktop widget renders', (await page.$('#booking-widget')) !== null);

    await page.evaluate(() => {
      const widget = document.querySelector('#booking-widget');
      if (widget) window.scrollTo({ top: widget.getBoundingClientRect().top + window.scrollY - 110 });
    });
    await sleep(500);
    await shot(page, '01-stay-desktop-widget.png');
    check('widget fits one screen', await page.evaluate(() => {
      const el = document.querySelector('#booking-widget aside');
      return el ? el.getBoundingClientRect().height < window.innerHeight - 120 : false;
    }));

    await login(page);
    await page.reload({ waitUntil: 'networkidle0' });
    await sleep(500);

    const desktopCheckIn = await setCheckIn(page, futureCheckIn(210));
    await sleep(400);

    // "Đặt chỗ" navigates to the standalone checkout page.
    await clickByText(page, '#booking-widget button', /^(Đặt chỗ|Gửi yêu cầu đặt chỗ|Reserve|Request to book)$/);
    await page.waitForFunction(() => location.pathname.endsWith('/checkout'), { timeout: 15000 });
    await page.waitForNetworkIdle({ idleTime: 400, timeout: 15000 }).catch(() => {});
    await sleep(500);
    check('navigates to /checkout', page.url().includes('/checkout'));
    check(
      'selection carried into the URL',
      page.url().includes(`in=${desktopCheckIn}`),
      page.url().split('?')[1] ?? '',
    );
    check('checkout is two columns', await page.evaluate(() => {
      const grid = document.querySelector('main')?.querySelector('.lg\\:grid-cols-\\[minmax\\(0\\,1fr\\)_400px\\]');
      return Boolean(grid);
    }));

    await shot(page, '02-checkout-desktop.png');
    await page.evaluate(() => {
      const cta = [...document.querySelectorAll('aside button')].find((b) =>
        /Đặt chỗ|Reserve/.test(b.textContent || ''),
      );
      if (cta) window.scrollTo({ top: cta.getBoundingClientRect().top + window.scrollY - 420 });
    });
    await sleep(400);
    await shot(page, '03-checkout-desktop-summary.png');

    // Consent + reserve → payment panel with the shared gateway widget.
    await page.click('[data-testid="checkout-policy-ack"]');
    await clickReserve(page);
    await page.waitForFunction(
      () => /Thanh toán giữ chỗ|Pay reservation fee/.test(document.body.innerText),
      { timeout: 25000 },
    );
    await sleep(600);
    check('booking created → payment panel', true);
    await page.evaluate(() => {
      const panel = [...document.querySelectorAll('h2')].find((h) =>
        /Phương thức thanh toán|Payment/.test(h.textContent || ''),
      );
      if (panel) window.scrollTo({ top: panel.getBoundingClientRect().top + window.scrollY - 120 });
    });
    await sleep(400);
    await shot(page, '04-payment-desktop.png');

    await clickByText(page, 'button', /Tạo mã VietQR|Generate VietQR/);
    await page.waitForFunction(() => /VietQR/i.test(document.body.innerText), { timeout: 20000 });
    await sleep(900);
    await shot(page, '05-vietqr-desktop.png');
    check('vietqr session created', true);

    await clickByText(page, 'button', /Xác nhận thanh toán|Confirm payment/);
    await page.waitForFunction(
      () => /Đặt phòng thành công|Booking confirmed/.test(document.body.innerText),
      { timeout: 25000 },
    );
    await sleep(500);
    await shot(page, '06-success-desktop.png');
    check('payment completes → success screen', true);

    // ---------------------------------------------------------------- mobile
    const mobile = await browser.newPage();
    await mobile.setCookie(
      { name: 'vn_locale', value: 'vi', domain: 'localhost', path: '/' },
      { name: 'vn_currency', value: 'VND', domain: 'localhost', path: '/' },
    );
    await mobile.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 });
    mobile.on('pageerror', (err) => pageErrors.push(String(err.message)));

    await mobile.goto(`${BASE}${MOBILE_STAY}`, { waitUntil: 'networkidle0' });
    await sleep(600);
    await shot(mobile, '07-stay-mobile-bar.png');
    const cardVisible = await mobile.evaluate(() => {
      const el = document.querySelector('#booking-widget aside');
      return el ? getComputedStyle(el).display !== 'none' : false;
    });
    check('mobile hides the desktop card', cardVisible === false);

    await clickByText(mobile, 'button', /^(Đặt chỗ|Gửi yêu cầu đặt chỗ|Reserve|Request to book)$/);
    await sleep(700);
    const mobileCheckIn = await setCheckIn(mobile, futureCheckIn(320));
    await sleep(500);
    await shot(mobile, '08-stay-mobile-sheet.png');
    check(
      'bottom sheet opens',
      await mobile.evaluate(() =>
        Boolean(document.querySelector('[role="dialog"][aria-label]')),
      ),
    );
    check(
      'sheet fills with the mobile bar total',
      /₫/.test(await mobile.evaluate(() => document.querySelector('[role="dialog"]').innerText)),
    );

    await clickByText(
      mobile,
      '[role="dialog"] button',
      /^(Đặt chỗ|Gửi yêu cầu đặt chỗ|Reserve|Request to book)$/,
    );
    await mobile.waitForFunction(() => location.pathname.endsWith('/checkout'), {
      timeout: 15000,
    });
    check('mobile selection carried into the URL', mobile.url().includes(`in=${mobileCheckIn}`));
    await mobile.waitForNetworkIdle({ idleTime: 400, timeout: 15000 }).catch(() => {});
    await sleep(600);
    await shot(mobile, '09-checkout-mobile.png');
    check('mobile checkout is a full page', mobile.url().includes('/checkout'));

    await mobile.click('[data-testid="checkout-policy-ack"]');
    await clickReserve(mobile);
    const mobilePanel = await mobile
      .waitForFunction(() => /Thanh toán giữ chỗ|Pay reservation fee/.test(document.body.innerText), {
        timeout: 25000,
      })
      .then(() => true)
      .catch(() => false);
    check('mobile booking created → payment panel', mobilePanel);
    await sleep(700);
    await shot(mobile, '10-payment-mobile.png');

    await clickByText(mobile, 'button', /Tạo mã VietQR|Generate VietQR/).catch(() => {});
    await sleep(1200);
    await shot(mobile, '11-vietqr-mobile.png');
    await clickByText(mobile, 'button', /Xác nhận thanh toán|Confirm payment/).catch(() => {});
    await mobile
      .waitForFunction(() => /Đặt phòng thành công|Booking confirmed/.test(document.body.innerText), {
        timeout: 25000,
      })
      .catch(() => {});
    await sleep(500);
    await shot(mobile, '12-success-mobile.png');
    check(
      'mobile payment completes',
      /Đặt phòng thành công|Booking confirmed/.test(await mobile.evaluate(() => document.body.innerText)),
    );

    // ---------------------------------------------- signed-out quick sign-in
    // Drop the session cookie: the rest of the evidence is signed-out.
    await page.deleteCookie({ name: 'vietnomad_session', domain: 'localhost', path: '/' });
    const anon = await browser.newPage();
    await anon.setCookie({ name: 'vn_locale', value: 'vi', domain: 'localhost', path: '/' });
    await anon.setViewport({ width: 1440, height: 1000 });
    await anon.goto(`${BASE}${STAY}/checkout?in=${futureCheckIn(20)}&n=14&g=2`, {
      waitUntil: 'networkidle0',
    });
    await sleep(600);
    await anon.click('[data-testid="checkout-policy-ack"]');
    await sleep(200);
    await clickByText(anon, 'aside button', /^(Đặt chỗ|Gửi yêu cầu đặt chỗ|Reserve|Request to book)$/);
    await sleep(900);
    const modalOpen = await anon.evaluate(() =>
      /Mật khẩu|Password/.test(document.body.innerText),
    );
    check('signed-out checkout opens the quick sign-in modal', modalOpen);
    check(
      'selection survives the auth prompt',
      anon.url().includes(`in=${futureCheckIn(20)}`) && modalOpen,
    );
    await shot(anon, '13-checkout-auth-modal.png');
    await anon.close();

    check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300));
  } catch (err) {
    check('flow completed', false, String(err).slice(0, 300));
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(
    path.join(ART, 'results.json'),
    JSON.stringify({ results, failed: failed.length }, null, 2),
  );
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
})();
