// Edge Conclave Studio bridge tests. Starts the real bridge with fake claude/codex/gemini apps on a test
// port, then drives the room in Chromium. Usage: node bridge/test/run.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetch } from './fetch.mjs';

const here = import.meta.dirname;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave2-test-'));
const fails = [];
const check = (label, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`); if (!ok) fails.push(label); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 4300 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
const LOG = path.join(tmp, 'calls.jsonl');

// ---- fake apps
const bins = {};
for (const kind of ['claude', 'codex', 'gemini', 'agy']) {
  const f = path.join(tmp, `fake-${kind}`);
  fs.writeFileSync(f, `#!/bin/sh\nFAKE_KIND=${kind} exec "${process.execPath}" "${path.join(here, 'fake-ai.mjs')}" "$@"\n`);
  fs.chmodSync(f, 0o755);
  bins[kind] = f;
}
const cfgFile = path.join(tmp, 'config.json');
fs.writeFileSync(cfgFile, JSON.stringify({ timeoutSec: 30, providers: Object.fromEntries(Object.entries(bins).map(([k, v]) => [k, { bin: v }])) }));
const dataDir = path.join(tmp, 'My Drive', 'Conclave');

// ---- unit: providers through the real spawn path
process.env.FAKE_LOG = LOG;
const { ask, checkProviders, canBuild } = await import('../providers.mjs');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const health = await checkProviders(cfg);
check('health check finds all four apps', ['claude', 'codex', 'gemini', 'agy'].every((k) => health[k].ok), JSON.stringify(Object.fromEntries(Object.entries(health).map(([k, v]) => [k, v.ok]))));
const bad = await checkProviders({ providers: { claude: { bin: path.join(tmp, 'nope') } } });
check('a missing app is reported with install steps', !bad.claude.ok && /npm install -g @anthropic-ai\/claude-code/.test(bad.claude.error));
const multi = 'Line one\n- Your name: Tester\nLine "three" with quotes & symbols %PATH% ^\n## Your turn now\nGo.';
for (const k of ['claude', 'codex', 'gemini', 'agy']) {
  const r = await ask({ provider: k, prompt: multi, cwd: path.join(tmp, 'work', k), timeoutMs: 15000, config: cfg });
  check(`${k}: answer comes back clean`, r.ok && /Tester/.test(r.text) && !/Loaded cached|progress noise|"result"/.test(r.text), (r.text || r.error || '').slice(0, 70));
}
const calls = fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
check('multi-line prompt arrives intact on stdin', calls.filter((c) => c.prompt === multi).length === 4);
// Antigravity CLI: talk only. Every call denies writes, shell, URL fetches and MCP tools, even when a build turn is asked for.
const agyDenies = (c) => { const i = c.args.indexOf('--settings'); try { return JSON.parse(c.args[i + 1]).permissions.deny; } catch { return []; } };
check('agy runs with writes, shell, web fetches and MCP denied', calls.some((c) => c.kind === 'agy' && ['write_file(*)', 'command(*)', 'read_url(*)', 'mcp(*)'].every((d) => agyDenies(c).includes(d))));
check('agy with no project folder cannot read files either', calls.some((c) => c.kind === 'agy' && agyDenies(c).includes('read_file(*)')));
const agyBuild = await ask({ provider: 'agy', prompt: '- Your name: Bob\n## Your turn now\nBUILDTEST', cwd: path.join(tmp, 'work', 'agy-build'), timeoutMs: 15000, config: cfg, files: 'write' });
const agyBuildCall = fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.kind === 'agy').at(-1);
check('agy never builds: a build turn still denies writes', !canBuild('agy') && canBuild('claude') && agyBuild.ok && agyDenies(agyBuildCall).includes('write_file(*)') && !agyDenies(agyBuildCall).includes('read_file(*)'));
check('claude runs with editing and shell tools disabled', calls.some((c) => c.kind === 'claude' && c.args.includes('--disallowedTools') && c.args.includes('Bash')));
check('codex runs read-only', calls.some((c) => c.kind === 'codex' && c.args.join(' ').includes('--sandbox read-only')));
check('apps run in an empty work folder, not your files', calls.every((c) => c.cwd.includes(path.join(tmp, 'work'))));
const t0 = Date.now();
const hung = await ask({ provider: 'gemini', prompt: '— Dan (Chair, Chair): HANGTEST', cwd: path.join(tmp, 'work', 'g'), timeoutMs: 2000, config: cfg });
check('a hung app is stopped at the time limit', !hung.ok && hung.kind === 'timeout' && Date.now() - t0 < 8000, `${hung.kind} after ${Date.now() - t0}ms`);
const failed = await ask({ provider: 'codex', prompt: '— Dan (Chair, Chair): FAILTEST', cwd: path.join(tmp, 'work', 'c'), timeoutMs: 10000, config: cfg });
check("an app's own error text is passed on", !failed.ok && /usage limit reached/.test(failed.error), failed.error);
const ac = new AbortController();
setTimeout(() => ac.abort(), 500);
const cancelled = await ask({ provider: 'gemini', prompt: '— Dan (Chair, Chair): HANGTEST', cwd: path.join(tmp, 'work', 'g'), timeoutMs: 30000, signal: ac.signal, config: cfg });
check('cancel stops a running app', cancelled.kind === 'cancelled');

