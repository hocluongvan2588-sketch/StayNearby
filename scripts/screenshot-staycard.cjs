/* Screenshot the refreshed StayCard on desktop + mobile (dev-time tooling;
   requires `npm i --no-save puppeteer-core @sparticuz/chromium`).
   Each shot logs the first card's text so the capture is provably of the
   current UI (no Google rating, star in the title row). */
/* eslint-disable @typescript-eslint/no-require-imports */
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium').default;

const BASE = 'http://localhost:3000';
const OUT = 'artifacts';

async function shoot(browser, { name, path, width, height, isMobile = false }) {
  const page = await browser.newPage();
  await page.setViewport({
    width,
    height,
    deviceScaleFactor: isMobile ? 2 : 1,
    isMobile,
    hasTouch: isMobile,
  });
  await page.setCookie({
    name: 'vn_locale',
    value: 'vi',
    domain: 'localhost',
    path: '/',
  });
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle0', timeout: 60000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await new Promise((r) => setTimeout(r, 1500));
  const firstCard = await page.evaluate(() => {
    const a = document.querySelector('article');
    return a ? a.innerText.replace(/\n/g, ' | ') : 'no-article';
  });
  console.log(`[${name}] first card: ${firstCard}`);
  if (firstCard.includes('Google')) {
    throw new Error(`${name}: Google rating still rendered!`);
  }
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  console.log(`saved ${name}.png`);
  await page.close();
}

(async () => {
  const browser = await puppeteer.launch({
    args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox'],
    executablePath: await chromium.executablePath(),
    headless: true,
  });
  try {
    await shoot(browser, { name: 'staycard-home-desktop', path: '/', width: 1440, height: 900 });
    await shoot(browser, { name: 'staycard-home-mobile', path: '/', width: 390, height: 844, isMobile: true });
    await shoot(browser, { name: 'staycard-stays-desktop', path: '/stays', width: 1440, height: 900 });
    await shoot(browser, { name: 'staycard-stays-mobile', path: '/stays', width: 390, height: 844, isMobile: true });
    await shoot(browser, { name: 'staycard-detail-desktop', path: '/stays/thao-dien-founders-coliving-saigon', width: 1440, height: 900 });
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
