// Drive backup, failure path: Drive is marked connected but the Google sign-in can't be used here.
// The meeting must keep working, the failure must be recorded, and restore must say so without breaking.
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

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-dbk-')), {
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
await sleep(500);
await setup.evaluate(() => chrome.storage.local.set({ prefs: { driveConnected: true } }));
await setup.click('#recentBtn');
await setup.click('[data-restore]');
await setup.waitForFunction(() => /Drive|Nothing new|Connect/.test(document.querySelector('#toasts')?.innerText || ''), null, { timeout: 15000 });
check('restore explains the Drive problem instead of failing silently', /Connect Google Drive first|could not be read|Drive/.test(await setup.$eval('#toasts', (el) => el.innerText)));

await setup.click('[data-tpl="decision"]');
await setup.click('#convene');
await setup.waitForURL(/meeting\.html/);
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
await mt.waitForFunction(() => document.body.innerText.includes('called to order'), null, { timeout: 90000 });
await mt.fill('#input', 'Round one: which option?');
await mt.press('#input', 'Enter');
await mt.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.msg.k-msg:not(.chair)').length >= 3, null, { timeout: 150000 }).catch(() => {});
check('the meeting still runs with Drive failing', (await mt.$$eval('.msg.k-msg:not(.chair)', (els) => els.length)) >= 3);
await sleep(35000);
const diag = await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).filter((x) => x.startsWith('meeting:')).sort((a, b) => (r[b].createdAt || 0) - (r[a].createdAt || 0))[0]; return (r[k].diag || []).map((d) => d.event); });
check('the backup failure is recorded for the chair', diag.includes('drive-backup-error'), `${diag.filter((x) => /drive/.test(x)).length} drive entries`);

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
