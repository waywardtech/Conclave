// Stall guardrails: one participant's chat is stuck "generating" forever during convene.
// Convene must finish in bounded time, the stuck seat must end in a recorded error with Retry,
// the other participants must still be briefed, and the meeting must keep working afterwards.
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

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-hang-')), {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], viewport: { width: 1440, height: 900 },
});
ctx.on('dialog', (d) => d.accept());
for (const [host, site] of [['chatgpt.com', 'chatgpt'], ['claude.ai', 'claude'], ['gemini.google.com', 'gemini']]) {
  await ctx.route(`https://${host}/**`, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: mockHtml(site) }));
}
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const geminiPage = await ctx.newPage();
await geminiPage.goto('https://gemini.google.com/app');
await (await ctx.newPage()).goto('https://chatgpt.com/');
await (await ctx.newPage()).goto('https://claude.ai/new');

const setup = await ctx.newPage();
setup.on('pageerror', (e) => errors.push('setup: ' + e.message));
await setup.goto(`chrome-extension://${extId}/setup.html`);
await setup.waitForSelector('.seat .seat-status.ok', { timeout: 20000 });
await sleep(500);
// a send is abandoned after 12s of "generating" (test tuning; production default is 60s)
await setup.evaluate(() => chrome.storage.local.set({ prefs: { tuning: { busyLimitMs: 12000, replyLimitMs: 15000 } } }));
await setup.reload();
await setup.waitForSelector('.seat .seat-status.ok', { timeout: 20000 });
await setup.click('[data-tpl="decision"]');
// Gemini's chat hangs from now on
await geminiPage.evaluate(() => { window.__hang = true; });
const t0 = Date.now();
await setup.click('#convene');
await setup.waitForURL(/meeting\.html/);
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
try {
  await mt.waitForFunction(() => /of \d present/.test(document.querySelector('#feed')?.innerText || ''), null, { timeout: 240000 });
} catch (e) {
  console.log('DIAG activity:', await mt.$eval('#activity', (el) => el.innerText).catch(() => ''));
  console.log('DIAG seats:', JSON.stringify(await mt.$$eval('.seat', (els) => els.map((e) => e.innerText.replace(/\n/g, ' | ').slice(0, 160)))));
  console.log('DIAG storage:', JSON.stringify(await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).filter((x) => x.startsWith('meeting:')).sort((a, b) => (r[b].createdAt || 0) - (r[a].createdAt || 0))[0]; return (r[k].diag || []).slice(-20).map((d) => [d.seat, d.event, d.to || d.why || d.reason || '']); })));
  throw e;
}
const took = Math.round((Date.now() - t0) / 1000);
check('convene finishes in bounded time despite a stuck chat', took < 200, `${took}s`);
const feed = await mt.$eval('#feed', (el) => el.innerText);
check('the room reports two of three present', /2 of 3 present/.test(feed), feed.match(/\d of \d present/)?.[0] || '');
await sleep(1200); // saves are debounced
const state = await mt.evaluate(async () => {
  const r = await chrome.storage.local.get(null);
  const k = Object.keys(r).filter((x) => x.startsWith('meeting:')).sort((a, b) => (r[b].createdAt || 0) - (r[a].createdAt || 0))[0];
  return { seats: r[k].seats.map((s) => [s.name, !!s.briefed]), diag: (r[k].diag || []).map((d) => d.event) };
});
const briefed = Object.fromEntries(state.seats);
check('the two healthy participants are briefed', briefed.ChatGPT === true && briefed.Claude === true, JSON.stringify(state.seats));
check('the stuck participant is not briefed', briefed.Gemini === false);
check('the abandonment is recorded', state.diag.some((x) => /abandoned/.test(x)), state.diag.filter((x) => /abandon/.test(x)).join(','));
const errCards = await mt.$$eval('.seat.st-error', (els) => els.map((e) => e.innerText));
check('the stuck card shows an error with Retry, not a silent wait', errCards.some((t) => /Gave up|abandoned|Retry/.test(t)), (errCards[0] || '').slice(0, 80));
// the meeting still works afterwards
await mt.fill('#input', '@ChatGPT one line: are we still on track?');
await mt.press('#input', 'Enter');
await mt.waitForFunction(() => document.querySelectorAll('.msg.k-msg:not(.chair)').length >= 1, null, { timeout: 120000 }).catch(() => {});
check('the meeting keeps working after the stall', (await mt.$$eval('.msg.k-msg:not(.chair)', (els) => els.length)) >= 1);

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
