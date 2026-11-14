// Large attachments: two 6 MB files. The first goes to every chat, the second is skipped with a notice,
// and every participant must still be briefed (one at a time, not all at once).
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { mockHtml } from './mock.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(import.meta.dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) errors.push(label); };

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-big-')), {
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
const big = Buffer.alloc(6 * 1024 * 1024, 7);
await setup.setInputFiles('#fileInput', [{ name: 'draft-a.pdf', mimeType: 'application/pdf', buffer: big }, { name: 'draft-b.pdf', mimeType: 'application/pdf', buffer: big }]);
await sleep(1500);
await setup.click('#convene');
await setup.waitForURL(/meeting\.html/);
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
await mt.waitForFunction(() => document.body.innerText.includes('called to order'), null, { timeout: 240000 });
const feed = await mt.$eval('#feed', (el) => el.innerText);
check('all three participants are present after convene', /3 of 3 present/.test(feed), feed.match(/\d of \d present/)?.[0] || '');
check('the second file is skipped with a notice', /Too large to attach/.test(feed) && /draft-b\.pdf/.test(feed));
await sleep(1200); // saves are debounced
const seatsBriefed = await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).find((x) => x.startsWith('meeting:')); return r[k].seats.map((s) => !!s.briefed); });
check('each seat is marked briefed', seatsBriefed.every(Boolean), JSON.stringify(seatsBriefed));

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
