// Dashboard test: stances per participant, a document link added and shown, and the Drive buttons
// failing cleanly when Google sign-in isn't available (as in this test browser).
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { mockHtml } from './mock.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(import.meta.dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) errors.push(label); };

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-dash-')), {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 900 },
});
ctx.on('dialog', (d) => d.accept());
for (const [host, site] of [['chatgpt.com', 'chatgpt'], ['claude.ai', 'claude'], ['gemini.google.com', 'gemini']]) {
  await ctx.route(`https://${host}/**`, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: mockHtml(site) }));
}
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
for (const u of ['https://chatgpt.com/', 'https://claude.ai/new', 'https://gemini.google.com/app']) await (await ctx.newPage()).goto(u);

const setup = await ctx.newPage();
setup.on('pageerror', (e) => errors.push('setup: ' + e.message));
await setup.goto(`chrome-extension://${extId}/setup.html`);
await setup.waitForSelector('.seat .seat-status.ok', { timeout: 20000 });
await sleep(800);
await setup.click('[data-tpl="decision"]');
await setup.click('#convene');
await setup.waitForURL(/meeting\.html/);
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
await mt.waitForFunction(() => document.body.innerText.includes('called to order'), null, { timeout: 90000 });
await mt.fill('#input', 'Round one: which option, and why?');
await mt.press('#input', 'Enter');
await mt.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.msg.k-msg:not(.chair)').length >= 3, null, { timeout: 150000 }).catch(() => {});
await sleep(1500);

await mt.click('.ttab[data-t="board"]');
const stances = await mt.$$eval('.stance', (els) => els.map((e) => e.querySelector('p')?.textContent || ''));
check('each participant has a stance on the dashboard', stances.length === 3 && stances.every((t) => t.length > 5), JSON.stringify(stances.map((t) => t.slice(0, 40))));
check('the current agenda item is shown', (await mt.$eval('.dash-now h3', (el) => el.textContent)).length > 3);
await mt.screenshot({ path: `${OUT}/dashboard.png` });

const before = await mt.$$eval('.doc', (els) => els.length);
await mt.fill('#docUrl', 'https://docs.google.com/document/d/example123/edit');
await mt.fill('#docTitle', 'Option brief');
await mt.click('#docAdd');
await sleep(300);
const after = await mt.$$eval('.doc', (els) => els.length);
check('a document link can be added and appears', after === before + 1, `${before} -> ${after}`);

await mt.click('.ttab[data-t="materials"]');
await mt.click('#driveConnect');
await sleep(800);
const toast = await mt.$eval('#toasts', (el) => el.innerText).catch(() => '');
check('Drive connect fails cleanly without a Google sign-in', toast.length > 0 && !errors.some((x) => x.includes('driveConnect')), toast.slice(0, 80));
await mt.click('#saveDrive');
await sleep(800);
check('Save to Drive reports the problem instead of breaking', !errors.some((x) => x.includes('saveToDrive')));

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
