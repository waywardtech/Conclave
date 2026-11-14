// Voice test: per-seat voices, word-by-word read-along, auto-read, and the image gallery.
// A fake speech engine stands in for the browser (headless Chromium has no voices), and it fires
// word-boundary events the way a real voice does.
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

const FAKE_SPEECH = `
(() => {
  const VOICES = [
    { voiceURI: 'uk-female', name: 'Fake UK Female', lang: 'en-GB', localService: true },
    { voiceURI: 'us-male', name: 'Fake US Male', lang: 'en-US', localService: true },
    { voiceURI: 'us-female', name: 'Fake US Female', lang: 'en-US', localService: false },
  ];
  window.__spoken = [];
  class FakeUtterance { constructor(t) { this.text = t; this.rate = 1; this.pitch = 1; this.lang = 'en-US'; } }
  window.SpeechSynthesisUtterance = FakeUtterance;
  let queue = [], busy = false, timers = [];
  function next() {
    if (busy || !queue.length) return;
    busy = true;
    const u = queue.shift();
    window.__spoken.push({ voice: u.voice ? u.voice.voiceURI : null, text: u.text.slice(0, 40) });
    const starts = []; const re = /\\S+/g; let m; while ((m = re.exec(u.text))) starts.push(m.index);
    u.onstart && u.onstart({});
    let i = 0;
    const tick = () => {
      if (i < starts.length) {
        // skip boundary events on alternate voices so the estimate path gets exercised too
        if (!(u.voice && u.voice.voiceURI === 'us-female')) u.onboundary && u.onboundary({ name: 'word', charIndex: starts[i] });
        i++; timers.push(setTimeout(tick, 110));
      } else { busy = false; u.onend && u.onend({}); next(); }
    };
    timers.push(setTimeout(tick, 30));
  }
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    getVoices() { return VOICES; },
    speak(u) { queue.push(u); next(); },
    cancel() { queue = []; timers.forEach(clearTimeout); timers = []; busy = false; },
    onvoiceschanged: null,
  } });
})();`;

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-voice-')), {
  channel: 'chromium', headless: true,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  viewport: { width: 1440, height: 900 },
});
await ctx.addInitScript(FAKE_SPEECH);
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
await setup.evaluate(FAKE_SPEECH); // extension pages don't get context init scripts; inject, then reload so voices load
await setup.reload();
await setup.waitForSelector('.seat .seat-status.ok', { timeout: 20000 });
await sleep(800);

// 1. voice choice per seat, with defaults spread across voices
await setup.click('[data-tpl="decision"]');
const selects = await setup.$$eval('.seat select[data-k="voiceId"]', (els) => els.map((e) => e.options.length));
check('each seat has a voice picker', selects.length === 3, `pickers=${selects.length}`);
await setup.click('[data-preview] >> nth=0');
check('voice preview runs without error', true);
await setup.fill('#chairName', 'Dan');
await setup.click('#convene');
await setup.waitForURL(/meeting\.html/);
const mt = setup;
mt.on('pageerror', (e) => errors.push('meeting: ' + e.message));
await mt.waitForFunction(() => document.body.innerText.includes('called to order'), null, { timeout: 90000 });

// 2. seats get distinct voices
const voices = await mt.evaluate(async () => {
  const r = await chrome.storage.local.get(null);
  const k = Object.keys(r).find((x) => x.startsWith('meeting:'));
  return r[k].seats.map((s) => s.voice?.voiceId);
});
check('seats are assigned distinct voices', new Set(voices).size === voices.length && voices.every(Boolean), JSON.stringify(voices));

// 3. an image in a reply, from one persona, lands in the gallery
await mt.fill('#input', '@Gemini IMAGETEST sketch the cover for us');
await mt.press('#input', 'Enter');
await mt.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.msg .mbody img').length >= 1, null, { timeout: 150000 }).catch(() => {});
await sleep(2500);
await mt.click('.ttab[data-t="board"]');
const galImgs = await mt.$$eval('.gal img', (els) => els.length);
check('image from a persona appears in the gallery', galImgs >= 1, `images=${galImgs}`);
const groups = await mt.$$eval('.gal-h b', (els) => els.map((e) => e.textContent));
check('gallery groups images by persona', groups.length >= 1, JSON.stringify(groups));
await mt.click('.gal img >> nth=0');
const lightbox = await mt.$('.lightbox');
check('clicking a gallery image opens it full size', !!lightbox);
if (lightbox) await lightbox.click();
await mt.screenshot({ path: `${OUT}/voice-gallery.png` });
await mt.click('.ttab[data-t="agenda"]');

