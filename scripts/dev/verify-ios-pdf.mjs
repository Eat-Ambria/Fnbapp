// Dev-only Playwright driver: emulates an iOS Home Screen (standalone) session
// against the real app, drives it to the Day Sheet print view, triggers the
// PDF export path, and saves the resulting PDF so a human (or a future
// Claude session) can render it to PNG and visually check for the
// mid-row-cut class of bug before shipping a pdfExport.js change.
//
// Usage:
//   1. npm run dev   (leave running in another terminal/background job)
//   2. VERIFY_EMP_ID=<staff id> VERIFY_EMP_PIN=<pin> npm run verify:ios-pdf
//      -- any active staff account works; this only reads data, it writes
//      nothing. Connects to whatever Supabase project .env.local points at
//      (the real/live one in this app, same as `npm run dev` always does).
//   3. Render each PDF page to PNG for a human/Claude to actually look at:
//      python -I scripts/dev/render-pdf-pages.py scripts/dev/.out/day-sheet.pdf scripts/dev/.out/pages
//      (requires `pip install pymupdf`)
// Screenshots + the PDF land in scripts/dev/.out/ (gitignored).
//
// This assumes today's date already has scheduled functions in Kitchen
// Hub's Planning tab -- if it doesn't, the "Download Day Sheet" step will
// produce an (uninteresting) near-empty sheet. Adjust the "Today" click
// below to pick a specific date if needed.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://localhost:5173/Fnbapp/';
const OUT_DIR = path.resolve('scripts/dev/.out');
fs.mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  isMobile: true,
  hasTouch: true,
});
// Simulate "installed to Home Screen" standalone mode -- isIOSPrintBlocked()
// checks navigator.standalone OR matchMedia('(display-mode: standalone)').
await context.addInitScript(() => {
  Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true });
});

const page = await context.newPage();
page.on('console', msg => {
  if (msg.type() === 'error') console.log('[console:error]', msg.text());
});
page.on('pageerror', err => console.log('[pageerror]', err.message));

console.log('Navigating to', BASE);
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('text=Employee ID', { timeout: 30000 });

const EMP_ID = process.env.VERIFY_EMP_ID;
const EMP_PIN = process.env.VERIFY_EMP_PIN;
if (!EMP_ID || !EMP_PIN) {
  console.error('Set VERIFY_EMP_ID and VERIFY_EMP_PIN env vars before running.');
  process.exit(1);
}
await page.getByPlaceholder('e.g. AM001').fill(EMP_ID);
await page.getByPlaceholder('••••').fill(EMP_PIN);
await page.getByRole('button', { name: /Sign In/ }).click();

await page.waitForTimeout(4000);
await page.screenshot({ path: path.join(OUT_DIR, '02-after-login.png') });
console.log('Saved 02-after-login.png');

// Open the sidebar/nav drawer (mobile-width collapses it behind a toggle).
await page.locator('button, [role="button"]').first().click();
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(OUT_DIR, '03-nav-open.png') });
console.log('Saved 03-nav-open.png');

await page.getByText('Kitchen Hub', { exact: true }).click();
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(OUT_DIR, '04-kitchen-hub.png') });
console.log('Saved 04-kitchen-hub.png');

// Drawer doesn't auto-close on nav -- close it by clicking the collapse arrow.
await page.locator('button:has(svg)').first().click();
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(OUT_DIR, '05-kitchen-hub-clean.png') });
console.log('Saved 05-kitchen-hub-clean.png');

await page.getByText('Planning', { exact: true }).click();
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(OUT_DIR, '06-planning.png') });
console.log('Saved 06-planning.png');

// Pick today's date on the Planning calendar (whatever day that is when this runs).
await page.getByRole('button', { name: 'Today', exact: true }).click();
await page.waitForTimeout(1000);
await page.mouse.wheel(0, 800);
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(OUT_DIR, '07-planning-scrolled.png') });
console.log('Saved 07-planning-scrolled.png');

await page.getByText('Download Day Sheet', { exact: true }).click();
await page.waitForSelector('text=Loading this day', { state: 'detached', timeout: 30000 }).catch(()=>{});
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(OUT_DIR, '08-daysheet-overlay.png') });
console.log('Saved 08-daysheet-overlay.png');

const pageCount = await page.locator('.dds-pdf-page').count();
console.log('dds-pdf-page chunk count:', pageCount);

const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 60000 }),
  page.getByRole('button', { name: /Print/ }).click(),
]);
const pdfPath = path.join(OUT_DIR, 'day-sheet.pdf');
await download.saveAs(pdfPath);
console.log('Saved PDF to', pdfPath);

await browser.close();