// ---- e2e: the room
const server = spawn(process.execPath, [path.join(here, '..', 'server.mjs')], {
  env: { ...process.env, CONCLAVE_CONFIG: cfgFile, CONCLAVE_DATA: dataDir, CONCLAVE_PORT: String(PORT), FAKE_LOG: LOG }, stdio: ['ignore', 'pipe', 'pipe'],
});
let serverOut = '';
server.stdout.on('data', (d) => { serverOut += d; });
server.stderr.on('data', (d) => { serverOut += d; });
for (let i = 0; i < 50 && !serverOut.includes(' is running: '); i++) await sleep(100);

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '' : undefined));
const feedText = () => page.$eval('#feed', (el) => el.innerText).catch(() => '');
const waitFeed = async (re, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await feedText())) return true; await sleep(200); } return false; };
const idle = async (ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (!(await page.$('.seat.st-thinking'))) { await sleep(400); if (!(await page.$('.seat.st-thinking'))) return true; } await sleep(200); } return false; };
const getMeeting = () => page.evaluate(async () => (await fetch(`/api/meetings/${location.hash.split('/')[2]}`)).json());

try {
  // security
  const forged = await fetch(`${BASE}/api/meetings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  check('requests without the room header are refused', forged.status === 403);
  const cross = await fetch(`${BASE}/api/meetings`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-conclave': '1', origin: 'https://evil.example' }, body: '{}' });
  check('requests from another website are refused', cross.status === 403);

  await page.goto(BASE);
  await page.waitForSelector('#convene');
  for (let i = 0; i < 40 && !(await page.$('.health .hl .ok-text')); i++) { await sleep(250); if (i === 12) await page.click('#recheck'); }
  check('home shows the four apps as found', (await page.$$('.health .hl .ok-text')).length === 4);
  await page.click('[data-tpl="final-draft"]');
  const seats = await page.$$eval('.seat-edit select[data-k="provider"]', (els) => els.map((e) => e.value));
  check('template seats are spread across the apps', new Set(seats).size === 3 && seats.length === 4, seats.join(','));
  await page.fill('#title', 'Final draft: Test Book');
  await page.fill('#chairName', 'Dan');
  await page.fill('#docPaste', 'Chapter one text goes here.');
  await page.click('#addPaste');
  check('pasted text is named after its first line', /Chapter one text goes here/.test(await page.$eval('#docList', (e) => e.innerText)));
  check('the room works three rounds before checking in, by default', await page.inputValue('#autoRounds') === '3');
  await page.fill('#autoRounds', '1'); // the checks below count the replies to one round
  await page.screenshot({ path: path.join(tmp, 'home.png'), fullPage: true });
  await page.click('#convene');
  await page.waitForURL(/#\/m\//);
  check('roll call: everyone present', await waitFeed(/4 of 4 present/), (await feedText()).match(/\d of \d present/)?.[0]);
  const rollCalls = fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => /Final draft: Test Book/.test(c.prompt));
  check('each call carries the briefing, persona and materials', rollCalls.length >= 4 && rollCalls.every((c) => /CONCLAVE MEETING BRIEFING/.test(c.prompt) && /Chapter one text goes here/.test(c.prompt)) && rollCalls.some((c) => /Persona rules \(Nyx\)/.test(c.prompt)));

  // round
  await page.fill('#input', 'Opening: structure pass first.');
  await page.press('#input', 'Enter');
  await sleep(500); await idle();
  const m1 = await getMeeting();
  const replies = m1.transcript.filter((x) => x.kind === 'msg' && x.from !== 'chair' && x.from !== 'system' && /structure pass/.test(x.text));
  check('around the table: every seat answers in turn', replies.length === 4, `${replies.length} replies`);
  const facil = m1.seats.find((s) => s.facilitator);
  check('facilitator speaks last and updates the whiteboard', replies.at(-1)?.from === facil.id && /Item 1 open/.test(m1.board), m1.board);
  check('[[PROPOSE]] fills the working list', m1.list.length >= 3, `${m1.list.length} items`);
  const later = fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => /structure pass first/.test(c.prompt));
  check('later speakers hear the earlier ones', later.at(-1).prompt.split('structure pass first.')[1]?.includes('here: my take'));

  // mention + long reply summary
  await page.fill('#input', '@Nyx LONGTEST give your full read');
  await page.press('#input', 'Enter');
  await sleep(500); await idle();
  for (let i = 0; i < 30 && !(await page.$('.kp')); i++) await sleep(200);
  const m2 = await getMeeting();
  const nyx = m2.seats.find((s) => s.name === 'Nyx');
  const long = m2.transcript.filter((x) => x.from === nyx.id).at(-1);
  check('@mention gives only that seat the floor', m2.transcript.slice(m1.transcript.length).filter((x) => x.kind === 'msg' && x.from !== 'chair').length === 1);
  check('long replies get key points from the facilitator', /Point one/.test(long.summary || ''));
  check('[[ASSET]] is logged', m2.assets.some((a) => a.title === 'Long read'));
  await page.click('.tab[data-tab="assets"]');
  check('assets tab lists it', /Long read/.test(await page.$eval('#pane', (e) => e.innerText)));

  // a failing seat shows the error and Retry; the room carries on
  await page.selectOption('#floorSel', 'open');
  await sleep(300);
  await page.fill('#input', 'FAILTEST quick check');
  await page.press('#input', 'Enter');
  await sleep(500); await idle();
  check('a failing app shows its own error with Retry', await waitFeed(/usage limit reached/) && !!(await page.$('[data-retry]')));
  const m3 = await getMeeting();
  check('the other seats still answer', m3.transcript.filter((x) => x.kind === 'msg' && /FAILTEST/.test(x.text) && x.from !== 'chair').length === 3);
  await page.screenshot({ path: path.join(tmp, 'room.png') });

  // vote
  await page.fill('#input', 'MOTIONTEST @Claude your view?');
  await page.press('#input', 'Enter');
  await sleep(500); await idle();
  await page.click('.tab[data-tab="motions"]');
  await page.click('[data-putvote]');
  await page.click('#voteDlg button[value="ok"]');
  check('a motion is put to a vote and the result announced', await waitFeed(/Vote result: "Adopt plan A".*Carried: "Aye"/s));
  const m4 = await getMeeting();
  check('the motion is marked carried', m4.motions[0]?.status === 'carried');

  // loop breaker
  await page.selectOption('#floorSel', 'chair');
  await sleep(300);
  await page.fill('#input', '@Claude LOOPTEST start');
  await page.press('#input', 'Enter');
  await sleep(500); await idle();
  // the facilitator template names the Claude seat; fall back to whoever is on claude
  const m5 = await getMeeting();
  check('cross-talk stays within the cap', m5.transcript.slice(m4.transcript.length).filter((x) => x.kind === 'msg' && x.from !== 'chair').length <= 4);

  // adjourn + minutes into the Drive folder
  await page.click('#endBtn');
  await page.click('#endOk');
  check('adjourn collects pickup notes from every seat', await waitFeed(/Pickup notes saved for 4 of 4/, 40000));
  const minutes = fs.readdirSync(path.join(dataDir, 'minutes'));
  const md = fs.readFileSync(path.join(dataDir, 'minutes', minutes[0]), 'utf8');
  check('minutes are written to the save folder', minutes.length === 1 && /## Participant pickup notes/.test(md) && /## Decisions & votes/.test(md), minutes[0]);
  await sleep(600);
  check('the meeting file is saved in the folder', fs.readdirSync(path.join(dataDir, 'meetings')).length === 1);

  // resume: same meeting, full history, pickups in the briefing
  await page.click('#resumeBtn');
  await page.click('#resumeOk');
  const resumedOk = await waitFeed(/of 4 present[\s\S]*Meeting adjourned[\s\S]*of 4 present/);
  if (!resumedOk) console.log("FEED TAIL:", (await feedText()).slice(-1200));
  check("resume continues the same meeting", resumedOk);
  const resumedPrompt = fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1).prompt;
  check('resumed prompts carry the pickup note and earlier discussion', /Resuming from the last session/.test(resumedPrompt) && /structure pass first/.test(resumedPrompt));

  // restart the bridge: meetings survive
  server.kill('SIGTERM');
  await sleep(800);
  const server2 = spawn(process.execPath, [path.join(here, '..', 'server.mjs')], { env: { ...process.env, CONCLAVE_CONFIG: cfgFile, CONCLAVE_DATA: dataDir, CONCLAVE_PORT: String(PORT) }, stdio: 'ignore' });
  await sleep(1500);
  await page.goto(BASE);
  await page.waitForSelector('.recent li');
  check('after a restart the meeting is still listed', /Final draft: Test Book/.test(await page.$eval('.recent', (e) => e.innerText)));

  // import a Conclave 1 export
  const old = { format: 'conclave-meeting', id: 'm_old', title: 'Old tab meeting', chair: { name: 'Dan', title: 'Chair' }, styleId: 'writers-room',
    seats: [{ id: 's1', site: 'chatgpt', name: 'ChatGPT', role: 'Editor', tabId: 5 }, { id: 's2', site: 'gemini', name: 'Gemini', role: 'Reader', tabId: 6 }],
    transcript: [{ id: 'x1', from: 'chair', kind: 'msg', text: 'Earlier point from the tab era', ts: 1 }, { id: 'x2', from: 's1', kind: 'msg', text: 'An old reply', ts: 2 }], lists: [{ items: [{ text: 'old item', by: 's1' }] }] };
  const f = path.join(tmp, 'old.conclave.json');
  fs.writeFileSync(f, JSON.stringify(old));
  await page.setInputFiles('#importFile', f);
  await page.waitForURL(/#\/m\//);
  await waitFeed(/Imported from an earlier meeting/);
  const imp = await getMeeting();
  check('a Conclave 1 export imports with seats mapped to apps', imp.seats.map((s) => s.provider).join(',') === 'codex,gemini' && imp.transcript.length === 3 && imp.list.length === 1);
  server2.kill('SIGTERM');
} catch (e) {
  check('test run finished', false, e.stack);
  console.log(serverOut.slice(-2000));
} finally {
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  server.kill('SIGTERM');
}
console.log(`screens: ${tmp}`);
console.log(fails.length ? `FAILED: ${fails.length}` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
