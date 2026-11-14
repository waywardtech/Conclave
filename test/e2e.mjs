import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { mockHtml } from './mock.js';

const EXT = path.resolve(import.meta.dirname, '..');
const OUT = process.env.OUT || path.join(import.meta.dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-prof-'));

const ctx = await chromium.launchPersistentContext(userDir, {
  channel: 'chromium', headless: true,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  viewport: { width: 1440, height: 900 },
});
const errors = [];
for (const [host, site] of [['chatgpt.com', 'chatgpt'], ['claude.ai', 'claude'], ['gemini.google.com', 'gemini']]) {
  await ctx.route(`https://${host}/**`, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: mockHtml(site) }));
}
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
console.log('ext', extId);

for (const u of ['https://chatgpt.com/', 'https://claude.ai/new', 'https://gemini.google.com/app']) {
  const p = await ctx.newPage(); await p.goto(u);
}
const setup = await ctx.newPage();
setup.on('pageerror', (e) => errors.push('setup: ' + e.message));
setup.on('console', (m) => { if (m.type() === 'error') errors.push('setup console: ' + m.text()); });
await setup.goto(`chrome-extension://${extId}/setup.html`);
await setup.waitForSelector('.seat .seat-status.ok', { timeout: 15000 });
await sleep(1500);
console.log('seat statuses:', await setup.$$eval('.seat-status', (els) => els.map((e) => e.textContent)));
await setup.click('[data-tpl="decision"]');
await setup.fill('#chairName', 'Dan');
await setup.fill('#stallSec', '20');
await setup.fill('#docName', 'Project list');
await setup.fill('#docText', '1. Novel draft\n2. Mobile app\n3. Podcast relaunch');
await setup.click('#addText');
await setup.setInputFiles('#fileInput', { name: 'brief.txt', mimeType: 'text/plain', buffer: Buffer.from('Project brief: pick one.') });
await sleep(500);
await setup.screenshot({ path: `${OUT}/setup.png`, fullPage: true });

await setup.click('#convene');
await setup.waitForURL(/meeting\.html/);
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
await mt.waitForFunction(() => document.body.innerText.includes('called to order'), null, { timeout: 60000 });
console.log('convened. acks:', await mt.$$eval('.msg.k-ack .md', (els) => els.map((e) => e.innerText)));

await mt.fill('#input', 'Welcome all. Which project should we prioritise and why?');
await mt.press('#input', 'Enter');
await sleep(1200);
await mt.screenshot({ path: `${OUT}/meeting-live.png` });
await mt.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.msg.k-msg:not(.chair)').length >= 3, null, { timeout: 90000 });
await sleep(4000); // allow cross-talk
await mt.waitForFunction(() => !document.querySelector('.msg.live'), null, { timeout: 60000 });
console.log('replies:', await mt.$$eval('.msg.k-msg:not(.chair) .mhead b', (els) => els.map((e) => e.textContent)));

// targeted @mention -> ChatGPT replies and @mentions Claude -> Claude answers (cross-talk)
const before = await mt.$$eval('.msg.k-msg:not(.chair)', (els) => els.length);
await mt.fill('#input', '@ChatGPT can you expand on that?');
await mt.press('#input', 'Enter');
await mt.waitForFunction((n) => !document.querySelector('.msg.live') && document.querySelectorAll('.msg.k-msg:not(.chair)').length >= n + 2, before, { timeout: 90000 });
const claudeTab0 = ctx.pages().find((p) => p.url().includes('claude.ai'));
const last = await claudeTab0.$$eval('.user', (els) => els.at(-1).textContent);
console.log('cross-talk digest to Claude ends with:', last.slice(-260));
// lists should have PROPOSE items
await mt.click('.ttab[data-t="lists"]');
console.log('list items:', await mt.$$eval('.items .itx', (els) => els.map((e) => e.textContent)));

// secret vote from the list
await mt.click('[data-tovote]');
await mt.selectOption('#vVis', 'secret');
await mt.click('#startVote');
await mt.waitForSelector('#feed .vote-card [data-cvote]', { timeout: 20000 });
await mt.click('#feed .vote-card [data-cvote][data-opt="1"]');
await mt.waitForFunction(() => document.querySelector('#feed .sys.res'), null, { timeout: 60000 });
console.log('result:', await mt.$eval('#feed .sys.res', (e) => e.textContent));

// call for hands
await mt.click('.ttab[data-t="agenda"]');
await mt.click('#callHands');
await sleep(500);
await mt.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.sys.pass').length >= 2, null, { timeout: 60000 });
console.log('hands:', await mt.$$eval('.hand', (els) => els.length));
await mt.screenshot({ path: `${OUT}/meeting.png` });
await mt.click('.ttab[data-t="votes"]');
await mt.screenshot({ path: `${OUT}/meeting-votes.png` });

// what did the mock Claude tab receive?
const claudeTab = ctx.pages().find((p) => p.url().includes('claude.ai'));
const sent = await claudeTab.$$eval('.user', (els) => els.map((e) => e.textContent.slice(0, 160)));
console.log('claude received', sent.length, 'messages; first:', sent[0]);
// ---- stall recovery: Gemini hangs, chair clicks Retry ----
const n0 = await mt.$$eval('.msg.k-msg:not(.chair)', (els) => els.length);
await mt.fill('#input', '@Gemini STALLTEST please respond');
await mt.press('#input', 'Enter');
await mt.waitForSelector('.seat.st-stalled [data-rc="retry"]', { timeout: 60000 });
console.log('stalled card text:', await mt.$eval('.seat.st-stalled .stx', (e) => e.textContent));
console.log('live bubble stall bar:', !!(await mt.$('.msg.live.stalled .stall-bar')));
await mt.screenshot({ path: `${OUT}/stalled.png` });
await mt.click('.seat.st-stalled [data-rc="retry"]');
await mt.waitForFunction((n) => document.querySelectorAll('.msg.k-msg:not(.chair)').length > n && !document.querySelector('.seat.st-stalled'), n0, { timeout: 60000 });
console.log('after retry, last speaker:', await mt.$$eval('.msg.k-msg:not(.chair) .mhead b', (els) => els.at(-1)?.textContent));

// ---- stall + Skip on Claude ----
await mt.fill('#input', '@Claude STALLTEST over to you');
await mt.press('#input', 'Enter');
await mt.waitForSelector('.seat.st-stalled [data-rc="skip"]', { timeout: 120000 });
console.log('claude stall reason:', await mt.$eval('.seat.st-stalled .stx', (e) => e.textContent));
await mt.click('.seat.st-stalled [data-rc="skip"]');
await mt.waitForFunction(() => document.body.innerText.includes("turn was skipped"), null, { timeout: 15000 });
console.log('skip ok; Claude status:', await mt.$eval('.seat.st-idle .stx', (e) => e.textContent).catch(() => '?'));

// ---- manual refresh on an idle seat ----
await mt.hover('.seat >> nth=0');
await mt.click('.seat >> nth=0 >> [data-act="refresh"]');
await mt.waitForFunction(() => document.body.innerText.includes('connected and ready'), null, { timeout: 20000 });
console.log('manual refresh ok');
console.log('ERRORS:', errors.length ? errors : 'none');
await ctx.close();