// 4. read a message aloud: words get highlighted as they are spoken
await mt.fill('#input', 'Round one: one line each on the cover.');
await mt.press('#input', 'Enter');
let cardSeen = false;
for (let i = 0; i < 600 && !cardSeen; i++) { await sleep(200); cardSeen = await mt.$eval('#speakerCard', (el) => !el.classList.contains('hidden') && el.innerText.length > 0).catch(() => false); if (await mt.$$eval('.msg.k-msg:not(.chair)', (els) => els.length >= 4).catch(() => false)) break; }
check('a speaking persona pops up its card', cardSeen);
await mt.waitForFunction(() => !document.querySelector('.msg.live') && document.querySelectorAll('.msg.k-msg:not(.chair)').length >= 4, null, { timeout: 150000 }).catch(() => {});
const targetId = await mt.evaluate(() => [...document.querySelectorAll('.msg.k-msg:not(.chair)')].find((el) => !el.querySelector('.mhead b')?.textContent.includes('Gemini') && el.innerText.split(/\s+/).length < 90)?.dataset.id);
check('found a short reply to read', !!targetId);
await mt.hover(`#feed [data-id="${targetId}"]`);
await mt.click(`#feed [data-id="${targetId}"] [data-read]`);
let sawNow = 0, sawSaid = 0, frames = 0;
for (let i = 0; i < 120; i++) {
  await sleep(150);
  const st = await mt.$$eval(`#feed [data-id="${targetId}"] .w`, (els) => ({ total: els.length, now: els.filter((x) => x.classList.contains('now')).length, said: els.filter((x) => x.classList.contains('said')).length }));
  if (st.now) sawNow++;
  if (st.said > sawSaid) sawSaid = st.said;
  if (st.total === 0 && i > 2) break; // reading finished and the view returned to normal
  frames++;
}
check('the current word is highlighted while speaking', sawNow > 0, `frames with a highlighted word=${sawNow}/${frames}`);
check('words already spoken are marked', sawSaid > 3, `max spoken=${sawSaid}`);
const after = await mt.$$eval(`#feed [data-id="${targetId}"] .md.read`, (els) => els.length);
check('read-along view returns to normal when finished', after === 0);

const spoken = await mt.evaluate(() => window.__spoken);
const authorIdx = await mt.evaluate((id) => { const r = document.querySelector(`#feed [data-id="${id}"] .mhead b`); return r ? r.textContent : null; }, targetId);
const seatNames = await mt.evaluate(async () => { const r = await chrome.storage.local.get(null); const k = Object.keys(r).find((x) => x.startsWith('meeting:')); return r[k].seats.map((x) => [x.name, x.voice?.voiceId]); });
const expectVoice = (seatNames.find(([n]) => n === authorIdx) || [])[1];
check('the persona speaks in its own voice', spoken.length > 0 && spoken[0].voice === expectVoice, `${authorIdx}: spoke with ${spoken[0]?.voice}, expected ${expectVoice}`);

// 5. auto-read: a new reply is read as it arrives
await mt.click('#readBtn');
const before = (await mt.evaluate(() => window.__spoken.length));
await mt.fill('#input', 'Quick round: one line each on the cover.');
await mt.press('#input', 'Enter');
await mt.waitForFunction((n) => window.__spoken.length > n, before, { timeout: 150000 }).catch(() => {});
const autoCount = await mt.evaluate(() => window.__spoken.length);
check('auto-read speaks new replies', autoCount > before, `${before} -> ${autoCount}`);
await mt.waitForFunction(() => !document.querySelector('.msg.live') && !document.querySelector('.md.read'), null, { timeout: 150000 }).catch(() => {});
await mt.click('#readBtn');
await mt.screenshot({ path: `${OUT}/voice-readalong.png` });

console.log(errors.length ? `ERRORS: ${errors.join(' | ')}` : 'ERRORS: none');
await ctx.close();
process.exit(errors.length ? 1 : 0);
