// Stuck-stop-button test: ChatGPT's reply finishes but the page keeps showing "generating".
// Conclave must accept the reply after the settle window, and the diagnostics export must record it.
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

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-diag-')), {
  channel: 'chromium', headless: true, acceptDownloads: true,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 900 },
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

const before = await mt.$$eval('.msg.k-msg:not(.chair)', (els) => els.length);
await mt.fill('#input', '@ChatGPT STUCKTEST give one line on the choice');
await mt.press('#input', 'Enter');
const t0 = Date.now();
await mt.evaluate(() => { window.__t0 = new Date().toISOString(); });
for (let i = 0; i < 150; i++) {
  const done = await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).find((x) => x.startsWith('meeting:')); return (r[k].diag || []).some((d) => d.seat === 'ChatGPT' && (d.event === 'reply-complete' || d.event === 'stall') && d.t > window.__t0); });
  if (done) break;
  await sleep(1000);
}
await sleep(1500);
const took = Math.round((Date.now() - t0) / 1000);
const chatgptText = await mt.$$eval('.msg.k-msg:not(.chair)', (els) => els.filter((e) => e.querySelector('.mhead b')?.textContent === 'ChatGPT').map((e) => e.querySelector('.md')?.innerText || '').slice(-1)[0] || '');
check('the stuck ChatGPT reply is accepted and posted', chatgptText.length > 10, `took ${took}s`);
const stuckSeat = await mt.$$eval('.seat.st-stalled .seat-row b', (els) => els.map((e) => e.textContent));
check('the seat is not left stalled', !stuckSeat.includes('ChatGPT'), JSON.stringify(stuckSeat));

console.log('DIAG text:', JSON.stringify(chatgptText.slice(0, 120)));
const diag = await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).find((x) => x.startsWith('meeting:')); return r[k].diag || []; });
console.log('DIAG events:', JSON.stringify(diag.map((d) => [d.seat, d.event, d.to || d.why || ''])));
check('diagnostics record the forced completion', diag.some((d) => d.event === 'reply-forced' && d.seat === 'ChatGPT'), `${diag.length} log entries`);
check('diagnostics record status changes', diag.some((d) => d.event === 'status'));

// export diagnostics and read the file back
const [dl] = await Promise.all([mt.waitForEvent('download'), mt.click('.ttab[data-t="materials"]').then(() => mt.click('#exportDiag'))]);
const file = await dl.path();
const bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
check('diagnostics export downloads as JSON', !!bundle.log && Array.isArray(bundle.seats) && bundle.seats.length === 3, dl.suggestedFilename());
check('export includes per-seat page snapshot', bundle.seats.some((s) => s.lastPageSnapshot && s.lastPageSnapshot.textLen > 0));

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
