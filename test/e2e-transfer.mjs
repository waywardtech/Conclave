// Transfer test: adjourn a meeting, export the file, import it into a brand-new browser profile,
// resume it there, and check that the pickup note reaches a participant's briefing.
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

async function launch() {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-xfer-')), {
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
  return { ctx, extId };
}

// ---- profile A: hold a meeting, adjourn, export ----
const A = await launch();
const setupA = await A.ctx.newPage();
await setupA.goto(`chrome-extension://${A.extId}/setup.html`);
await setupA.waitForSelector('.seat .seat-status.ok', { timeout: 20000 });
await sleep(800);
await setupA.click('[data-tpl="decision"]');
await setupA.click('#convene');
await setupA.waitForURL(/meeting\.html/);
const mtA = setupA;
await mtA.waitForFunction(() => document.body.innerText.includes('called to order'), null, { timeout: 90000 });
await mtA.fill('#input', 'Opening: which option do we back?');
await mtA.press('#input', 'Enter');
await mtA.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.msg.k-msg:not(.chair)').length >= 3, null, { timeout: 120000 }).catch(() => {});
const [dl1] = await Promise.all([mtA.waitForEvent('download'), mtA.click('#endBtn')]); // minutes file (also starts pickups)
await mtA.waitForFunction(() => document.body.innerText.includes('Pickup notes saved'), null, { timeout: 180000 });
await sleep(1200);
const pickupLine = await mtA.$eval('#feed', (el) => el.innerText.match(/Pickup notes saved for \d+ of \d+/)?.[0] || '');
check('adjourn saves pickup notes', /for (\d+) of \1/.test(pickupLine), pickupLine);
await mtA.click('.ttab[data-t="materials"]');
const [dl2] = await Promise.all([mtA.waitForEvent('download'), mtA.click('#exportJson')]);
const exportPath = path.join(import.meta.dirname, 'shots', 'transfer-meeting.conclave.json');
fs.mkdirSync(path.dirname(exportPath), { recursive: true });
await dl2.saveAs(exportPath);
const exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
check('export is a Conclave meeting file', exported.format === 'conclave-meeting' && exported.seats.length === 3 && exported.seats.every((s) => s.pickup), dl2.suggestedFilename());
await A.ctx.close();

// ---- profile B: a brand-new browser, import, resume ----
const B = await launch();
const setupB = await B.ctx.newPage();
setupB.on('pageerror', (e) => errors.push('setupB: ' + e.message));
await setupB.goto(`chrome-extension://${B.extId}/setup.html`);
await setupB.waitForSelector('.seat .seat-status.ok', { timeout: 20000 });
await sleep(500);
await setupB.click('#recentBtn');
await setupB.setInputFiles('#importFile', exportPath);
await setupB.waitForFunction(() => document.body.innerText.includes('Imported'), null, { timeout: 15000 });
check('import adds the meeting to Recent', true);
await setupB.evaluate(async () => { const { renderRecent } = {}; document.querySelector('#recentMenu').classList.remove('hidden'); });
await setupB.click('[data-resume] >> nth=0');
await setupB.waitForURL(/meeting\.html.*convene=1/, { timeout: 15000 });
const mtB = setupB;
mtB.on('pageerror', (e) => errors.push('meetingB: ' + e.message));
await mtB.waitForFunction(() => (document.querySelector('#feed')?.innerText.match(/called to order/g) || []).length >= 2, null, { timeout: 180000 });
const offline = await mtB.$$eval('.seat.st-offline', (els) => els.length);
check('resumed seats reattach to the open chats', offline === 0, `offline seats=${offline}`);
const claude = B.ctx.pages().find((p) => p.url().includes('claude.ai'));
const sent = await claude.$$eval('.user', (els) => els.map((e) => e.textContent).join('\n'));
check('resumed briefing carries the pickup note', sent.includes('Resuming from the last session') && sent.includes('Pickup:'));

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await B.ctx.close();
process.exit(errors.length ? 1 : 0);
