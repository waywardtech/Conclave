// iPad and iPhone: pairing over the home network, and layouts that follow Apple's HIG.
// Emulates iPhone 15 Pro and iPad Pro 11 (portrait and landscape) in Chromium with touch.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetch } from './fetch.mjs';

const here = import.meta.dirname;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave2-ios-'));
const fails = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) fails.push(label); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4500 + Math.floor(Math.random() * 80);
const RPORT = PORT + 2;
const LAN = 'conclave.local';

const bins = {};
for (const kind of ['claude', 'codex', 'gemini']) {
  const f = path.join(tmp, `fake-${kind}`);
  fs.writeFileSync(f, `#!/bin/sh\nFAKE_KIND=${kind} exec "${process.execPath}" "${path.join(here, 'fake-ai.mjs')}" "$@"\n`);
  fs.chmodSync(f, 0o755);
  bins[kind] = f;
}
const cfgFile = path.join(tmp, 'config.json');
fs.writeFileSync(cfgFile, JSON.stringify({ timeoutSec: 30, providers: Object.fromEntries(Object.entries(bins).map(([k, v]) => [k, { bin: v }])) }));
const server = spawn(process.execPath, [path.join(here, '..', 'server.mjs')], {
  env: { ...process.env, CONCLAVE_CONFIG: cfgFile, CONCLAVE_DATA: path.join(tmp, 'data'), CONCLAVE_PORT: String(PORT), CONCLAVE_LAN_HOST: LAN }, stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
server.stdout.on('data', (d) => { out += d; });
server.stderr.on('data', (d) => { out += d; });
for (let i = 0; i < 50 && !out.includes(' is running: '); i++) await sleep(100);

// raw request to the network listener with any Host header
const raw = (pathname, { host = `${LAN}:${RPORT}`, method = 'GET', cookie, headers = {}, body } = {}) => new Promise((resolve) => {
  const req = http.request({ host: '127.0.0.1', port: RPORT, path: pathname, method, headers: { host, ...(cookie ? { cookie } : {}), ...headers } }, (res) => {
    let data = ''; res.on('data', (c) => { data += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
  });
  req.on('error', () => resolve({ status: 0 }));
  if (body) req.write(body);
  req.end();
});

const pw = createRequire(import.meta.url)('playwright');
const browser = await pw.chromium.launch({ args: [`--host-resolver-rules=MAP ${LAN} 127.0.0.1`] });
const pageErrors = [];

async function layoutChecks(page, label) {
  const r = await page.evaluate(() => {
    const vw = window.innerWidth;
    const over = [...document.querySelectorAll('body *')].filter((el) => {
      const b = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      if (!b.width || cs.visibility === 'hidden' || cs.display === 'none') return false;
      // ignore things inside a horizontal scroller (carousels, mention chips, status bar) and off-canvas panels
      if (cs.transform !== 'none') return false; // an off-canvas panel waiting to slide in
      for (let p = el.parentElement; p; p = p.parentElement) { if (p.matches('.cards, .mentions, .statusbar, .fs-list, pre, .gallery > .chips')) return false; if (getComputedStyle(p).transform !== 'none') return false; }
      return b.right > vw + 1;
    }).map((el) => el.tagName + '.' + el.className).slice(0, 5);
    const visible = (el) => { const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return b.width > 0 && b.height > 0 && cs.visibility !== 'hidden' && b.bottom > 0 && b.top < window.innerHeight; };
    const small = [...document.querySelectorAll('button, select, input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea')].filter(visible)
      .filter((el) => !el.closest('.mtools') && !el.classList.contains('more')).filter((el) => el.getBoundingClientRect().height < 43.5).map((el) => `${el.tagName}#${el.id || el.className || el.textContent.trim().slice(0, 12)}:${Math.round(el.getBoundingClientRect().height)}`);
    const tiny = [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), select, textarea')].filter(visible).filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.id || el.className);
    if ([document.scrollingElement, document.getElementById('app')].some((el) => el && el.scrollWidth > el.clientWidth + 1)) over.unshift('page scrolls sideways');
    return { over, small: small.slice(0, 6), smallCount: small.length, tiny: tiny.slice(0, 5) };
  });
  check(`${label}: nothing spills off the side of the screen`, r.over.length === 0, r.over.join(', '));
  check(`${label}: touch targets are at least 44pt`, r.smallCount === 0, r.small.join(', '));
  check(`${label}: text fields are 16px so iOS does not zoom`, r.tiny.length === 0, r.tiny.join(', '));
}

try {
  // ---- desktop: turn on iPad/iPhone access and show the pairing code
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  desk.on('pageerror', (e) => pageErrors.push('desk: ' + e.message));
  desk.on('dialog', (d) => d.accept());
  await desk.goto(`http://localhost:${PORT}/`);
  await desk.waitForSelector('#remoteOn');
  check('the PC shows a "Use on iPad and iPhone" card', !!(await desk.$('#pairCard')));
  await desk.click('#remoteOn');
  await desk.waitForSelector('.pair-qr img');
  const pairUrl = await desk.$eval('#pairCard .pair p', (e) => e.textContent.trim());
  check('turning it on shows a QR code with a pairing link', pairUrl.startsWith(`http://${LAN}:${RPORT}/pair?key=`), pairUrl.replace(/key=.*/, 'key=…'));
  const head = await (await fetch(`http://localhost:${PORT}/`, { headers: { host: `localhost:${PORT}` } })).text();
  check('the page is set up as a home-screen web app', /viewport-fit=cover/.test(head) && /apple-mobile-web-app-capable/.test(head) && /apple-touch-icon/.test(head) && /manifest\.webmanifest/.test(head));
  const icon = await fetch(`http://localhost:${PORT}/icons/apple-touch-icon.png`);
  const mf = await (await fetch(`http://localhost:${PORT}/manifest.webmanifest`)).json();
  check('the home-screen icon and manifest are served', icon.status === 200 && mf.display === 'standalone' && mf.icons.length >= 2);

  // ---- network listener security
  const key = pairUrl.split('key=')[1];
  check('an unpaired device gets the pairing page, not the app', (await raw('/')).status === 401 && /Pair this device/.test((await raw('/')).body));
  check('an unpaired device cannot use the API', (await raw('/api/state')).status === 401);
  check('a wrong pairing key is refused', (await raw('/pair?key=wrong')).status === 401);
  check('another host name is refused (DNS rebinding)', (await raw('/', { host: `evil.example:${RPORT}` })).status === 403);
  const paired = await raw(`/pair?key=${key}`);
  const cookie = (paired.headers['set-cookie'] || [''])[0].split(';')[0];
  check('pairing sets a private, same-site cookie', paired.status === 303 && /HttpOnly/.test(paired.headers['set-cookie'][0]) && /SameSite=Strict/.test(paired.headers['set-cookie'][0]));
  check('a paired device can use the app', (await raw('/api/state', { cookie })).status === 200);
  const st = JSON.parse((await raw('/api/state', { cookie })).body);
  check('the pairing key is never sent to devices', !JSON.stringify(st).includes(key));
  check('a paired device cannot change remote access', (await raw('/api/remote', { cookie, method: 'POST', headers: { 'x-conclave': '1', 'content-type': 'application/json' }, body: '{"on":false}' })).status === 403);
  check('a paired device still needs the room header (no cross-site posts)', (await raw('/api/meetings', { cookie, method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 403);

  // ---- iPhone
  const phoneCtx = await browser.newContext({ ...pw.devices['iPhone 15 Pro'], colorScheme: 'light' });
  const phone = await phoneCtx.newPage();
  phone.on('pageerror', (e) => pageErrors.push('phone: ' + e.message));
  phone.on('dialog', (d) => d.accept());
  await phone.goto(pairUrl);
  await phone.waitForSelector('.scard');
  check('iPhone: scanning the code opens the app', phone.url() === `http://${LAN}:${RPORT}/`);
  check('iPhone: the pairing card is hidden on devices', !(await phone.$('#pairCard')));
  await phone.screenshot({ path: path.join(tmp, 'iphone-home.png') });
  await layoutChecks(phone, 'iPhone home');
  const carousel = await phone.$eval('.cards', (el) => getComputedStyle(el).overflowX);
  check('iPhone: formats scroll sideways as cards', carousel === 'auto');
  await phone.click('[data-style="hack-game"]');
  await phone.fill('#chairName', 'Dan');
  await phone.fill('#autoRounds', '1'); // these checks count one round of replies
  await phone.click('#convene');
  await phone.waitForURL(/#\/m\//);
  await phone.waitForFunction(() => /4 of 4 present/.test(document.querySelector('#feed')?.innerText || ''), null, { timeout: 40000 });
  check('iPhone: the room opens on the chat tab with a tab bar', await phone.$eval('.room', (e) => e.dataset.pane) === 'chat' && await phone.$eval('#tabbar', (e) => getComputedStyle(e).display) === 'flex');
  check('iPhone: one pane at a time', await phone.$eval('#seats', (e) => getComputedStyle(e).display) === 'none');
  const tb = await phone.$eval('#tabbar', (e) => { const b = e.getBoundingClientRect(); return { bottom: Math.round(b.bottom), h: Math.round(b.height), vh: window.innerHeight }; });
  check('iPhone: the tab bar sits at the bottom', Math.abs(tb.bottom - tb.vh) <= 1 && tb.h >= 49, JSON.stringify(tb));
  await layoutChecks(phone, 'iPhone room');
  await phone.fill('#input', 'Opening thought, one line each.');
  await phone.click('#send');
  await phone.waitForFunction(() => document.querySelectorAll('.msg:not(.chair):not(.system)').length >= 4, null, { timeout: 40000 });
  check('iPhone: sending from the composer works', true);
  await phone.waitForFunction(() => !document.querySelector('.seat.st-thinking'), null, { timeout: 30000 }).catch(() => {});
  const toolsHidden = await phone.waitForFunction(() => { const t = document.querySelector('#feed .msg:not(.chair):not(.system):not(.sel) .mtools'); return t && getComputedStyle(t).display === 'none'; }, null, { timeout: 3000 }).then(() => true).catch(() => false);
  check('iPhone: message tools are hidden until a message is tapped', toolsHidden);
  await phone.tap('#feed .msg:not(.chair):not(.system) .md');
  check('iPhone: tapping a message shows read-aloud and copy', await phone.$eval('#feed .msg.sel .mtools', (e) => getComputedStyle(e).display).catch(() => '') === 'flex');
  await phone.screenshot({ path: path.join(tmp, 'iphone-tools.png') });
  await phone.tap('#feed .msg.sel .md');
  await phone.screenshot({ path: path.join(tmp, 'iphone-chat.png') });
  await phone.tap('#tabbar [data-pane="seats"]');
  check('iPhone: the Seats tab shows the seats', await phone.$eval('#seats', (e) => getComputedStyle(e).display) === 'flex');
  await phone.screenshot({ path: path.join(tmp, 'iphone-seats.png') });
  await phone.tap('#tabbar [data-pane="board"]');
  check('iPhone: the Board tab shows the whiteboard', await phone.$eval('.side', (e) => getComputedStyle(e).display) === 'flex' && !!(await phone.$('#boardText')));
  await layoutChecks(phone, 'iPhone board');
  await phone.tap('#tabbar [data-pane="chat"]');
  await phone.tap('#moreBtn');
  const sheet = await phone.$eval('#actions', (e) => { const b = e.getBoundingClientRect(); return { display: getComputedStyle(e).display, bottom: Math.round(b.bottom), left: Math.round(b.left), width: Math.round(b.width) }; });
  check('iPhone: ⋯ opens an action sheet at the bottom', sheet.display === 'flex' && sheet.bottom > 600 && sheet.width > 350, JSON.stringify(sheet));
  await phone.screenshot({ path: path.join(tmp, 'iphone-sheet.png') });
  await phone.tap('#menuClose');
  check('iPhone: Cancel closes the sheet', await phone.$eval('#actions', (e) => getComputedStyle(e).display) === 'none');
  await phone.tap('#moreBtn');
  await phone.tap('#voteBtn');
  await phone.waitForSelector('#voteDlg[open]');
  const dlg = await phone.$eval('#voteDlg', (e) => { const b = e.getBoundingClientRect(); return { bottom: Math.round(b.bottom), width: Math.round(b.width) }; });
  check('iPhone: dialogs open as bottom sheets', dlg.bottom >= 655 && dlg.width >= 390, JSON.stringify(dlg));
  await phone.screenshot({ path: path.join(tmp, 'iphone-vote-sheet.png') });
  await phone.click('#voteDlg button[value="cancel"]');
  await phone.goto(`http://${LAN}:${RPORT}/lobby.html`);
  await phone.waitForSelector('.lc');
  await layoutChecks(phone, 'iPhone lobby');
  check('iPhone: the lobby hides the PC-only network setting', !(await phone.$('#lanOn')));
  await phone.screenshot({ path: path.join(tmp, 'iphone-lobby.png') });

  // iPhone turned sideways: too short for a sidebar, so the tab bar stays
  const landCtx = await browser.newContext({ ...pw.devices['iPhone 15 Pro landscape'] });
  await landCtx.addCookies([{ name: 'conclave_pair', value: key, domain: LAN, path: '/', httpOnly: true, sameSite: 'Strict' }]);
  const land = await landCtx.newPage();
  land.on('pageerror', (e) => pageErrors.push('landscape: ' + e.message));
  await land.goto(`http://${LAN}:${RPORT}/lobby.html`);
  await land.click('.lc h2 a');
  await land.waitForSelector('#feed .msg');
  check('iPhone landscape: the tab bar layout is kept', await land.$eval('#tabbar', (e) => getComputedStyle(e).display) === 'flex' && await land.$eval('#seats', (e) => getComputedStyle(e).display) === 'none');
  await layoutChecks(land, 'iPhone landscape room');
  await land.screenshot({ path: path.join(tmp, 'iphone-landscape.png') });
  await landCtx.close();

  // dark mode
  await phone.emulateMedia({ colorScheme: 'dark' });
  await phone.goBack();
  await phone.waitForSelector('#feed .msg');
  const bg = await phone.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('iPhone: dark mode uses the system black background', bg === 'rgb(0, 0, 0)', bg);
  await phone.screenshot({ path: path.join(tmp, 'iphone-dark.png') });

  // ---- iPad portrait: sidebar + chat, the board slides over
  const padCtx = await browser.newContext({ ...pw.devices['iPad Pro 11'] });
  await padCtx.addCookies([{ name: 'conclave_pair', value: key, domain: LAN, path: '/', httpOnly: true, sameSite: 'Strict' }]);
  const pad = await padCtx.newPage();
  pad.on('pageerror', (e) => pageErrors.push('ipad: ' + e.message));
  await pad.goto(phone.url().replace(/^http:\/\/[^/]+/, `http://${LAN}:${RPORT}`));
  await pad.waitForSelector('#feed .msg');
  const cols = await pad.$eval('.room', (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
  check('iPad portrait: seats sidebar beside the chat', cols === 2 && await pad.$eval('#seats', (e) => getComputedStyle(e).display) === 'flex');
  check('iPad portrait: no tab bar (that is for iPhone)', await pad.$eval('#tabbar', (e) => getComputedStyle(e).display) === 'none');
  await layoutChecks(pad, 'iPad portrait');
  await pad.tap('#sideBtn');
  await sleep(450);
  const sideX = await pad.$eval('.side', (e) => Math.round(e.getBoundingClientRect().right));
  check('iPad portrait: the Board slides over from the right', sideX <= 834 + 1, `right=${sideX}`);
  await pad.screenshot({ path: path.join(tmp, 'ipad-portrait-board.png') });
  await pad.tap('.side-head [data-closeside]');
  await sleep(450);
  check('iPad portrait: Done slides it away', await pad.$eval('.side', (e) => e.getBoundingClientRect().left) >= 833);
  await pad.screenshot({ path: path.join(tmp, 'ipad-portrait.png') });

  // ---- iPad landscape: three columns
  await pad.setViewportSize({ width: 1194, height: 834 });
  await sleep(300);
  check('iPad landscape: seats, chat and board side by side', await pad.$eval('.room', (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length) === 3);
  await layoutChecks(pad, 'iPad landscape');
  await pad.tap('#moreBtn');
  const pop = await pad.$eval('#actions', (e) => { const b = e.getBoundingClientRect(); return { d: getComputedStyle(e).display, top: Math.round(b.top), right: Math.round(window.innerWidth - b.right), w: Math.round(b.width) }; });
  check('iPad: ⋯ opens a pop-up menu under the toolbar', pop.d === 'flex' && pop.top < 80 && pop.right < 30 && pop.w <= 300, JSON.stringify(pop));
  await pad.screenshot({ path: path.join(tmp, 'ipad-landscape.png') });
  await pad.tap('.menu-scrim');
  await pad.goto(`http://${LAN}:${RPORT}/`);
  await pad.waitForSelector('.scard');
  await layoutChecks(pad, 'iPad home');
  await pad.screenshot({ path: path.join(tmp, 'ipad-home.png') });

  // unpair: old cookies stop working
  await desk.reload();
  await desk.waitForSelector('#unpair');
  await desk.click('#unpair');
  await sleep(500);
  check('Unpair all devices locks out paired devices', (await raw('/api/state', { cookie })).status === 401);
} catch (e) {
  check('test run finished', false, e.stack);
  console.log(out.slice(-1500));
} finally {
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  server.kill('SIGTERM');
}
console.log(`screens: ${tmp}`);
console.log(fails.length ? `FAILED: ${fails.length}` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
