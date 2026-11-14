// Tiled stage test: one tile per participant, the floor-holder enlarged, stance lines for the rest,
// and "Open full reply" returns to the chat at that message.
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

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-tiles-')), {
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
await sleep(1000);

await mt.click('#viewBtn');
await sleep(300);
check('tiled view shows one tile per participant', (await mt.$$eval('#tiles .tile', (els) => els.length)) === 3);
check('the feed is hidden while tiles are shown', !(await mt.isVisible('#feed')));
check('one floor tile is enlarged', (await mt.$$eval('#tiles .tile.floor', (els) => els.length)) === 1);
const others = await mt.$$eval('#tiles .tile:not(.floor) .stance-line', (els) => els.map((e) => e.textContent));
check('the others show their stance', others.length === 2 && others.every((t) => t.length > 5), JSON.stringify(others.map((t) => t.slice(0, 40))));
await mt.screenshot({ path: `${OUT}/tiles.png` });

// read a reply aloud in tile mode: the floor tile follows the words
await mt.click('#tiles [data-tile-more] >> nth=0');
await sleep(400);
check('"Open full reply" returns to the chat', await mt.isVisible('#feed'));
await mt.click('#viewBtn');
await sleep(200);
check('switching back to tiles works', (await mt.$$eval('#tiles .tile', (els) => els.length)) === 3);

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
