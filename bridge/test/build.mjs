// Edge Conclave Studio: hackathon build teams, project folder on this PC, councils with supermajority
// votes, blank start, and the lobby. Fake claude/codex/gemini apps; no accounts needed.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetch } from './fetch.mjs';

const here = import.meta.dirname;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave2-build-'));
const fails = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) fails.push(label); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4400 + Math.floor(Math.random() * 80);
const BASE = `http://localhost:${PORT}`;
const LOG = path.join(tmp, 'calls.jsonl');
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const hasGit = spawnSync('git', ['--version']).status === 0;

const bins = {};
for (const kind of ['claude', 'codex', 'gemini']) {
  const f = path.join(tmp, `fake-${kind}`);
  fs.writeFileSync(f, `#!/bin/sh\nFAKE_KIND=${kind} exec "${process.execPath}" "${path.join(here, 'fake-ai.mjs')}" "$@"\n`);
  fs.chmodSync(f, 0o755);
  bins[kind] = f;
}
const cfgFile = path.join(tmp, 'config.json');
fs.writeFileSync(cfgFile, JSON.stringify({ timeoutSec: 30, buildTimeoutSec: 60, providers: Object.fromEntries(Object.entries(bins).map(([k, v]) => [k, { bin: v }])) }));
const dataDir = path.join(tmp, 'data');
const projects = path.join(tmp, 'projects');
const assetsDir = path.join(tmp, 'my-assets');
fs.mkdirSync(projects, { recursive: true });
fs.mkdirSync(assetsDir, { recursive: true });
fs.writeFileSync(path.join(assetsDir, 'design.md'), '# Ant farm design\nAnts follow pheromone trails to food.');
fs.writeFileSync(path.join(assetsDir, 'concept.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

const server = spawn(process.execPath, [path.join(here, '..', 'server.mjs')], {
  env: { ...process.env, CONCLAVE_CONFIG: cfgFile, CONCLAVE_DATA: dataDir, CONCLAVE_PORT: String(PORT), FAKE_LOG: LOG }, stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
server.stdout.on('data', (d) => { out += d; });
server.stderr.on('data', (d) => { out += d; });
for (let i = 0; i < 50 && !out.includes(' is running: '); i++) await sleep(100);
const api = async (p, body, method = body ? 'POST' : 'GET') => (await fetch(`${BASE}/api/${p}`, { method, headers: { 'content-type': 'application/json', 'x-conclave': '1' }, body: body ? JSON.stringify(body) : undefined })).json();
const waitFor = async (fn, ms = 40000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(250); } return null; };
// `busy` lasts until the last turn is checkpointed and posted; a seat stops thinking a little before that
const idle = (id) => waitFor(async () => {
  const still = (m) => m.busy || m.seats.some((s) => s.status === 'thinking');
  if (still(await api(`meetings/${id}`))) return null;
  await sleep(500);
  const m = await api(`meetings/${id}`);
  return still(m) ? null : m;
});

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'ant-farm' : undefined));

try {
  // ---- fast start: game jam
  await page.goto(BASE);
  await page.waitForSelector('[data-style="hack-game"]');
  const cats = await page.$$eval('.gallery h3', (els) => els.map((e) => e.textContent));
  check('formats are grouped by category', cats.join('|') === 'Hackathons & build teams|Councils & committees|Debate & decide|Talk it through|Start from scratch', cats.join('|'));
  const cards = await page.$$eval('.scard', (els) => els.map((e) => e.dataset.style));
  check('hackathon, council and blank formats are offered', ['hack-game', 'hack-robotics', 'hack-enterprise', 'hack-ai', 'skunkworks', 'tech-council', 'papal-conclave', 'star-council', 'blank'].every((x) => cards.includes(x)), `${cards.length} formats`);
  await page.click('[data-style="hack-game"]');
  check('the game jam fast start works for any game', (await page.inputValue('#title')) === 'Game jam: <working title>' && (await page.inputValue('#objective')) === '' && !/\bants?\b/i.test(await page.$$eval('.seat-edit input[data-k="specialization"]', (els) => els.map((e) => e.value).join(' '))));
  await page.fill('#title', 'Game jam: AI ant farm');
  check('build seats are on by default for a hackathon', (await page.$$eval('.seat-edit input[data-k="build"]', (els) => els.map((e) => e.checked))).every(Boolean));
  check('the time box defaults to the weekend', (await page.inputValue('#timeBox')) === '48');
  await page.fill('#timeBox', '2');

  // ---- project folder from this PC, created with git
  await page.click('#pickWs');
  await page.waitForSelector('#fsDlg[open]');
  await page.fill('#fsPath', projects);
  await page.press('#fsPath', 'Enter');
  await page.waitForFunction(() => /Empty folder/.test(document.querySelector('#fsList').textContent)); // the folder is open
  await page.click('#fsNew');
  await page.waitForFunction((p) => document.querySelector('#fsPath').value === p, path.join(projects, 'ant-farm')); // and so is the new one
  await page.click('#fsOk');
  const ws = await page.inputValue('#workspace');
  check('a new project folder is created from the picker', ws === path.join(projects, 'ant-farm') && fs.existsSync(ws), ws);
  if (hasGit) check('the new folder is a git repository', fs.existsSync(path.join(ws, '.git')));

  // ---- materials from this PC
  await page.click('#addLocal');
  await page.waitForSelector('#fsDlg[open]');
  await page.fill('#fsPath', assetsDir);
  await page.press('#fsPath', 'Enter');
  await page.waitForSelector('[data-file]');
  for (const cb of await page.$$('[data-file]')) await cb.check();
  await page.click('#fsOk');
  check('local files are listed as materials', (await page.$$eval('#docList .doc-item', (els) => els.length)) === 2);
  await page.fill('#chairName', 'Dan');
  await page.fill('#autoRounds', '1'); // these checks count one round of replies
  await page.click('#convene');
  await page.waitForURL(/#\/m\//);
  const id = page.url().split('/m/')[1];
  await waitFor(async () => /4 of 4 present/.test((await api(`meetings/${id}`)).transcript.map((x) => x.text).join('\n')));
  check('materials are copied into the project folder', fs.existsSync(path.join(ws, 'materials', 'design.md')) && fs.existsSync(path.join(ws, 'materials', 'concept.png')));
  const brief = calls().filter((c) => /Game jam: AI ant farm/.test(c.prompt)).at(-1)?.prompt || '';
  check('seats are told about the project folder and see the design doc', /## Project folder/.test(brief) && /pheromone trails/.test(brief) && /materials\/concept\.png/.test(brief));
  check('roll call is never a build turn', calls().filter((c) => /called the meeting to order/.test(c.prompt.split('## Your turn now')[1] || '')).every((c) => !c.args.includes('acceptEdits') && !c.args.includes('workspace-write')));
  check('the apps run inside the project folder', calls().filter((c) => /Game jam/.test(c.prompt)).every((c) => c.cwd === ws));

  // ---- a build round
  await page.fill('#input', 'BUILDTEST kickoff: build the thinnest playable slice');
  await page.press('#input', 'Enter');
  await sleep(500);
  const m1 = await idle(id);
  const built = fs.readdirSync(ws).filter((f) => f.endsWith('.txt'));
  check('build seats create files in the project folder', built.length === 4, built.join(', '));
  const buildCalls = calls().filter((c) => /BUILDTEST/.test(c.prompt));
  check('claude builds with edits accepted and no shell', buildCalls.some((c) => c.kind === 'claude' && c.args.includes('acceptEdits') && c.args.includes('Bash')));
  check('codex builds in its workspace-write sandbox', buildCalls.some((c) => c.kind === 'codex' && c.args.includes('workspace-write')));
  check('gemini builds with auto-edit', buildCalls.some((c) => c.kind === 'gemini' && c.args.includes('auto_edit')));
  if (hasGit) {
    const n = Number(spawnSync('git', ['rev-list', '--count', 'HEAD'], { cwd: ws, encoding: 'utf8' }).stdout.trim());
    check('each build turn leaves a git checkpoint', n >= 4 && m1.checkpoints >= 4, `${n} commits`);
  }
  check('the facilitator reports status and progress', m1.statusLine === 'Core loop playable, ants forage' && m1.progress === 40);
  check('[[NEXT]] moves the agenda on', m1.agenda[0].done === true && /Next: “Core loop pitch/.test(m1.transcript.map((x) => x.text).join('\n')));
  check('the time box is running', m1.deadline > Date.now() && m1.deadline - Date.now() <= 2 * 3600000);
  await page.waitForSelector('#statusbar b[data-deadline]');
  const bar = await page.$eval('#statusbar', (e) => e.innerText);
  check('the room shows phase, progress, time left and status', /Now:\s+Core loop pitch/.test(bar) && /40%/.test(bar) && /left/.test(bar) && /Core loop playable/.test(bar), bar.replace(/\n/g, ' '));
  await page.screenshot({ path: path.join(tmp, 'build-room.png') });

  // a seat switched to read-only cannot write
  const reader = m1.seats.find((s) => s.provider === 'claude');
  await api(`meetings/${id}/seat`, { seatId: reader.id, build: false });
  await api(`meetings/${id}/floor`, { seatId: reader.id });
  await idle(id);
  const last = calls().filter((c) => c.kind === 'claude').at(-1);
  check('a read-only seat runs with editing disabled', last.args.includes('Edit') && !last.args.includes('acceptEdits'));

  // ---- council: papal conclave, two-thirds, smoke
  const pope = await api('meetings', { styleId: 'papal-conclave', title: 'Conclave test', chair: { name: 'Dan' }, convene: false,
    seats: [{ provider: 'claude', name: 'Cardinal Ab' }, { provider: 'codex', name: 'Cardinal Abc' }, { provider: 'gemini', name: 'Cardinal Abcd' }] });
  const pm = await api(`meetings/${pope.id}`);
  check('papal conclave needs two-thirds by default', Math.abs(pm.settings.voteThreshold - 2 / 3) < 0.01);
  await api(`meetings/${pope.id}/vote`, { question: 'SPLIT first scrutiny', options: ['Cardinal A', 'Cardinal B'], visibility: 'secret' });
  const pv = await waitFor(async () => { const m = await api(`meetings/${pope.id}`); return m.votes[0]?.status === 'closed' && m; });
  const v = pv.votes[0];
  const top = Math.max(...v.result.scores);
  check('two-thirds rule is applied', v.carried === (top / v.result.cast >= 2 / 3 - 1e-9), `${top}/${v.result.cast}, carried=${v.carried}`);
  check('the smoke is announced', /(White|Black) smoke/.test(pv.transcript.at(-1).text), pv.transcript.at(-1).text.slice(-60));

  // ---- lobby
  const lp = await browser.newPage();
  await lp.goto(`${BASE}/lobby.html`);
  await lp.waitForSelector('.lc');
  const lobby = await lp.$eval('#grid', (e) => e.innerText);
  check('the lobby shows each conclave with phase, progress and time left', /Game jam: AI ant farm/.test(lobby) && /Now:\s+Scope cut/.test(lobby) && /40% done/.test(lobby) && /left/.test(lobby));
  check('the lobby shows status, assets and the smoke', /Core loop playable/.test(lobby) && /\.txt/.test(lobby) && /(White|Black) smoke/.test(lobby));
  await lp.screenshot({ path: path.join(tmp, 'lobby.png'), fullPage: true });

  // ---- network lobby: opt-in and read-only
  await api('config', { lanLobby: true });
  await sleep(500);
  const lan = await fetch(`http://127.0.0.1:${PORT + 1}/api/lobby`).then((r) => r.json()).catch(() => null);
  check('the network lobby serves the lobby when turned on', lan?.meetings?.length >= 2 && lan.lan.readonly === true);
  const lanPost = await fetch(`http://127.0.0.1:${PORT + 1}/api/meetings`, { method: 'POST', headers: { 'x-conclave': '1' }, body: '{}' }).then((r) => r.status).catch(() => 0);
  const lanRoom = await fetch(`http://127.0.0.1:${PORT + 1}/api/meetings/${id}`).then((r) => r.status).catch(() => 0);
  check('the network lobby cannot act or read conversations', lanPost === 405 && lanRoom === 404, `post=${lanPost} room=${lanRoom}`);
  await api('config', { lanLobby: false });
  await sleep(300);
  const off = await fetch(`http://127.0.0.1:${PORT + 1}/api/lobby`).then(() => 'up').catch(() => 'down');
  check('turning it off closes it', off === 'down');

  // ---- blank start
  await page.goto(BASE);
  await page.waitForSelector('[data-style="blank"]');
  await page.click('[data-style="blank"]');
  check('blank starts empty with one seat', (await page.inputValue('#title')) === '' && (await page.$$('.seat-edit')).length === 1 && (await page.inputValue('#agenda')) === '');
  await page.fill('#title', 'Blank room test');
  await page.fill('#extraRules', 'Every turn ends with one recommendation.');
  await page.fill('#autoRounds', '1'); // these checks count one round of replies
  await page.click('#convene');
  await page.waitForURL(/#\/m\//);
  const bid = page.url().split('/m/')[1];
  await waitFor(async () => /1 of 1 present/.test((await api(`meetings/${bid}`)).transcript.map((x) => x.text).join('\n')));
  const bp = calls().filter((c) => /Blank room test/.test(c.prompt)).at(-1)?.prompt || '';
  check('blank uses only your own rules', /Rules of engagement: Blank/.test(bp) && /Every turn ends with one recommendation/.test(bp) && !/Speak to the question the moderator/.test(bp));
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
