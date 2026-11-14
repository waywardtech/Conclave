// Flow test: writers-room template with a facilitator, whiteboard, long-reply summaries, asset log,
// adjourn with pickup notes, and resume into a new meeting that carries the pickups.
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
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-flow-'));
const errors = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) errors.push(label); };

const ctx = await chromium.launchPersistentContext(userDir, {
  channel: 'chromium', headless: true,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  viewport: { width: 1440, height: 900 },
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
await sleep(1200);

await setup.click('[data-tpl="final-draft"]');
await setup.fill('#chairName', 'Dan');
const seatCount = await setup.$$eval('.seat', (els) => els.length);
check('template creates three seats from open tabs', seatCount === 3, `seats=${seatCount}`);
const facilitator = await setup.$eval('.seat input[data-k="facilitator"]:checked', (el) => el.closest('.seat').querySelector('.t b').textContent).catch(() => null);
check('facilitator is chosen', !!facilitator, facilitator || '');
const personaSel = await setup.$$eval('.seat select[data-k="personaId"]', (els) => els.map((e) => e.value));
check('personas applied from library', personaSel.filter(Boolean).length >= 2, JSON.stringify(personaSel));
await setup.screenshot({ path: `${OUT}/flow-setup.png`, fullPage: true });

await setup.click('#convene');
await setup.waitForURL(/meeting\.html/);
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
await mt.waitForFunction(() => document.body.innerText.includes('called to order'), null, { timeout: 90000 });

// Round 1: the facilitator writes the whiteboard
await mt.fill('#input', 'Opening: the aim is a final draft. Structure pass first.');
await mt.press('#input', 'Enter');
await mt.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.msg.k-msg:not(.chair)').length >= 3, null, { timeout: 120000 });
await mt.click('.ttab[data-t="board"]');
await sleep(500);
const board = await mt.$eval('#boardText', (el) => el.value).catch(() => '');
check('facilitator updates the whiteboard', board.includes('Item 1 open'), board.slice(0, 60));
await mt.click('.ttab[data-t="agenda"]');

// Long reply: summary arrives from the facilitator, More shows the full text
await mt.fill('#input', '@Nyx LONGTEST please give your full read of the opening chapter');
await mt.press('#input', 'Enter');
await mt.waitForSelector('.msg.k-msg .more', { timeout: 120000 });
await mt.fill('#input', '@Nyx ASSETTEST outline it');
await mt.press('#input', 'Enter');
await mt.waitForFunction(() => { const k = document.querySelector('.msg .kp'); return k && k.innerText.includes('Key points'); }, null, { timeout: 120000 }).catch(() => {});
const kp = await mt.$eval('.msg .md.summary', (el) => el.innerText).catch(() => '');
check('long reply shows key points', kp.includes('Point one'), kp.slice(0, 60).replace(/\n/g, ' | '));
await mt.screenshot({ path: `${OUT}/flow-summary.png` });
await mt.click('.msg .more');
await sleep(300);
const fullShown = await mt.$eval('.msg .more', (el) => el.textContent).catch(() => '');
check('More expands the full reply', /Hide full reply/.test(fullShown), fullShown);
await mt.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.msg.k-msg:not(.chair)').length >= 4, null, { timeout: 120000 }).catch(() => {});

// Asset log
await mt.click('.ttab[data-t="materials"]');
const assets = await mt.$$eval('.mats li b', (els) => els.map((e) => e.textContent));
check('long report is logged in the asset log', assets.length >= 1, JSON.stringify(assets.slice(0, 3)));

// Adjourn: pickup notes from each seat, then resume
await mt.click('#endBtn');
await mt.waitForFunction(() => document.body.innerText.includes('Pickup notes saved'), null, { timeout: 180000 });
const adj = await mt.$eval('#feed', (el) => el.innerText.match(/Pickup notes saved for \d+ of \d+/)?.[0] || '');
check('adjourn collects pickup notes', /for (\d+) of \1/.test(adj) && !/for 0 of/.test(adj), adj);

// Resume: open setup's Recent menu and resume this meeting
const resumed = await ctx.newPage();
resumed.on('pageerror', (e) => errors.push('resume: ' + e.message));
await resumed.goto(`chrome-extension://${extId}/setup.html`);
await resumed.waitForSelector('#recentBtn');
await resumed.click('#recentBtn');
await resumed.click('[data-resume] >> nth=0');
await resumed.waitForURL(/meeting\.html.*convene=1/, { timeout: 15000 });
await resumed.waitForFunction(() => (document.querySelector('#feed')?.innerText.match(/called to order/g) || []).length >= 2, null, { timeout: 180000 });
const title = await resumed.$eval('#mTitle', (el) => el.textContent);
check('resume creates a new meeting from the old one', /\(resumed\)/.test(title), title);
const claudeTab = ctx.pages().find((p) => p.url().includes('claude.ai'));
const sentToClaude = await claudeTab.$$eval('.user', (els) => els.map((e) => e.textContent).join('\n'));
check('resumed briefing carries the pickup note', sentToClaude.includes('Resuming from the last session') && sentToClaude.includes('Pickup:'), '');
await resumed.screenshot({ path: `${OUT}/flow-resumed.png` });

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
