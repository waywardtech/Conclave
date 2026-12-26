// Readiness and files, end to end: Convene waits for one real call per app, a signed-out app blocks it and comes
// back without a restart, a folder an app's sandbox cannot use is worked in through a copy on this PC, Gemini's
// folder trust is a visible choice, deliveries become files, votes can be skipped and closed, long lists are
// cleared, and adjourning leaves the whole record. Fake claude/codex/gemini apps; no accounts needed.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { browserOptions, fakeBin } from './fixtures.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetch } from './fetch.mjs';

const here = import.meta.dirname;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave2-ready-'));
const fails = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) fails.push(label); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 5100 + Math.floor(Math.random() * 200); // not 5060 or 5061, which Chromium refuses to open
const BASE = `http://localhost:${PORT}`;
const LOG = path.join(tmp, 'calls.jsonl'), STATE = path.join(tmp, 'state');
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const on = (what, value = 'yes') => fs.writeFileSync(path.join(STATE, what), value);
const off = (what) => fs.rmSync(path.join(STATE, what), { force: true });
fs.mkdirSync(STATE);

const bins = {};
for (const kind of ['claude', 'codex', 'gemini']) {
  bins[kind] = fakeBin(tmp, kind);
}
const cfgFile = path.join(tmp, 'config.json');
fs.writeFileSync(cfgFile, JSON.stringify({ timeoutSec: 30, buildTimeoutSec: 60, providers: Object.fromEntries(Object.entries(bins).map(([k, v]) => [k, { bin: v }])) }));
process.env.FAKE_LOG = LOG;
process.env.FAKE_STATE = STATE;

// ---------------------------------------------------------------- the app adapters, called directly
const { ask, probeFolder } = await import('../providers.mjs');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const cloud = path.join(tmp, 'My Drive', 'St Jane’s Café');
fs.mkdirSync(cloud, { recursive: true });
fs.writeFileSync(path.join(cloud, 'script.md'), 'Draft 1');
let r = await probeFolder('codex', cloud, { write: true, config: cfg });
check('a folder check reads and writes a real file, in a path with spaces, accents and a curly apostrophe', r.ok && r.read === true && r.write === true, JSON.stringify(r));
check('and leaves nothing behind', fs.readdirSync(cloud).join() === 'script.md', fs.readdirSync(cloud).join());
on('codex.badsandbox', 'My Drive');
const t0 = Date.now();
r = await ask({ provider: 'codex', prompt: '- Your name: Bo\n## Your turn now\nBuild it.', cwd: cloud, timeoutMs: 60000, config: cfg, files: 'write', sandboxStop: true });
check('a turn whose sandbox fails stops at once with the reason, not at the time limit', !r.ok && r.kind === 'sandbox' && /setup refresh had errors|sandbox/.test(r.error) && Date.now() - t0 < 10000, `${Date.now() - t0} ms: ${r.error}`);
on('gemini.trust');
r = await ask({ provider: 'gemini', prompt: 'x', cwd: cloud, timeoutMs: 15000, config: cfg, files: 'read', trust: true });
check('Gemini CLI is told to trust the folder for the turn', r.ok && calls().at(-1).args.includes('--skip-trust'), r.error);
r = await ask({ provider: 'gemini', prompt: 'x', cwd: cloud, timeoutMs: 15000, config: cfg, files: 'read', trust: false });
check('unless the chair says no, and then the error says which box to tick', !r.ok && /Let Gemini CLI trust this folder/.test(r.error) && !calls().at(-1).args.includes('--skip-trust'), r.error);
off('gemini.trust');
on('gemini.old');
r = await ask({ provider: 'gemini', prompt: '- Your name: Gee\n## Your turn now\nHi', cwd: cloud, timeoutMs: 15000, config: cfg, files: 'read' });
check('an older Gemini CLI without that option still works, and keeps its other options', r.ok && calls().at(-1).args.join(' ').includes('--output-format json') && !calls().at(-1).args.includes('--skip-trust'), r.error);
off('gemini.old');
on('gemini.retired');
r = await ask({ provider: 'gemini', prompt: 'x', cwd: path.join(tmp, 'w'), timeoutMs: 15000, config: cfg });
check('an account Gemini CLI no longer serves is explained, with what to use instead', !r.ok && /Antigravity/.test(r.error) && !/not signed in/.test(r.error), r.error);
off('gemini.retired');

