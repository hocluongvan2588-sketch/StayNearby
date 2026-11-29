/* Screenshot the host reservation drawer across P1 journey stages (dev tooling).
   Requires dev server on :3000 + `npm i --no-save puppeteer-core @sparticuz/chromium`.
   Run: LD_LIBRARY_PATH=/tmp/al2023libs/lib node scripts/screenshot-journey.cjs */
/* eslint-disable @typescript-eslint/no-require-imports */
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium').default;

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = 'artifacts';
const CODE = process.env.BOOKING_CODE || 'VN-940218';
const BOOKING_ID = process.env.BOOKING_ID || '70000000-0000-4000-8000-000000000001';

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

async function shot(browser, cookie, { name, width, height, isMobile }) {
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
  await page.goto(`${BASE}/host/reservations`, { waitUntil: 'networkidle0', timeout: 90000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await new Promise((r) => setTimeout(r, 1000));

  const clicked = await page.evaluate((code) => {
    const row = Array.from(document.querySelectorAll('tr')).find(
      (tr) => tr.textContent && tr.textContent.includes(code),
    );
    if (!row) return false;
    row.click();
    return true;
  }, CODE);
  if (!clicked) throw new Error(`reservation row ${CODE} not found`);
  await new Promise((r) => setTimeout(r, 900));

  const text = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: `${OUT}/${name}`, fullPage: false });
  await page.close();
  return text;
}

(async () => {
  const exe = await chromium.executablePath();
  const browser = await puppeteer.launch({ executablePath: exe, args: chromium.args, headless: 'shell' });
  const host = await login('host@vietnomad.demo', 'HostFlow!2026');
  const guest = await login('nomad@vietnomad.demo', 'NomadPass!2026');

  const stage = {};
  stage.upcomingDesktop = await shot(browser, host, {
    name: 'journey-host-upcoming-desktop.png',
    width: 1440,
    height: 950,
    isMobile: false,
  });
  stage.upcomingMobile = await shot(browser, host, {
    name: 'journey-host-upcoming-mobile.png',
    width: 390,
    height: 844,
    isMobile: true,
  });

  await act(guest.cookie, 'checkin', { side: 'guest' });
  const afterHost = await act(host.cookie, 'checkin', { side: 'host' });
  if (afterHost.stayStatus !== 'in_house') throw new Error(`unexpected stage ${afterHost.stayStatus}`);
  stage.inHouseDesktop = await shot(browser, host, {
    name: 'journey-host-in-house-desktop.png',
    width: 1440,
    height: 950,
    isMobile: false,
  });

  const done = await act(host.cookie, 'checkout');
  if (done.stayStatus !== 'checked_out') throw new Error(`unexpected stage ${done.stayStatus}`);
  stage.checkedOutDesktop = await shot(browser, host, {
    name: 'journey-host-checked-out-desktop.png',
    width: 1440,
    height: 950,
    isMobile: false,
  });

  await browser.close();
  const { writeFileSync } = require('node:fs');
  writeFileSync(`${OUT}/journey-drawer-text.txt`, Object.entries(stage)
    .map(([k, v]) => `=== ${k} ===\n${v}`)
    .join('\n\n'));

  const checks = [
    ['upcoming: badge "Chưa nhận phòng"', /Chưa nhận phòng/.test(stage.upcomingDesktop)],
    ['upcoming: handover action shown', /Xác nhận bàn giao/.test(stage.upcomingDesktop)],
    ['upcoming: no-show action shown', /Báo không nhận phòng/.test(stage.upcomingDesktop)],
    ['upcoming: checkout action hidden', !/Xác nhận trả phòng/.test(stage.upcomingDesktop)],
    ['mobile: badge + both actions', /Chưa nhận phòng/.test(stage.upcomingMobile) && /Xác nhận bàn giao/.test(stage.upcomingMobile) && /Báo không nhận phòng/.test(stage.upcomingMobile)],
    ['in house: badge "Đang lưu trú"', /Đang lưu trú/.test(stage.inHouseDesktop)],
    ['in house: checkout action shown', /Xác nhận trả phòng/.test(stage.inHouseDesktop)],
    ['in house: check-in actions gone', !/Xác nhận bàn giao/.test(stage.inHouseDesktop) && !/Báo không nhận phòng/.test(stage.inHouseDesktop)],
    ['checked out: badge "Đã trả phòng"', /Đã trả phòng/.test(stage.checkedOutDesktop)],
    ['checked out: no journey actions', !/Xác nhận trả phòng/.test(stage.checkedOutDesktop) && !/Xác nhận bàn giao/.test(stage.checkedOutDesktop)],
  ];
  for (const [label, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  const failed = checks.filter(([, ok]) => !ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} UI checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
