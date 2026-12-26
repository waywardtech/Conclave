// Quality-of-life and robustness: real app error formats, Claude's lean tool sets, Stop, seats that
// sit out after failures, deleting a running meeting, git checkpoints with Undo, minutes that import
// back, time-box reminders, the diagnostics log, clean shutdown, and a room that never sweeps away
// what you are selecting or typing. Fake claude/codex/gemini apps; no accounts needed.
import { spawn, spawnSync, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { browserOptions, fakeBin } from './fixtures.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetch } from './fetch.mjs';

const here = import.meta.dirname;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave2-qa-'));
const fails = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) fails.push(label); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOG = path.join(tmp, 'calls.jsonl');
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const hasGit = spawnSync('git', ['--version']).status === 0;

const bins = {};
for (const kind of ['claude', 'codex', 'gemini']) {
  bins[kind] = fakeBin(tmp, kind);
}
const providers = Object.fromEntries(Object.entries(bins).map(([k, v]) => [k, { bin: v }]));

// each server gets its own port: two on the same one would leave the later test talking to the earlier server
let nextPort = 4600 + Math.floor(Math.random() * 250);
function startServer(name, extraEnv = {}) {
  const port = nextPort;
  nextPort += 10;
  const cfg = path.join(tmp, `${name}-config.json`);
  fs.writeFileSync(cfg, JSON.stringify({ timeoutSec: 30, buildTimeoutSec: 60, providers }));
  const env = { ...process.env, CONCLAVE_CONFIG: cfg, CONCLAVE_DATA: path.join(tmp, `${name}-data`), CONCLAVE_PORT: String(port), FAKE_LOG: LOG, CONCLAVE_TICK_MS: '400', ...extraEnv };
  const simulateClose = name === 'c' && process.platform === 'win32';
  const entry = simulateClose ? path.join(here, 'windows-close.mjs') : path.join(here, '..', 'server.mjs');
  const proc = spawn(process.execPath, [entry], {
    env, stdio: simulateClose ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
  });
  const srv = { port, base: `http://localhost:${port}`, proc, out: '', cfg, env, data: env.CONCLAVE_DATA, logDir: path.join(tmp, 'logs') };
  proc.stdout.on('data', (d) => { srv.out += d; });
  proc.stderr.on('data', (d) => { srv.out += d; });
  return srv;
}
async function ready(srv) {
  for (let i = 0; i < 150 && srv.proc.exitCode === null && !srv.out.includes('is running'); i++) await sleep(100);
  if (!srv.out.includes('is running')) throw new Error(`the test server on port ${srv.port} did not start: ${srv.out.trim() || 'no output'}`);
}
const apiOf = (srv) => async (p, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(`${srv.base}/api/${p}`, { method, headers: { 'content-type': 'application/json', 'x-conclave': '1' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const waitFor = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(200); } return null; };
const feedHas = (api, id, re) => waitFor(async () => { const m = await api(`meetings/${id}`); return m.transcript && re.test(m.transcript.map((x) => x.text).join('\n')) ? m : null; });
const idle = (api, id) => waitFor(async () => { const m = await api(`meetings/${id}`); if (!m.seats || m.busy || m.seats.some((s) => s.status === 'thinking')) return null; await sleep(400); const n = await api(`meetings/${id}`); return !n.busy && !n.seats.some((s) => s.status === 'thinking') ? n : null; }, 40000);
const threeSeats = (extra = {}) => [{ provider: 'claude', name: 'Ada', ...extra }, { provider: 'codex', name: 'Bo' }, { provider: 'gemini', name: 'Cy' }];

// ---------------------------------------------------------------- providers, called directly
process.env.FAKE_LOG = LOG;
const { ask, cleanError, crashCode, explain, failureReason, testProvider, PROVIDERS } = await import('../providers.mjs');
const cfg = { providers };
const codexNoise = 'connecting... 3/5\nERROR: Reconnecting... 4/5\nERROR: Reconnecting... 5/5\nERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header\nERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header\n';
const cleaned = cleanError(codexNoise);
check('progress chatter and repeats are dropped from app errors', /401 Unauthorized/.test(cleaned) && !/Reconnecting|connecting/.test(cleaned) && cleaned.split('401').length === 2, cleaned);
const authPrompt = '— Dan (Chair, Chair): AUTHTEST';
for (const k of ['claude', 'codex', 'gemini']) {
  const r = await ask({ provider: k, prompt: authPrompt, cwd: path.join(tmp, 'work', k), timeoutMs: 15000, config: cfg });
  check(`${k}: not signed in is explained with what to do`, !r.ok && /not signed in on this computer: open a terminal, run `/.test(r.error) && !/"code"/.test(r.error), r.error.slice(0, 150));
}
const linked = await ask({ provider: 'codex', prompt: '- Your name: Bo\nPlease invalidate the secret plan, or it will fail.\n— Dan (Chair, Chair): CONNECTORTEST', cwd: path.join(tmp, 'work', 'codex'), timeoutMs: 15000, config: cfg });
check("a connector's sign-in error is not taken for Codex's own", !linked.ok && linked.reason === null && !/not signed in|rmcp|OAuth/i.test(linked.error), linked.error);
check('an error never repeats what the meeting said', !/secret plan|CONNECTORTEST/.test(linked.error));
const real = 'ERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header';
check("Codex's own sign-in error still counts beside a connector's", failureReason(cleanError(`${real}\n2026-12-21T18:34:21.642845Z ERROR rmcp::transport::worker: worker quit with fatal: AuthRequired`)) === 'auth');
const full = await ask({ provider: 'codex', prompt: '— Dan (Chair, Chair): MEMORYTEST', cwd: path.join(tmp, 'work', 'codex'), timeoutMs: 15000, config: cfg });
check('an app that runs out of memory says what to do', full.reason === 'memory' && /did not have enough free memory/.test(full.error), full.error);
check('a Windows crash code is told apart from an ordinary exit', crashCode(3221226505) === '0xC0000409' && [0, 1, 137, 4294967295].every((n) => crashCode(n) === null));
const crashed = 'Codex crashed (Windows code 0xC0000409)';
check('and a crash is explained without blaming the sign-in', failureReason(crashed) === 'crash' && /short of memory/.test(explain(PROVIDERS.codex, crashed)) && !/signed in/.test(explain(PROVIDERS.codex, crashed)));
const spent = {};
for (const k of ['codex', 'claude']) spent[k] = await ask({ provider: k, prompt: '— Dan (Chair, Chair): SPENTTEST', cwd: path.join(tmp, 'work', k), timeoutMs: 15000, config: cfg });
check('an app that is out of credits says so, and what to do', spent.codex.reason === 'credits' && /workspace is out of credits/.test(spent.codex.error) && /Add credits .* or switch those seats to another app/.test(spent.codex.error) && !/Try again later|signed in/.test(spent.codex.error), spent.codex.error);
check('a session limit is a usage limit, and still says when it resets', spent.claude.reason === 'limit' && /resets 8:40pm/.test(spent.claude.error) && /hit a usage limit\. Try again later/.test(spent.claude.error), spent.claude.error);
// other wording found in the same two programs
const reasons = { credits: ["You've reached your workspace credit limit", 'Your workspace is out of credits. Add credits to continue.', 'Credit balance is too low', 'Your org is out of usage · contact your admin', "You've hit your monthly spend limit."], limit: ["You've hit your limit · resets 3pm", "You've hit your usage limit. Upgrade to Plus to continue using Codex", "You've reached your usage limit. Increase your limits to continue using codex."] };
const wrong = Object.entries(reasons).flatMap(([want, all]) => all.filter((t) => failureReason(`Codex failed (exit 1): ${t}`) !== want));
check('the other ways these apps say it are told apart too', !wrong.length, wrong.join(' | '));
check('an error that only mentions a limit is not taken for one', failureReason('Codex failed (exit 1): context limit exceeded') === null && failureReason('Codex failed (exit 1): the file is over your size limits') === null);
const gem = calls().filter((c) => c.kind === 'gemini').at(-1);
check('gemini is asked for JSON output', gem.args.join(' ').includes('--output-format json'));
const okG = await ask({ provider: 'gemini', prompt: '- Your name: Gee\n## Your turn now\nHi', cwd: path.join(tmp, 'work', 'g'), timeoutMs: 15000, config: cfg });
check("gemini's JSON reply is unwrapped", okG.ok && /^Gee \(gemini\) here/.test(okG.text) && !/session_id/.test(okG.text), okG.text?.slice(0, 60));
for (const [files, tools] of [['none', ''], ['read', 'Read,Glob,Grep'], ['write', 'Read,Edit,Write,Glob,Grep']]) {
  await ask({ provider: 'claude', prompt: 'x', cwd: path.join(tmp, 'work', 'c'), timeoutMs: 15000, config: cfg, files });
  const a = calls().filter((c) => c.kind === 'claude').at(-1).args;
  const i = a.indexOf('--tools');
  check(`claude gets only the tools a ${files} turn needs`, i >= 0 && a[i + 1] === tools && (files === 'write') === a.includes('acceptEdits') && a.includes('--safe-mode'), `--tools "${a[i + 1]}"`);
}
const t = await testProvider('claude', cfg);
check('Test sign-in sends a one-word prompt and reports the time', t.ok && t.ms >= 0 && /^ADA|claude|OK|here/i.test(t.reply || ''), JSON.stringify(t).slice(0, 100));
// apps too old for the newer flags: one failed try, then the long-standing flags from then on
process.env.FAKE_LEAN = '1';
const before = calls().length;
const lean1 = await ask({ provider: 'gemini', prompt: '- Your name: Gee\n## Your turn now\nHi', cwd: path.join(tmp, 'work', 'g'), timeoutMs: 15000, config: cfg });
const lean2 = await ask({ provider: 'gemini', prompt: '- Your name: Gee\n## Your turn now\nHi', cwd: path.join(tmp, 'work', 'g'), timeoutMs: 15000, config: cfg });
check('an older app version falls back to the long-standing flags', lean1.ok && lean2.ok && /Gee/.test(lean2.text) && calls().length - before === 2, `${calls().length - before} logged calls`);
delete process.env.FAKE_LEAN;

// ---------------------------------------------------------------- engine through the bridge
const A = startServer('a');
await ready(A);
const api = apiOf(A);

// Stop: everything running and queued stands down
const s1 = await api('meetings', { styleId: 'roundtable', title: 'Stop test', chair: { name: 'Dan' }, seats: threeSeats(), settings: { floor: 'round' } });
await feedHas(api, s1.id, /3 of 3 present/);
await api(`meetings/${s1.id}/say`, { text: 'SLOWTEST round please' });
await waitFor(async () => (await api(`meetings/${s1.id}`)).busy > 0, 5000);
await sleep(800);
const stopped = await api(`meetings/${s1.id}/stop`, {});
await sleep(6000);
const m1 = await api(`meetings/${s1.id}`);
const slowReplies = m1.transcript.filter((x) => x.kind === 'msg' && x.from !== 'chair' && /SLOWTEST/.test(x.text));
check('Stop cancels the running turn and the rest of the round', stopped.cancelled === 1 && slowReplies.length === 0 && /Stopped by the chair/.test(m1.transcript.map((x) => x.text).join(' ')), `${slowReplies.length} replies after stop`);
check('after Stop the room is idle again', !m1.busy && m1.seats.every((s) => s.status === 'idle'), JSON.stringify(m1.seats.map((s) => s.status)));
await api(`meetings/${s1.id}/say`, { text: '@Ada are you still with us?' });
const after = await feedHas(api, s1.id, /Ada \(claude\) here: my take on "@Ada are you still/);
check('the meeting works normally after a Stop', !!after);

// one agenda step per facilitator reply, however many [[NEXT]] tags it writes
const ag = await api('meetings', { styleId: 'hack-game', title: 'Agenda test', chair: { name: 'Dan' }, agenda: 'One\nTwo\nThree', seats: [{ provider: 'claude', name: 'Fa', facilitator: true }] });
await feedHas(api, ag.id, /1 of 1 present/);
await api(`meetings/${ag.id}/say`, { text: 'Go' });
const agm = await idle(api, ag.id);
check('a facilitator moves the agenda on one step per reply', agm.agenda.filter((a) => a.done).length === 1, `${agm.agenda.filter((a) => a.done).length} done`);

// a meeting deleted while a seat is mid-turn stays deleted
const del = await api('meetings', { styleId: 'roundtable', title: 'Delete test', chair: { name: 'Dan' }, seats: threeSeats() });
await feedHas(api, del.id, /3 of 3 present/);
await api(`meetings/${del.id}/say`, { text: 'SLOWTEST anyone' });
await sleep(700);
await api(`meetings/${del.id}`, null, 'DELETE');
await sleep(6000);
check('a meeting deleted mid-turn is not saved again', !fs.existsSync(path.join(A.data, 'meetings', `${del.id}.json`)) && (await api(`meetings/${del.id}`)).status === 404);

// time box reminders
const tb = await api('meetings', { styleId: 'roundtable', title: 'Time box test', chair: { name: 'Dan' }, seats: [{ provider: 'claude', name: 'Ti' }], settings: { timeBoxMin: 0.04 } });
const tbm = await feedHas(api, tb.id, /Time is up/);
check('the room says when the time box runs out', !!tbm && tbm.transcript.filter((x) => /Time is up/.test(x.text)).length === 1);

// minutes import back with seats, apps, facilitator, whiteboard and the conversation
const mm = await api('meetings', { styleId: 'writers-room', title: 'Round trip', chair: { name: 'Dan', title: 'Showrunner' }, agenda: 'Structure\nLines', seats: [{ provider: 'claude', name: 'Mae', facilitator: true, role: 'Showrunner aide', specialization: 'Structure, pacing' }, { provider: 'codex', name: 'Ned', role: 'Editor' }, { provider: 'gemini', name: 'Oz', role: 'Reader' }] });
await feedHas(api, mm.id, /3 of 3 present/);
await api(`meetings/${mm.id}/say`, { text: 'First pass on chapter one.' });
const mmDone = await idle(api, mm.id);
const md = await (await fetch(`${A.base}/api/meetings/${mm.id}/minutes`)).text();
const back = await api('import', { minutes: md });
const imp = await api(`meetings/${back.id}`);
const said = mmDone.transcript.filter((x) => x.kind === 'msg').length;
check('minutes import back with every seat on the same app', imp.seats.map((s) => `${s.name}:${s.provider}`).join(',') === 'Mae:claude,Ned:codex,Oz:gemini', imp.seats.map((s) => `${s.name}:${s.provider}`).join(','));
check('the facilitator, style and whiteboard survive the round trip', imp.seats[0].facilitator && imp.styleId === 'writers-room' && /Item 1 open/.test(imp.board) && imp.seats[0].specialization === 'Structure, pacing');
check('the conversation survives the round trip', imp.transcript.filter((x) => x.kind === 'msg').length === said, `${imp.transcript.filter((x) => x.kind === 'msg').length} of ${said} messages`);

// decisions in the minutes respect the voting rule
const pv = await api('meetings', { styleId: 'papal-conclave', title: 'Papal minutes', chair: { name: 'Dan' }, seats: [{ provider: 'claude', name: 'Cardinal Ab' }, { provider: 'codex', name: 'Cardinal Abc' }, { provider: 'gemini', name: 'Cardinal Abcdef' }] });
await feedHas(api, pv.id, /3 of 3 present/);
await api(`meetings/${pv.id}/vote`, { question: 'SPLIT scrutiny', options: ['A', 'B'], visibility: 'secret', threshold: 0.667 });
const pvm = await feedHas(api, pv.id, /smoke/);
const pmd = await (await fetch(`${A.base}/api/meetings/${pv.id}/minutes`)).text();
const decision = (pmd.split('## Decisions & votes')[1] || '').split('\n').find((l) => l.startsWith('- ')) || '';
check('exactly two-thirds of the ballots carries a two-thirds vote', pvm.votes[0].carried === true && pvm.votes[0].winner === 'B', `carried=${pvm.votes[0].carried}`);
check('the minutes record the decision as announced', /Carried with two-thirds: "B"/.test(decision) && /White smoke/.test(decision), decision.slice(0, 140));
// one short of two-thirds is no decision, and the minutes must not say "Carried"
await api(`meetings/${pv.id}/vote`, { question: 'SPLIT2 scrutiny', options: ['A', 'B', 'C'], visibility: 'secret', threshold: 0.667, method: 'single' });
await api(`meetings/${pv.id}/seat`, { seatId: pvm.seats[2].id, muted: true });
await api(`meetings/${pv.id}/vote`, { question: 'SPLIT3 scrutiny', options: ['A', 'B'], visibility: 'secret', threshold: 0.667 });
const pvm3 = await waitFor(async () => { const m = await api(`meetings/${pv.id}`); return m.votes.length === 3 && m.votes.every((v) => v.status === 'closed') ? m : null; });
const pmd3 = await (await fetch(`${A.base}/api/meetings/${pv.id}/minutes`)).text();
const d3 = (pmd3.split('## Decisions & votes')[1] || '').split('\n').filter((l) => l.startsWith('- '))[2] || '';
check('one vote short of two-thirds is recorded as no decision', pvm3.votes[2].carried === false && /No option reached two-thirds/.test(d3) && !/Carried/.test(d3), d3.slice(0, 140));

// git checkpoints list the changed files, and Undo reverses them
if (hasGit) {
  const ws = path.join(tmp, 'proj');
  fs.mkdirSync(ws, { recursive: true });
  execSync('git init -q', { cwd: ws });
  const g = await api('meetings', { styleId: 'hack-game', title: 'Undo test', chair: { name: 'Dan' }, workspace: ws, seats: [{ provider: 'claude', name: 'Bilder', build: true }] });
  await feedHas(api, g.id, /1 of 1 present/);
  await api(`meetings/${g.id}/say`, { text: 'BUILDTEST make the file' });
  const gm = await idle(api, g.id);
  const built = gm.transcript.find((x) => x.from === gm.seats[0].id && x.changed);
  check('a build reply lists the files it changed', built?.changed?.some((f) => f.path === 'Bilder.txt' && f.st === 'A') && !!built.sha, JSON.stringify(built?.changed));
  const undo = await api(`meetings/${g.id}/revert`, { msgId: built.id });
  const gm2 = await api(`meetings/${g.id}`);
  check('Undo reverses a build turn and keeps the history', undo.ok && !fs.existsSync(path.join(ws, 'Bilder.txt')) && gm2.transcript.find((x) => x.id === built.id).reverted && /Undid Bilder's changes/.test(gm2.transcript.at(-1).text));
  const recent = await api('fs', { path: '' });
  check('the project folder is offered again in the picker', recent.quick.some(([n, d]) => n.startsWith('↺') && d === ws));
}

// the diagnostics log records calls but never prompts or replies
const logFile = fs.readdirSync(path.join(path.dirname(A.cfg), 'logs')).length ? path.join(path.dirname(A.cfg), 'logs', 'edge-conclave-studio.log') : null;
const logText = logFile ? fs.readFileSync(logFile, 'utf8') : '';
check('the diagnostics log records each call', /"event":"call"/.test(logText) && /"provider":"claude"/.test(logText));
check('the diagnostics log holds no prompts or replies', logText.length > 0 && !/CONCLAVE MEETING BRIEFING|here: my take/.test(logText));

// a second launch opens the running room instead of failing
const second = spawnSync(process.execPath, [path.join(here, '..', 'server.mjs')], { env: A.env, encoding: 'utf8', timeout: 15000 });
check('starting Edge Conclave Studio twice opens the one already running', second.status === 0 && /already running/.test(second.stdout), (second.stdout + second.stderr).trim().slice(0, 100));

// ---------------------------------------------------------------- seats that keep failing sit out
const B = startServer('b', { FAKE_FAIL_KIND: 'codex' });
await ready(B);
const bapi = apiOf(B);
const bm = await bapi('meetings', { styleId: 'roundtable', title: 'Bench test', chair: { name: 'Dan' }, seats: threeSeats(), settings: { floor: 'round' } });
await feedHas(bapi, bm.id, /3 of 3 present/);
await bapi(`meetings/${bm.id}/say`, { text: 'First' });
await idle(bapi, bm.id);
await bapi(`meetings/${bm.id}/say`, { text: 'Second' });
const b2 = await idle(bapi, bm.id);
const bo = b2.seats.find((s) => s.name === 'Bo');
check('a seat that fails twice in a row sits out', !!bo.benched && b2.transcript.filter((x) => x.event === 'benched').length === 1);
const codexBefore = calls().filter((c) => c.kind === 'codex' && /Third/.test(c.prompt)).length;
await bapi(`meetings/${bm.id}/say`, { text: 'Third' });
const b3 = await idle(bapi, bm.id);
check('a seat that sits out is skipped, so errors do not pile up', calls().filter((c) => c.kind === 'codex' && /Third/.test(c.prompt)).length === codexBefore && b3.transcript.filter((x) => x.kind === 'error').length === 2);
check('the others still answer', b3.transcript.filter((x) => x.kind === 'msg' && /Third/.test(x.text) && x.from !== 'chair').length === 2);

// ---------------------------------------------------------------- the room in a browser
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(browserOptions);
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('dialog', (d) => d.accept());
try {
  // seat card: sitting out, Retry and Bring back
  await page.goto(`${B.base}/#/m/${bm.id}`);
  await page.waitForSelector('.seat.benched');
  check('the seat card says it is sitting out and offers Retry and Bring back', !!(await page.$('.seat.benched [data-retry]')) && !!(await page.$('.seat.benched [data-unbench]')));
  await page.click('.seat.benched [data-unbench]');
  const back2 = await feedHas(bapi, bm.id, /Bo is back in the rotation/);
  check('Bring back returns it to the rotation', !!back2 && !back2.seats.find((s) => s.name === 'Bo').benched);
  await page.close();

  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  p.on('pageerror', (e) => pageErrors.push(e.message));
  p.on('dialog', (d) => d.accept());
  const room = await api('meetings', { styleId: 'roundtable', title: 'Room test', chair: { name: 'Dan' }, agenda: 'Open\nClose', seats: threeSeats(), settings: { floor: 'open' } });
  await feedHas(api, room.id, /3 of 3 present/);
  await p.goto(`${A.base}/#/m/${room.id}`);
  await p.waitForSelector('#feed .msg[data-id]');
  await api(`meetings/${room.id}/say`, { text: 'Warm up' });
  await idle(api, room.id);
  await p.waitForFunction(() => document.querySelectorAll('#feed .msg').length >= 6);

  // the room never sweeps away a selection or a half-typed field
  const firstReply = await p.$('#feed .msg:not(.system):not(.chair)');
  await p.evaluate(() => { const el = document.querySelector('#feed .msg:not(.system):not(.chair) .md'); const r = document.createRange(); r.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(r); });
  const selected = await p.evaluate(() => getSelection().toString());
  await api(`meetings/${room.id}/say`, { text: 'Keep going' });
  await idle(api, room.id);
  await p.waitForFunction(() => /Keep going/.test(document.querySelector('#feed').innerText));
  check('messages keep their place on screen as new ones arrive', await firstReply.evaluate((el) => el.isConnected));
  check('text you are selecting stays selected while seats reply', (await p.evaluate(() => getSelection().toString())) === selected && selected.length > 5, selected.slice(0, 40));
  await p.evaluate(() => getSelection().removeAllRanges());
  await p.click('.tab[data-tab="agenda"]');
  await p.fill('#newAgenda', 'Half-typed agenda item');
  await api(`meetings/${room.id}/say`, { text: 'Another round' });
  await idle(api, room.id);
  check('a half-typed field in the side panel survives updates', (await p.inputValue('#newAgenda')) === 'Half-typed agenda item');
  await p.press('#newAgenda', 'Enter');
  await p.waitForFunction(() => /Half-typed agenda item/.test(document.querySelector('#pane').innerText));
  check('Enter adds the agenda item', (await api(`meetings/${room.id}`)).agenda.some((a) => a.text === 'Half-typed agenda item'));

  // new-message pill when you have scrolled up
  await p.evaluate(() => { document.querySelector('#feed').scrollTop = 0; });
  await api(`meetings/${room.id}/say`, { text: 'Pill round' });
  await p.waitForSelector('#newPill:not(.hidden)', { timeout: 20000 });
  check('scrolled up, new replies show a "new messages" button', /new message/.test(await p.textContent('#newPill')));
  await p.click('#newPill');
  await sleep(800);
  check('it takes you to the newest message', await p.evaluate(() => { const f = document.querySelector('#feed'); return f.scrollHeight - f.scrollTop - f.clientHeight < 140; }) && await p.$('#newPill.hidden'));
  await idle(api, room.id);

  // Assign with a multi-line brief
  await p.click('.seat [data-assign]');
  await p.waitForSelector('#assignDlg[open]');
  await p.fill('#assignDlg textarea', 'Write the opening scene.\nKeep it under 300 words.');
  await p.click('#assignDlg button[value="ok"]');
  const assigned = await waitFor(() => calls().find((c) => /Write the opening scene\.\nKeep it under 300 words\./.test(c.prompt)), 15000);
  check('Assign sends a multi-line brief to the seat', !!assigned);
  await idle(api, room.id);

  // Add a seat with a sheet
  await p.click('[data-addseat]');
  await p.waitForSelector('#seatDlg[open]');
  await p.selectOption('#seatDlg select[name="provider"]', 'gemini');
  await p.fill('#seatDlg input[name="name"]', 'Scout');
  await p.fill('#seatDlg input[name="role"]', 'Researcher');
  await p.click('#seatDlg button[value="ok"]');
  await p.waitForFunction(() => /Scout/.test(document.querySelector('#seats').innerText));
  check('Add a seat creates it with its app, name and role', (await api(`meetings/${room.id}`)).seats.some((s) => s.name === 'Scout' && s.provider === 'gemini' && s.role === 'Researcher'));

  // Settings: title and time box mid-meeting
  await p.click('#settingsBtn');
  await p.waitForSelector('#settingsDlg[open]');
  await p.fill('#settingsDlg input[name="title"]', 'Room test, renamed');
  await p.fill('#settingsDlg input[name="timeBox"]', '2');
  await p.click('#settingsDlg button[value="ok"]');
  await p.waitForFunction(() => /renamed/.test(document.querySelector('#mTitle').textContent) && document.querySelector('#statusbar [data-deadline]'));
  check('Settings renames the meeting and starts a time box', /1h 5\dm left|2h 0m left/.test(await p.textContent('#statusbar')), (await p.textContent('#statusbar')).slice(0, 80));

  // Minutes in the app
  await p.click('#minutesBtn');
  await p.waitForSelector('#minDlg[open] #minBody h3');
  check('Minutes open inside the app', /Transcript/.test(await p.textContent('#minBody')));
  await p.click('#minSave');
  await waitFor(() => fs.existsSync(path.join(A.data, 'minutes')) && fs.readdirSync(path.join(A.data, 'minutes')).some((f) => /room-test-renamed/.test(f)), 5000);
  check('Save to folder writes the minutes', fs.readdirSync(path.join(A.data, 'minutes')).some((f) => /room-test-renamed/.test(f)));
  await p.click('#minClose');

  // Stop from the toolbar
  await api(`meetings/${room.id}/say`, { text: 'SLOWTEST everyone at once' });
  await p.waitForSelector('#stopBtn', { timeout: 5000 });
  await p.click('#stopBtn');
  await p.waitForFunction(() => /Stopped by the chair/.test(document.querySelector('#feed').innerText), null, { timeout: 8000 });
  await p.waitForSelector('#stopBtn', { state: 'detached', timeout: 8000 });
  check('the Stop button stops the room and goes away', true);

  // Reuse setup
  await p.click('#reuseBtn');
  await p.waitForSelector('#setupCard');
  const reused = await p.$$eval('.seat-edit input[data-k="name"]', (els) => els.map((e) => e.value));
  check('Reuse setup copies the seats into a new meeting setup', reused.join(',') === 'Ada,Bo,Cy,Scout' && (await p.inputValue('#title')) === 'Room test, renamed', reused.join(','));

  // the home setup survives a reload
  await p.fill('#title', 'Draft that should survive');
  await sleep(600);
  await p.reload();
  await p.waitForSelector('#title');
  check('the setup on the home screen survives a reload', (await p.inputValue('#title')) === 'Draft that should survive');
  // the folder picker never overwrites a path typed while its first listing is still loading
  let delayed = false;
  await p.route('**/api/fs', async (route) => { if (!delayed) { delayed = true; await sleep(1500); } await route.continue(); });
  await p.click('#pickWs');
  await p.waitForSelector('#fsDlg[open]');
  await p.fill('#fsPath', os.tmpdir());
  await sleep(2200);
  check('the folder picker keeps a path typed while it is loading', (await p.inputValue('#fsPath')) === os.tmpdir() && delayed);
  await p.click('#fsCancel');
  await p.unroute('**/api/fs');
  check('picking a format scrolls its setup into view', await p.evaluate(async () => {
    document.querySelector('#app').scrollTop = 0;
    document.querySelector('[data-style="tech-council"]').click();
    await new Promise((r) => setTimeout(r, 900));
    const b = document.querySelector('#setupCard').getBoundingClientRect();
    return b.top >= -2 && b.top < window.innerHeight / 2;
  }));
  check('the Convene button stays on screen while you scroll', await p.evaluate(() => { const b = document.querySelector('#convene').getBoundingClientRect(); return b.bottom <= window.innerHeight && b.top > 0; }));

  // a dropped connection is shown, not silent
  await p.goto(`${A.base}/#/m/${room.id}`);
  await p.waitForSelector('#feed .msg');
  A.proc.kill('SIGTERM');
  await p.waitForSelector('#conn:not(.hidden)', { timeout: 10000 });
  check('losing the bridge shows a reconnecting banner', true);
} catch (e) {
  check('test run finished', false, e.stack);
  console.log(A.out.slice(-1200));
} finally {
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
}

// ---------------------------------------------------------------- closing the window stops the apps it started
const C = startServer('c');
await ready(C);
const capi = apiOf(C);
const cm = await capi('meetings', { styleId: 'roundtable', title: 'Shutdown test', chair: { name: 'Dan' }, seats: [{ provider: 'gemini', name: 'Hang' }] });
await feedHas(capi, cm.id, /1 of 1 present/);
await capi(`meetings/${cm.id}/say`, { text: 'HANGTEST stay forever' });
// Observe only the child launched by this meeting, including when other suites run.
const hungCall = await waitFor(() => calls().find(c => c.prompt.includes('HANGTEST stay forever')), 10000);
function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}
const started = alive(hungCall?.pid);
if (process.platform === 'win32') C.proc.send('close');
else C.proc.kill('SIGHUP');
const treeStopped = await waitFor(() => C.proc.exitCode === 0 && !alive(hungCall?.pid), 10000);
check('closing Edge Conclave Studio stops the AI apps it was running', started && treeStopped);
if (!treeStopped) C.proc.kill();
check('closing Edge Conclave Studio saves the meeting first', JSON.parse(fs.readFileSync(path.join(C.data, 'meetings', `${cm.id}.json`), 'utf8')).transcript.some((x) => /HANGTEST/.test(x.text)));

B.proc.kill('SIGTERM');
A.proc.kill('SIGTERM');
console.log(`screens: ${tmp}`);
console.log(fails.length ? `FAILED: ${fails.length}` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