// ---------------------------------------------------------------- the server and the page
const server = spawn(process.execPath, [path.join(here, '..', 'server.mjs')], {
  env: { ...process.env, CONCLAVE_CONFIG: cfgFile, CONCLAVE_DATA: path.join(tmp, 'data'), CONCLAVE_COPIES: path.join(tmp, 'copies'), CONCLAVE_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
server.stdout.on('data', (d) => { out += d; });
server.stderr.on('data', (d) => { out += d; });
for (let i = 0; i < 60 && !out.includes(' is running: '); i++) await sleep(100);
const api = async (p, body, method = body ? 'POST' : 'GET') => {
  const res = await fetch(`${BASE}/api/${p}`, { method, headers: { 'content-type': 'application/json', 'x-conclave': '1' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  try { return { status: res.status, ...JSON.parse(text) }; } catch { return { status: res.status, text }; }
};
const waitFor = async (fn, ms = 40000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(150); } return null; };
const meeting = (id, ok) => waitFor(async () => { const m = await api(`meetings/${id}`); return ok(m) && m; });
const files = (dir, base = dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')])) : []).sort();

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(browserOptions);
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const pageErrors = [], dialogs = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
const text = (sel) => page.$eval(sel, (e) => e.innerText).catch(() => '');
const has = (sel, re, ms = 20000) => waitFor(async () => re.test(await text(sel)), ms);

try {
  // ---- a signed-out app blocks Convene, and signing in brings it back without a restart
  on('claude.signedout');
  await page.goto(BASE);
  await page.waitForSelector('[data-style="blank"]');
  await page.click('[data-style="blank"]');
  await page.fill('#title', 'Readiness');
  await page.fill('#chairName', 'Dan');
  await page.fill('#autoRounds', '1');
  await page.selectOption('.seat-edit select[data-k="provider"]', 'claude');
  check('the setup says that Convene checks each app first', /checks each app with one real call/.test(await text('#readyCard')));
  await page.click('#convene');
  await has('#readyCard', /Not ready yet/);
  const blocked = await text('#readyCard');
  check('a signed-out app blocks Convene, with the fix', !/#\/m\//.test(page.url()) && /not signed in/.test(blocked) && /claude auth login|\/login/.test(blocked), blocked.replace(/\n/g, ' '));
  check('the error names the program that was run, and says no restart is needed', blocked.includes(bins.claude) && /restart/i.test(blocked));
  await page.screenshot({ path: path.join(tmp, 'blocked.png'), fullPage: true });
  const refusedPost = await api('meetings', { styleId: 'blank', title: 'Sneak', chair: { name: 'Dan' }, seats: [{ provider: 'claude', name: 'Ada' }] });
  check('no meeting can be started around the check', refusedPost.status === 409 && /not signed in/.test(refusedPost.error), refusedPost.error);
  // an app that is out of credits blocks it too, even when it answered a moment ago
  const plain = path.join(tmp, 'plain'), ask1 = { apps: [{ provider: 'codex', build: true }], workspace: plain };
  fs.mkdirSync(plain);
  const fine = await api('ready', ask1);
  on('codex.spent');
  const n = calls().length;
  const cached = await api('ready', ask1);
  const rich = await api('meetings', { styleId: 'blank', title: 'Rich', chair: { name: 'Dan' }, seats: [{ provider: 'codex', name: 'Bo' }] });
  await meeting(rich.id, (m) => m.transcript.some((x) => x.kind === 'error' && /has run out of credits/.test(x.text)));
  const n1 = calls().length;
  const broke = await api('ready', ask1);
  const brokePost = await api('meetings', { styleId: 'blank', title: 'Broke', chair: { name: 'Dan' }, seats: [{ provider: 'codex', name: 'Bo' }] });
  check('an app that is out of credits blocks Convene, with the fix, after one call', !broke.ok && broke.apps[0].reason === 'credits' && /has run out of credits/.test(broke.apps[0].error) && calls().length === n1 + 1 && brokePost.status === 409, `${calls().length - n1} call(s), ${brokePost.status}: ${broke.apps[0].error}`);
  check('its answer from before it ran out no longer counts', fine.ok && cached.ok && n1 > n);
  off('codex.spent');
  const again = await api('ready', ask1);
  check('and it is ready again once there are credits, without a restart', again.ok && (await api('state')).health.codex.ok === true, again.apps[0].error || '');
  check('the home page no longer shows the app as connected', (await api('state')).health.claude.ok === false);
  off('claude.signedout');
  await page.click('#readyAgain');
  await has('#readyCard', /Every app is ready/);
  check('after signing in, Check again passes without a restart', /✓ Claude/.test((await text('#readyCard')).replace(/\s+/g, ' ')) && (await api('state')).health.claude.ok === true, (await text('#readyCard')).replace(/\n/g, ' '));
  const before = calls().length;
  await page.click('#convene');
  await page.waitForURL(/#\/m\//);
  check('a check that has just passed is not repeated', !calls().slice(before).some((c) => /connection test/.test(c.prompt)));
  // signing out in the middle of a meeting: the seat says so, and Retry brings it back
  const rid = page.url().split('/m/')[1];
  await meeting(rid, (m) => /1 of 1 present/.test(m.transcript.map((x) => x.text).join('\n')));
  on('claude.signedout');
  await api(`meetings/${rid}/say`, { text: 'Hello?' });
  const m0 = await meeting(rid, (m) => m.transcript.some((x) => x.kind === 'error'));
  off('claude.signedout');
  await api(`meetings/${rid}/retry`, { msgId: m0.transcript.findLast((x) => x.kind === 'error').id });
  check('a seat that was signed out comes back with Retry after signing in', !!(await meeting(rid, (m) => m.transcript.at(-1).kind === 'msg' && m.transcript.at(-1).from === m.seats[0].id)));

  // ---- a cloud folder that Codex's sandbox cannot use
  const spec = { styleId: 'roundtable', title: 'Story Room: “Café”', agenda: 'Open\nClose', chair: { name: 'Dan' }, workspace: cloud, settings: { floor: 'round', autoRounds: 1, geminiTrust: true },
    seats: [{ provider: 'claude', name: 'Ada', role: 'Writer', build: true }, { provider: 'codex', name: 'Bo', role: 'Designer', build: true }, { provider: 'gemini', name: 'Cy', role: 'Producer', facilitator: true }] };
  const apps = [{ provider: 'claude', build: true }, { provider: 'codex', build: true }, { provider: 'gemini', build: false }];
  let ready = await api('ready', { apps, workspace: cloud, trust: true });
  const of = (id) => ready.apps.find((a) => a.provider === id);
  check('the check tries the chosen folder with each app, reading and writing', ready.ok && of('claude').read && of('claude').write && of('gemini').read && of('gemini').write === null, JSON.stringify(ready.apps));
  check("an app whose sandbox fails there gets a copy on this PC, with its own error as the reason", !!of('codex').copy && of('codex').ok && /My Drive/.test(ready.workCopy.why) && /sandbox/i.test(ready.workCopy.why), ready.workCopy?.why);
  check('the check leaves no files in the project folder', files(cloud).join() === 'script.md', files(cloud).join());
  const n0 = calls().length;
  ready = await api('ready', { apps, workspace: cloud, trust: true });
  check('what it found about the folder is remembered', calls().length === n0 && !!ready.workCopy);
  const direct = await api('meetings', { styleId: 'roundtable', title: 'Straight in', agenda: 'Open', chair: { name: 'Dan' }, workspace: cloud, seats: [{ provider: 'codex', name: 'Bo', build: true }] });
  const straight = await meeting(direct.id, (x) => /1 of 1 present/.test(x.transcript.map((t) => t.text).join('\n')) && !x.busy);
  check('a folder known to need a copy gets one however the meeting is started', !!straight.workCopy && /through the copy on this PC: Codex reads ✓ writes ✓/.test(straight.transcript.at(-1).text), straight.transcript.at(-1).text);

  // the same through the page
  await page.goto(`${BASE}/#/`);
  await page.waitForSelector('[data-style="roundtable"]');
  await page.click('[data-style="roundtable"]');
  await page.fill('#title', spec.title);
  await page.fill('#agenda', 'Open\nClose');
  await page.fill('#autoRounds', '1');
  await page.fill('#workspace', cloud);
  await page.press('#workspace', 'Tab');
  await page.click('[data-add="codex"]');
  await page.click('[data-add="gemini"]');
  await sleep(200);
  check('with a Gemini seat and a folder, trusting the folder is a visible choice', await page.isChecked('#geminiTrust'));
  for (const b of await page.$$('.seat-edit input[data-k="build"]')) if (!(await b.isChecked()) && await b.isEnabled()) await b.check();
  await page.fill('#listCap', '6');
  await page.click('#readyBtn');
  await has('#readyCard', /Every app is ready/);
  const cardText = await text('#readyCard');
  check('the page says which seats will work in a copy, and why', /Seats will work in a copy/.test(cardText) && /writes ✓/.test(cardText), cardText.replace(/\n/g, ' '));
  await page.screenshot({ path: path.join(tmp, 'ready.png'), fullPage: true });
  await page.click('#convene');
  await page.waitForURL(/#\/m\//);
  const id = page.url().split('/m/')[1];
  let m = await meeting(id, (x) => /present/.test(x.transcript.map((t) => t.text).join('\n')) && !x.busy);
  check('the meeting starts in the copy, and says so', !!m.workCopy && m.workspace === cloud && m.transcript.some((x) => x.event === 'workcopy'), m.workCopy?.dir);
  const copy = m.workCopy.dir;
  check('the copy has the materials and is on this PC', copy.startsWith(path.join(tmp, 'copies')) && fs.readFileSync(path.join(copy, 'script.md'), 'utf8') === 'Draft 1');
  check('every seat runs in the copy', calls().filter((c) => c.prompt.includes('Story Room')).every((c) => c.cwd === copy));
  check('the roll call lists what each app can do with the files', /reads ✓|read ✓/.test(m.transcript.map((x) => x.text).join('\n')), m.transcript.find((x) => /✓/.test(x.text))?.text.slice(0, 200));
  await page.fill('#input', 'BUILDTEST make the opening');
  await page.press('#input', 'Enter');
  await sleep(500);
  m = await meeting(id, (x) => !x.busy && !x.seats.some((s) => s.status === 'thinking'));
  const made = files(cloud).filter((f) => /^[^/]+\.txt$/.test(f));
  const builders = m.seats.filter((s) => s.build).length;
  check('what the seats build in the copy appears in the project folder', made.length === builders && builders >= 2, `${made.join(', ')} from ${builders} builders`);
  check('nothing failed on the way', !m.transcript.some((x) => x.kind === 'error'), m.transcript.filter((x) => x.kind === 'error').map((x) => x.text).join(' | '));
  await page.click('.tab[data-tab="files"]');
  await has('#pane', /Seats work in a copy on this PC/); // the pane says "Reading the project folder…" until the list arrives
  check('the Files tab says seats work in a copy, and where', /Seats work in a copy on this PC/.test(await text('#pane')) && (await text('#pane')).includes(copy));

  // ---- deliveries
  const ada = m.seats.find((s) => s.provider === 'claude');
  await api(`meetings/${id}/seat`, { seatId: ada.id, build: false });
  await api(`meetings/${id}/floor`, { seatId: ada.id, extra: 'DELIVERTEST Scene 1' });
  m = await meeting(id, (x) => x.assets.some((a) => a.title === 'Scene 1' && a.file) && !x.busy);
  const root = path.join(cloud, 'Meetings', m.filesFolder || '');
  const asset = m.assets.find((a) => a.title === 'Scene 1');
  check('an assigned delivery is in the project folder as Markdown straight away', files(root).some((f) => /^assets\/\d\d_Scene 1\.md$/.test(f)), files(root).join(', '));
  const full = await api(`meetings/${id}/assets/${asset.id}`);
  check('the full text of a delivery can be read by itself', full.status === 200 && /beat 119/.test(full.text) && !/\[\[ASSET/.test(full.text), `${full.text?.length}`);
  await api(`meetings/${id}/floor`, { seatId: ada.id, extra: 'DELIVERTEST Scene 1' });
  m = await meeting(id, (x) => x.assets.find((a) => a.title === 'Scene 1')?.versions.length === 2 && !x.busy);
  check('a second delivery of the same piece is version 2, listed once', m.assets.filter((a) => a.title === 'Scene 1').length === 1);
  await page.click('.tab[data-tab="assets"]');
  await has('#pane', /version 2/);
  check('the Assets tab shows the version count and the saved file', /Scene 1\s+version 2/.test(await text('#pane')) && /_Scene 1\.md/.test(await text('#pane')), (await text('#pane')).replace(/\n/g, ' ').slice(0, 200));
  await page.click(`[data-readasset="${asset.id}"]`);
  await page.waitForSelector('#minDlg[open]');
  check('Read opens the delivery, with its earlier versions', (await text('#minTitle')) === 'Scene 1' && (await page.$$('#minVersion option')).length === 2 && /beat 119/.test(await text('#minBody')));
  await page.click('#minClose');
  await page.click(`#pane [data-goto]:text-is("Scene 1")`);
  check('the title opens the message that delivered it, in full', !!(await page.$(`#feed [data-id="${m.assets.find((a) => a.title === 'Scene 1').msgId}"].reading`)) && /beat 119/.test(await text(`#feed [data-id="${m.assets.find((a) => a.title === 'Scene 1').msgId}"]`)));
  await sleep(900);
  check('going to a message scrolls the chat, not the page', await page.evaluate(() => {
    const feed = document.querySelector('#feed').getBoundingClientRect(), msgs = [...document.querySelectorAll('#feed .msg')].at(-1).getBoundingClientRect();
    return Math.abs(document.querySelector('.room').getBoundingClientRect().bottom - innerHeight) <= 1 && document.querySelector('.tabs, .tab').getBoundingClientRect().top >= 0 && msgs.top < feed.bottom;
  }));
  await page.click('.tab[data-tab="assets"]');
  await page.screenshot({ path: path.join(tmp, 'assets.png') });
  await page.click('#pane [data-export]');
  await waitFor(() => files(root).includes('minutes.md'), 10000);
  check('Export files writes the record in the middle of a meeting', ['minutes.md', 'decisions.md', 'actions.md', 'pickups.md'].every((f) => files(root).includes(f)), files(root).join(', '));
  const zipRes = await fetch(`${BASE}/api/meetings/${id}/bundle.zip`);
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  check('the whole record downloads as one .zip', zipRes.status === 200 && /zip/.test(zipRes.headers.get('content-type')) && /attachment/.test(zipRes.headers.get('content-disposition')) && zipBuf.readUInt32LE(0) === 0x04034b50, `${zipBuf.length} bytes`);

  // ---- the working list
  const list = [];
  for (let i = 0; i < 4; i++) list.push(m.list[i]?.id);
  await page.click('.tab[data-tab="list"]');
  check('the list says how much room there is', /room for 6/.test(await text('#pane')), (await text('#pane')).slice(0, 80));
  const openBefore = m.list.filter((i) => !i.done).length;
  await page.click('#pane [data-archive="list:open"]');
  await has('#pane', /Everything here is archived/);
  check('Archive all open clears the list, after asking', openBefore > 0 && /Archive every open item/.test(dialogs.at(-1)) && /Everything here is archived/.test(await text('#pane')), `${openBefore} open`);
  await page.click('#pane [data-aside]');
  await page.click('#pane [data-restore]');
  await waitFor(async () => (await page.$$('#pane [data-setaside]')).length === 1, 5000);
  check('an archived item can be brought back', (await api(`meetings/${id}`)).list.filter((i) => !i.done).length === 1);

  // ---- votes: the chair is never stuck behind a seat
  const cy = m.seats.find((s) => s.provider === 'gemini');
  await api(`meetings/${id}/floor`, { seatId: cy.id, extra: 'HANGTEST keep thinking' });
  await meeting(id, (x) => x.seats.find((s) => s.id === cy.id).status === 'thinking');
  await api(`meetings/${id}/vote`, { question: 'Lock the script?', options: ['Aye', 'No'], visibility: 'roll' });
  const others = m.seats.length - 1;
  await meeting(id, (x) => x.votes[0]?.roll?.filter((q) => q.state === 'in').length === others);
  await has('#needs', new RegExp(`${others} of ${others + 1} ballots in`));
  check('the room shows how the vote stands, and who is still to come', /Vote in progress/i.test(await text('#needs')) && /Still to come: Gemini \(busy\)/.test(await text('#needs')) && !/to go/.test(await text('#needs')), (await text('#needs')).replace(/\n/g, ' '));
  await page.click('#needs [data-showtab="votes"]');
  check('the Votes tab lists each ballot, with Vote now and Skip', /Busy with other work/.test(await text('#pane')) && !!(await page.$('#pane [data-votenow]')) && !!(await page.$('#pane [data-voteskip]')), (await text('#pane')).replace(/\n/g, ' ').slice(0, 240));
  await page.screenshot({ path: path.join(tmp, 'vote.png') });
  await page.click('#pane [data-voteclose]');
  m = await meeting(id, (x) => x.votes[0]?.status === 'closed');
  check('Close vote now counts what is in and lists the absent', m.votes[0].result.cast === others && m.votes[0].result.absent === 1 && new RegExp(`${others} cast / 1 absent`).test(m.votes[0].text), m.votes[0].text);
  await has('#pane', /Absent: /);
  check('the result names who was absent', /Absent: /.test(await text('#pane')));
  check('closing the vote left the busy seat at work', m.seats.find((s) => s.id === cy.id).status === 'thinking');
  await api(`meetings/${id}/cancel`, { seatId: cy.id });
  await meeting(id, (x) => !x.busy);

  // ---- the end
  const refusal = await fetch(`${BASE}/api/meetings/${id}/adjourn`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-conclave': '1' }, body: '{}' });
  check('a meeting with assigned work still missing does not adjourn unasked', refusal.status === 409 && /not arrived/.test((await refusal.json()).error) && (await api(`meetings/${id}`)).status === 'open');
  await page.click('.tab[data-tab="work"]');
  // Cancellation is acknowledged by the API before its update reaches the page.
  await page.waitForSelector('#pane [data-reassign]', { timeout: 10000 });
  check('the Work tab shows what never arrived, and why', /Assigned:\s*HANGTEST keep thinking/.test(await text('#pane')) && /not delivered/.test(await text('#pane')) && !!(await page.$('#pane [data-reassign]')), (await text('#pane')).replace(/\n/g, ' ').slice(0, 400));
  await page.click('#endBtn');
  const ending = await text('#endDlg');
  check('Adjourn says what it does before it starts', /Queued turns stop/.test(ending));
  check('Adjourn lists the assigned work that never arrived', /has not arrived/.test(ending) && /HANGTEST/.test(ending) && /Adjourn anyway/.test(ending), ending.replace(/\n/g, ' '));
  await page.screenshot({ path: path.join(tmp, 'adjourn.png') });
  await page.click('#endOk');
  m = await meeting(id, (x) => x.status === 'adjourned');
  check('the closing note says where the full record is', m.transcript.at(-1).text.includes(root) && /pickup notes/i.test(m.transcript.at(-1).text), m.transcript.at(-1).text);
  const minutes = fs.readFileSync(path.join(root, 'minutes.md'), 'utf8');
  const decisions = fs.readFileSync(path.join(root, 'decisions.md'), 'utf8');
  check('the record in the project folder is complete', /Lock the script\?/.test(decisions) && /\*\*Gemini:\*\* absent/.test(decisions) && (fs.readFileSync(path.join(root, 'pickups.md'), 'utf8').match(/^## /gm) || []).length === 3 && /Pickup:/.test(minutes));
  check('files the seats built themselves are not written out a second time', !files(root).some((f) => /\.txt/.test(f)) && /and 1 delivery\)/.test(m.transcript.at(-1).text), files(root).join(', '));
  check('the superseded version is kept apart', files(root).some((f) => /^assets\/_superseded\/.*Scene 1_v1\.md$/.test(f)), files(root).join(', '));
  check('the record has a manifest of current versions, and the transcript on its own', /\| \d+ \| Scene 1 \|/.test(fs.readFileSync(path.join(root, 'manifest.md'), 'utf8')) && /Assigned but not delivered[\s\S]*HANGTEST/.test(fs.readFileSync(path.join(root, 'manifest.md'), 'utf8')) && /## Transcript/.test(fs.readFileSync(path.join(root, 'transcript.md'), 'utf8')) && !/## Transcript/.test(minutes));
  // ---- coming back with some of the seats, rulings, and an app that has run out
  await page.click('#resumeBtn');
  await page.screenshot({ path: path.join(tmp, 'resume.png') });
  await page.click('#resumeNone');
  check('Resume needs at least one seat', await page.$eval('#resumeOk', (b) => b.disabled));
  const claudeSeat = m.seats.find((s) => s.provider === 'claude'), codexSeat = m.seats.find((s) => s.provider === 'codex');
  await page.check(`#resumeSeats input[value="${claudeSeat.id}"]`);
  await page.check(`#resumeSeats input[value="${codexSeat.id}"]`);
  await page.uncheck('#resumeDlg [name=rollcall]');
  await page.click('#resumeOk');
  m = await meeting(id, (x) => x.status === 'open' && !x.busy);
  check('Resume brings back only the seats chosen, and skips the roll call when asked', m.seats.filter((s) => !s.muted).length === 2 && /without a roll call/.test(m.transcript.at(-1).text), m.transcript.at(-1).text);
  await page.click('.tab[data-tab="rulings"]');
  await page.fill('#newRuling', 'The hero is never late.');
  await page.click('#addRuling');
  await has('#pane', /Ruling 1/);
  check('a ruling can be recorded on the Rulings tab', /The hero is never late/.test(await text('#pane')));
  await page.screenshot({ path: path.join(tmp, 'rulings.png') });
  on('codex.spent');
  await api(`meetings/${id}/floor`, { seatId: codexSeat.id, extra: 'Write it' });
  await has('#needs', /is out of credits/);
  check('the room says which app has run out, and offers to move its seats', /Codex.* is out of credits/i.test(await text('#needs')) && !!(await page.$('#needs [data-moveseats="codex"]')), (await text('#needs')).replace(/\n/g, ' '));
  await page.screenshot({ path: path.join(tmp, 'out.png') });
  await page.selectOption('#needs [data-moveto="codex"]', 'claude');
  await page.click('#needs [data-moveseats="codex"]');
  m = await meeting(id, (x) => !x.seats.some((s) => s.provider === 'codex') && !x.busy);
  off('codex.spent');
  check('one press moves them all, with a handoff note', m.seats.find((s) => s.id === codexSeat.id).handoff?.source === 'record' && !m.appsOut.length && /Moved \d+ seat/.test(m.transcript.at(-1).text), m.transcript.at(-1).text);

  // ---- an edit that changes more than it says, an answer in the chat, and taking a delivery out of use
  const seat = m.seats.find((s) => !s.removed && s.provider === 'claude');
  await api(`meetings/${id}/floor`, { seatId: seat.id, extra: 'DELIVERTEST 07-Beats' });
  m = await meeting(id, (x) => x.assets.some((a) => a.title === '07-Beats') && !x.busy);
  const beats = m.assets.find((a) => a.title === '07-Beats');
  await page.click(`.seat[data-seat="${seat.id}"] [data-assign]`);
  await page.waitForSelector('#assignDlg[open]');
  await page.fill('#assignDlg textarea', 'EDITTEST 07-Beats');
  check('Assign points out that the work names a saved delivery', /This names “07-Beats”/.test(await text('#assignKindHint')));
  await page.selectOption('#assignDlg select[name="kind"]', beats.id);
  await page.screenshot({ path: path.join(tmp, 'assign-edit.png') });
  await page.click('#assignDlg button[value="ok"]');
  await has('#needs', /A new version is waiting/);
  await page.click('#needs [data-changes]');
  await page.waitForSelector('#minDlg[open] .chg');
  check('the room shows the changes a seat did not list, before the version is current', /own list|'s list of changes \(1\)/.test(await text('#minBody')) && /silence 50/.test(await text('#minBody')) && (await api(`meetings/${id}`)).assets.find((a) => a.id === beats.id).versions.length === 1, (await text('#minBody')).slice(0, 120));
  check('and marks the words that differ in a long line', (await page.$$eval('#minBody .chg ins mark', (l) => l.map((e) => e.textContent))).join('|') === 'drum|silence', (await page.$$eval('#minBody .chg ins mark', (l) => l.map((e) => e.textContent))).join('|'));
  await page.screenshot({ path: path.join(tmp, 'changes.png') });
  await page.click('#minClose');
  await page.click('#needs [data-assetop^="accept"]');
  m = await meeting(id, (x) => x.assets.find((a) => a.id === beats.id).versions.length === 2 && !x.busy);
  const beatFiles = () => files(cloud).filter((f) => /07-Beats/.test(f) && !/_superseded/.test(f));
  check('accepting it makes it the one live file', beatFiles().length === 1 && !m.assets.find((a) => a.id === beats.id).pending, beatFiles().join(' | '));
  await page.click('.tab[data-tab="assets"]');
  await page.click(`[data-assetop="retire:${beats.id}"]`);
  await has('#pane', /07-Beats[\s\S]*retired/);
  check('a delivery can be retired from the Assets tab', !beatFiles().length && !!(await page.$(`[data-assetop="restore:${beats.id}"]`)), beatFiles().join(' | '));
  await page.screenshot({ path: path.join(tmp, 'assets.png') });
  const odd = await api('ready', { apps: [{ provider: 'antigravity', seats: ['Red Team'] }] });
  check('a seat with an app that is not recognised is named, and not passed over', odd.ok === false && /Red Team: “antigravity” is not an app Conclave Studio knows/.test(odd.apps[0].error), odd.apps?.[0]?.error);
  check('no check files are left anywhere in the project', !files(cloud).some((f) => /conclave-check/.test(f)));

  // ---- phones
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  phone.on('pageerror', (e) => pageErrors.push('phone: ' + e.message));
  await phone.goto(`${BASE}/#/m/${id}`);
  await phone.waitForSelector('#tabbar');
  await phone.click('#tabbar [data-pane="board"]');
  await phone.click('.tab[data-tab="assets"]');
  await phone.click('#pane [data-goto]');
  await sleep(300);
  check('on a phone, an asset title goes to its message in the chat', await phone.$eval('.room', (e) => e.dataset.pane) === 'chat' && !!(await phone.$('#feed .reading')));
  await phone.close();
} catch (e) {
  check('test run finished', false, `${e.stack}${e.cause ? ` · cause: ${e.cause.code || ''} ${e.cause.message}` : ''}`);
  console.log(out.slice(-1500));
  await page.screenshot({ path: path.join(tmp, 'failed.png') }).catch(() => {});
} finally {
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  server.kill('SIGTERM');
}
console.log(`screens: ${tmp}`);
console.log(fails.length ? `FAILED: ${fails.length}` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
