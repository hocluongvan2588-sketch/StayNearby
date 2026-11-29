/* P2 screenshots: My Trips staged tabs (guest) + no-show form (host). Dev tooling.
   Run: LD_LIBRARY_PATH=/tmp/al2023libs/lib node scripts/screenshot-p2-mytrips.cjs */
/* eslint-disable @typescript-eslint/no-require-imports */
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium').default;

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = 'artifacts';
const BOOKING_ID = process.env.BOOKING_ID || '70000000-0000-4000-8000-000000000001';
const BOOKING_CODE = process.env.BOOKING_CODE || 'VN-940218';

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`login failed for ${email}`);
  const raw = res.headers.getSetCookie?.()[0] ?? res.headers.get('set-cookie');
  const [name, value] = String(raw).split(';')[0].split('=');
  return { name, value, cookie: `${name}=${value}` };
}

async function act(cookie, path, body) {
  const res = await fetch(`${BASE}/api/bookings/${BOOKING_ID}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(`${path} failed: ${JSON.stringify(json)}`);
  return json.journey;
}

async function newPage(browser, cookie, { width, height, isMobile }) {
  const page = await browser.newPage();
  await page.setViewport({
    width,
    height,
    deviceScaleFactor: isMobile ? 2 : 1,
    isMobile,
    hasTouch: isMobile,
  });
  await page.setCookie({ name: cookie.name, value: cookie.value, domain: 'localhost', path: '/' });
  await page.setCookie({ name: 'vn_locale', value: 'vi', domain: 'localhost', path: '/' });
  return page;
}

async function openTab(page, stage) {
  await page.evaluate((s) => {
    const btn = document.querySelector(`[data-trip-tab="${s}"]`);
    if (btn) btn.click();
  }, stage);
  await new Promise((r) => setTimeout(r, 350));
}

async function clickByText(page, text) {
  return page.evaluate((t) => {
    const el = Array.from(document.querySelectorAll('button, a')).find(
      (n) => (n.textContent || '').trim().toLowerCase().includes(t.toLowerCase()),
    );
    if (!el) return false;
    el.click();
    return true;
  }, text);
}

(async () => {
  const exe = await chromium.executablePath();
  const browser = await puppeteer.launch({ executablePath: exe, args: chromium.args, headless: 'shell' });
  const guest = await login('nomad@vietnomad.demo', 'NomadPass!2026');
  const host = await login('host@vietnomad.demo', 'HostFlow!2026');
  const checks = [];
  const check = (label, ok) => {
    checks.push([label, ok]);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  };

  // --- Upcoming, desktop: tabs + staged actions + arrival form ---
  let page = await newPage(browser, guest, { width: 1440, height: 1000, isMobile: false });
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle0', timeout: 90000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await new Promise((r) => setTimeout(r, 800));
  let text = await page.evaluate(() => document.body.innerText);
  check('three stage tabs rendered', ['Sắp tới', 'Đang lưu trú', 'Đã hoàn thành'].every((t) => text.includes(t)));
  check('upcoming card offers guest check-in', text.includes('Tôi đã nhận phòng'));
  check('upcoming card offers arrival time', text.includes('Báo giờ đến') || text.includes('Giờ đến'));
  check('upcoming card offers local guide', text.includes('Quanh chỗ ở'));
  await page.screenshot({ path: `${OUT}/p2-mytrips-upcoming-desktop.png`, fullPage: false });

  await clickByText(page, 'Báo giờ đến');
  await new Promise((r) => setTimeout(r, 300));
  text = await page.evaluate(() => document.body.innerText);
  check('arrival form opens with time + flight + note', text.includes('Giờ đến dự kiến') && text.includes('Chuyến bay'));
  await page.screenshot({ path: `${OUT}/p2-mytrips-arrival-form-desktop.png`, fullPage: false });

  // --- Upcoming, mobile ---
  await page.close();
  page = await newPage(browser, guest, { width: 390, height: 1000, isMobile: true });
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle0', timeout: 90000 });
  await new Promise((r) => setTimeout(r, 700));
  const mobileShot = await page.evaluate(() => {
    const tabs = document.querySelector('[data-trip-tab="upcoming"]');
    if (tabs) window.scrollTo(0, tabs.getBoundingClientRect().top + window.scrollY + 170);
    return document.body.innerText;
  });
  check('mobile shows stage tabs', ['Sắp tới', 'Đang lưu trú', 'Đã hoàn thành'].every((t) => mobileShot.includes(t)));
  await page.screenshot({ path: `${OUT}/p2-mytrips-upcoming-mobile.png`, fullPage: false });
  await page.close();

  // --- Host drawer: in-drawer no-show form (no browser prompt) ---
  page = await newPage(browser, host, { width: 1440, height: 1000, isMobile: false });
  await page.goto(`${BASE}/host/reservations`, { waitUntil: 'networkidle0', timeout: 90000 });
  await new Promise((r) => setTimeout(r, 700));
  await page.evaluate((code) => {
    const row = Array.from(document.querySelectorAll('tr')).find((tr) => tr.textContent?.includes(code));
    if (row) row.click();
  }, BOOKING_CODE);
  await new Promise((r) => setTimeout(r, 700));
  await page.evaluate(() => {
    window.__promptCalled = false;
    window.prompt = () => {
      window.__promptCalled = true;
      return null;
    };
  });
  const hasNoShowButton = await clickByText(page, 'Báo không nhận phòng');
  await new Promise((r) => setTimeout(r, 350));
  const noShowText = await page.evaluate(() => document.body.innerText);
  check('no-show form opens inside the drawer', hasNoShowButton && noShowText.includes('Lý do (bắt buộc)'));
  check(
    'no-show form states the consequences',
    noShowText.includes('Không nhận phòng') && noShowText.includes('tranh chấp')
  );
  check('no-show uses no browser prompt', (await page.evaluate(() => window.__promptCalled === true)) !== true);
  await page.screenshot({ path: `${OUT}/p2-host-no-show-form-desktop.png`, fullPage: false });
  await page.close();

  // --- Guest confirms check-in, then in-stay view ---
  const guestCheckin = await act(guest.cookie, 'checkin', { side: 'guest' });
  if (guestCheckin.stayStatus !== 'checked_in') throw new Error('guest check-in failed');

  page = await newPage(browser, guest, { width: 1440, height: 1000, isMobile: false });
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle0', timeout: 90000 });
  await new Promise((r) => setTimeout(r, 600));
  await openTab(page, 'in_stay');
  text = await page.evaluate(() => document.body.innerText);
  check('in-stay tab lists the stay', text.includes(BOOKING_CODE));
  check('in-stay offers community + message host', text.includes('Gặp gỡ cộng đồng') && text.includes('Nhắn tin chủ nhà'));
  check('in-stay hides the check-in button', !text.includes('Tôi đã nhận phòng'));
  await page.screenshot({ path: `${OUT}/p2-mytrips-in-stay-desktop.png`, fullPage: false });

  // Message panel reuses the existing stay contact thread
  await clickByText(page, 'Nhắn tin chủ nhà');
  await new Promise((r) => setTimeout(r, 900));
  text = await page.evaluate(() => document.body.innerText);
  check('message panel opens in place', text.includes('Tin nhắn với chủ nhà'));
  await page.screenshot({ path: `${OUT}/p2-mytrips-message-panel-desktop.png`, fullPage: false });
  await page.close();

  // --- Host checks out, completed view with review CTA ---
  const checkout = await act(host.cookie, 'checkout');
  if (checkout.stayStatus !== 'checked_out') throw new Error('checkout failed');

  page = await newPage(browser, guest, { width: 1440, height: 1000, isMobile: false });
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle0', timeout: 90000 });
  await new Promise((r) => setTimeout(r, 600));
  await openTab(page, 'completed');
  text = await page.evaluate(() => document.body.innerText);
  check('completed tab lists the finished stay', text.includes(BOOKING_CODE));
  check('completed offers a review CTA', text.includes('Viết đánh giá'));
  check('completed offers book again', text.includes('Đặt lại chỗ này'));
  await page.screenshot({ path: `${OUT}/p2-mytrips-completed-desktop.png`, fullPage: false });
  await page.close();

  page = await newPage(browser, guest, { width: 390, height: 1000, isMobile: true });
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle0', timeout: 90000 });
  await new Promise((r) => setTimeout(r, 600));
  await openTab(page, 'completed');
  await page.evaluate(() => {
    const tabs = document.querySelector('[data-trip-tab="completed"]');
    if (tabs) window.scrollTo(0, tabs.getBoundingClientRect().top + window.scrollY + 170);
  });
  await new Promise((r) => setTimeout(r, 300));
  const mobileCompleted = await page.evaluate(() => document.body.innerText);
  check('mobile completed shows review CTA', mobileCompleted.includes('Viết đánh giá'));
  await page.screenshot({ path: `${OUT}/p2-mytrips-completed-mobile.png`, fullPage: false });
  await page.close();

  await browser.close();
  const failed = checks.filter(([, ok]) => !ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} UI checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
