// Rebuild the Touchfire meeting from its minutes and pickups, resume it, and check the earlier discussion
// is on screen and that the participants' briefing carries the transcript.
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { mockHtml } from './mock.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(import.meta.dirname, '..');
const dir = (process.env.CONCLAVE_SAMPLES || './samples').replace(/\/?$/, '/'); // folder with sample minutes + pickups; tests skip when absent
const mdPath = dir + '31e5ff13-final-draft-touchfire-minutes.md';
const pjPath = dir + 'c185128f-final-draft-touchfire-pickups.json';
if (!fs.existsSync(mdPath)) { console.log('SKIP minutes file not present'); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) errors.push(label); };

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-rebuild-')), {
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
await setup.click('#recentBtn');
await setup.setInputFiles('#importFile', [mdPath, pjPath]);
await setup.waitForFunction(() => document.body.innerText.includes('Rebuilt'), null, { timeout: 15000 });
await setup.click('#recentBtn');
const row = await setup.$eval('[data-id][data-status="adjourned"] b', (el) => el.textContent).catch(() => '');
check('the rebuilt meeting appears in Recent meetings', /Touchfire/.test(row), row);
await setup.click('#recentBtn');
await setup.click('[data-resume] >> nth=0');
await setup.waitForURL(/meeting\.html.*convene=1/, { timeout: 15000 });
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
await mt.waitForFunction(() => (document.querySelector('#feed')?.innerText.match(/called to order/g) || []).length >= 2, null, { timeout: 300000 });
const feed = await mt.$eval('#feed', (el) => el.innerText);
check('the earlier discussion is on screen', feed.includes('I’ll flag the pages where a paying reader stops turning them'), '');
const claude = ctx.pages().find((p) => p.url().includes('claude.ai'));
console.log('DIAG pages:', ctx.pages().map((p) => p.url().slice(0, 40)).join(' | '));
const sent = await claude.$$eval('.user', (els) => els.map((e) => e.textContent).join('\n'));
check('the participants get the transcript in their briefing', sent.includes('earlier transcript') || sent.includes('Earlier discussion'), '');
console.log('DIAG docs:', JSON.stringify(await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).filter((x) => x.startsWith('meeting:')).sort((a, b) => (r[b].createdAt || 0) - (r[a].createdAt || 0))[0]; return { title: r[k].title, docs: (r[k].docs || []).map((d) => [d.kind, d.name, (d.text || '').length]), seatsBriefed: r[k].seats.map((x) => x.briefed) }; })));
console.log('DIAG log:', JSON.stringify(await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).filter((x) => x.startsWith('meeting:')).sort((a, b) => (r[b].createdAt || 0) - (r[a].createdAt || 0))[0]; return (r[k].diag || []).slice(-25).map((d) => [d.seat, d.event, d.to || d.why || d.message || '']); })).slice(0, 2500));
console.log('DIAG feed:', feed.slice(feed.indexOf('convened') - 20, feed.indexOf('convened') + 200).replace(/\n/g, ' | '));
console.log('DIAG seats:', JSON.stringify(await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).filter((x) => x.startsWith('meeting:')).sort((a, b) => (r[b].createdAt || 0) - (r[a].createdAt || 0))[0]; return r[k].seats.map((x) => [x.name, x.site, x.tabId, x.briefed]); })));
console.log('DIAG alldiag:', JSON.stringify(await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).filter((x) => x.startsWith('meeting:')).sort((a, b) => (r[b].createdAt || 0) - (r[a].createdAt || 0))[0]; return (r[k].diag || []).map((d) => [d.seat, d.event, d.to || d.why || '']); })).slice(0, 1500));
console.log('DIAG feed-present:', (feed.match(/\d of \d present/g) || []).join(','));
console.log('DIAG claude msgs:', sent.length, JSON.stringify(sent.slice(0, 200)), 'has-materials:', sent.includes('Meeting materials'));
console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
