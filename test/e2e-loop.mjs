// Loop circuit breaker: two participants bounce the same reply back and forth.
// With an exchange cap of 10, the loop must stop at the first repeated reply, not run to the cap.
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

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-loop-')), {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 900 },
});
ctx.on('dialog', (d) => d.accept());
for (const [host, site] of [['chatgpt.com', 'chatgpt'], ['claude.ai', 'claude'], ['gemini.google.com', 'gemini']]) {
  await ctx.route(`https://${host}/**`, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: mockHtml(site) }));
}
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const gpt = await ctx.newPage(); await gpt.goto('https://chatgpt.com/');
const claude = await ctx.newPage(); await claude.goto('https://claude.ai/new');
await (await ctx.newPage()).goto('https://gemini.google.com/app');

const setup = await ctx.newPage();
setup.on('pageerror', (e) => errors.push('setup: ' + e.message));
await setup.goto(`chrome-extension://${extId}/setup.html`);
await setup.waitForSelector('.seat .seat-status.ok', { timeout: 20000 });
await sleep(500);
await setup.click('[data-tpl="decision"]');
await setup.fill('#crossCap', '10');
await setup.click('#convene');
await setup.waitForURL(/meeting\.html/);
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
await mt.waitForFunction(() => /of \d present/.test(document.querySelector('#feed')?.innerText || ''), null, { timeout: 120000 });

// from now on ChatGPT and Claude give the same reply every time, each calling on the other
await gpt.evaluate(() => { window.__loop = 'Claude'; });
await claude.evaluate(() => { window.__loop = 'ChatGPT'; });
await mt.fill('#input', '@ChatGPT open the discussion');
await mt.press('#input', 'Enter');
await mt.waitForFunction(() => /repeated its previous reply/.test(document.querySelector('#feed')?.innerText || ''), null, { timeout: 180000 }).catch(() => {});
await sleep(8000); // would more turns follow?
await mt.waitForFunction(() => !document.querySelector('.msg.live'), null, { timeout: 60000 }).catch(() => {});
const feed = await mt.$eval('#feed', (el) => el.innerText);
const loops = (feed.match(/as I said before/g) || []).length;
check('the room says the loop was stopped', /repeated its previous reply/.test(feed));
check('the loop stops at the first repeat, not at the cap of 10', loops >= 2 && loops <= 4, `${loops} looping replies`);
const diag = await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).filter((x) => x.startsWith('meeting:'))[0]; return (r[k].diag || []).map((d) => d.event); });
check('the breaker is recorded in diagnostics', diag.includes('loop-breaker'));
// recovery: the next prompt tells the seat it repeated itself, and a normal reply ends the repeat state
await gpt.evaluate(() => { window.__loop = null; });
await claude.evaluate(() => { window.__loop = null; });
await mt.fill('#input', '@ChatGPT give a new point please');
await mt.press('#input', 'Enter');
await mt.waitForFunction(() => /here is my take/.test([...document.querySelectorAll('.msg.k-msg:not(.chair) .md')].at(-1)?.innerText || ''), null, { timeout: 120000 }).catch(() => {});
const sent = await gpt.$$eval('.user', (els) => els.at(-1)?.textContent || '');
check('the looping seat is told to say something new', /repeated your previous one word for word/.test(sent));
check('the seat recovers with a normal reply', /here is my take/.test(await mt.$$eval('.msg.k-msg:not(.chair) .md', (els) => els.at(-1)?.innerText || '')));

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
