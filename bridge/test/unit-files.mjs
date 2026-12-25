// Files a meeting makes, and the copy of a project folder that seats work in when an app's sandbox cannot use
// it: syncing both ways without losing anything, deliveries saved as Markdown as they arrive, one asset per
// title with versions, the export bundle and its .zip. No accounts or browser. Usage: node bridge/test/unit-files.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Engine, ensureMeeting, logAsset } from '../engine.mjs';
import { bundleFiles, safeName, zip } from '../bundle.mjs';
import { minutesMarkdown } from '../minutes.mjs';
import { syncFolders } from '../worksync.mjs';
import { compareVersions } from '../../lib/compare.js';
import { spawnSync } from 'node:child_process';
import { parseMinutes, meetingFromMinutes } from '../../lib/minutes.js';

const fails = [];
const check = (l, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${l}${d ? ' · ' + d : ''}`); if (!ok) fails.push(l); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-files-'));
const put = (dir, rel, text) => { const f = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const get = (dir, rel) => { try { return fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8'); } catch { return null; } };
const tree = (dir) => { const out = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(dir, p).split(path.sep).join('/')); } }; if (fs.existsSync(dir)) walk(dir); return out.sort(); };
// file times are what tells a changed file apart, so give each write one of its own
let clock = Date.now() / 1000 - 5000;
const later = (dir, rel) => { clock += 10; fs.utimesSync(path.join(dir, ...rel.split('/')), clock, clock); };
const edit = (dir, rel, text) => { put(dir, rel, text); later(dir, rel); };

// ---------------------------------------------------------------- the two-way copy
const home = path.join(tmp, 'My Drive', 'St Jane’s Café'), work = path.join(tmp, 'copy'), keepDir = path.join(tmp, 'kept');
const state = { files: {} };
const sync = (extra = {}) => syncFolders({ home, work, state, keepDir, seatTag: "Bo's version", ...extra });
edit(home, 'brief.md', 'The brief');
edit(home, 'scènes/Scene 1 – café.md', 'INT. CAFÉ');
edit(home, 'node_modules/x/index.js', 'skip me');
edit(home, '.git/config', 'skip me');
edit(home, 'Budget.gsheet', '{"url":"…"}');
edit(home, 'desktop.ini', 'x');
let r = await sync();
check('the first sync copies the project in, with accents and curly apostrophes intact', tree(work).join('|') === 'brief.md|scènes/Scene 1 – café.md' && get(work, 'scènes/Scene 1 – café.md') === 'INT. CAFÉ', tree(work).join('|'));
check('git, packages, Google link files and system files stay out of the copy', !tree(work).some((f) => /git|node_modules|gsheet|ini/.test(f)));
r = await sync();
check('a second sync with nothing changed does nothing', !r.in.length && !r.out.length && !r.conflicts.length);
edit(work, 'scene2.md', 'Written by a seat');
edit(work, 'brief.md', 'The brief, tightened');
r = await sync();
check("a seat's new and changed files land in the project folder", get(home, 'scene2.md') === 'Written by a seat' && get(home, 'brief.md') === 'The brief, tightened' && r.out.map((f) => f.st + f.path).sort().join('|') === 'Ascene2.md|Mbrief.md', JSON.stringify(r.out));
check('the version a seat replaced is kept aside', tree(keepDir).some((f) => f.endsWith('/brief.md')) && tree(keepDir).map((f) => get(keepDir, f)).includes('The brief'));
edit(home, 'notes.md', 'From the chair');
r = await sync();
check('a file the chair adds reaches the seats', get(work, 'notes.md') === 'From the chair');
edit(home, 'brief.md', 'Chair edit'); edit(work, 'brief.md', 'Seat edit');
r = await sync();
check("when both sides changed, the project's version stays and the seat's is put beside it", get(home, 'brief.md') === 'Chair edit' && get(home, "brief (Bo's version).md") === 'Seat edit' && get(work, 'brief.md') === 'Chair edit' && r.conflicts.length === 1, JSON.stringify(r.conflicts));
edit(home, 'same.md', 'one text'); edit(work, 'same.md', 'one text');
r = await sync();
check('the same change on both sides is not a conflict', !r.conflicts.length && !tree(home).some((f) => /same \(/.test(f)));
later(home, 'notes.md');
r = await sync();
check('a new file time alone (Drive does this after uploading) is not a change', !r.in.length && !r.out.length);
fs.rmSync(path.join(work, 'scene2.md'));
r = await sync();
check('a file a seat deletes goes from the project folder, and a copy is kept', get(home, 'scene2.md') === null && tree(keepDir).some((f) => f.endsWith('/scene2.md')) && r.out[0]?.st === 'D');
fs.rmSync(path.join(home, 'notes.md')); edit(work, 'notes.md', 'edited by a seat meanwhile');
r = await sync();
check('a file deleted on one side and edited on the other is kept', get(home, 'notes.md') === 'edited by a seat meanwhile');
const beforeWipe = tree(home);
fs.rmSync(work, { recursive: true });
r = await sync();
check('losing the copy never deletes the project: it is filled again', r.refilled && tree(home).join('|') === beforeWipe.join('|') && tree(work).includes('brief.md'));
fs.renameSync(home, `${home} gone`);
let threw = null; try { await sync(); } catch (e) { threw = e; }
check('a project folder that has gone is an error, and the copy is left alone', !!threw && tree(work).includes('brief.md'), threw?.code);
fs.mkdirSync(home, { recursive: true });
threw = null; try { await sync(); } catch (e) { threw = e; }
check('a project folder that suddenly looks empty (a drive that dropped out) is left alone too', threw?.code === 'EMPTIED' && tree(work).includes('brief.md'));
fs.rmSync(home, { recursive: true }); fs.renameSync(`${home} gone`, home);
edit(home, 'film.mov', 'x'.repeat(5000));
r = await sync({ limits: { maxFile: 4000 } });
check('files over the size limit are not copied, and are reported', r.tooBig[0]?.path === 'film.mov' && get(work, 'film.mov') === null);

// ---------------------------------------------------------------- assets: one per title, pointing at the text
const config = { data: { timeoutSec: 30 }, get() { return this.data; } };
const store = { loadAll: () => [], save() {}, saveNow() {}, remove() {}, workDir: path.join(tmp, 'work'), filesDir: path.join(tmp, 'exports'), copiesDir: path.join(tmp, 'copies'), lastError: null, writeMinutes: () => path.join(tmp, 'minutes.md') };
let script = () => 'Fine. [[PASS]]';
let calls = [];
const engine = new Engine({ store, config, askFn: async (o) => { calls.push(o); const t = await script(o); return typeof t === 'string' ? { ok: true, text: t, ms: 3 } : t; } });
const nameIn = (o) => (o.prompt.match(/- Your name: (.+)/) || [])[1];
const words = (n, w = 'word') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
const project = path.join(tmp, 'Project St Jane’s');
fs.mkdirSync(project, { recursive: true });
const m = engine.create({ title: 'Story Room: “The Café”?', styleId: 'roundtable', workspace: project, settings: { floor: 'round', autoRounds: 1 },
  seats: [{ provider: 'claude', name: 'Ada', role: 'Writer' }, { provider: 'codex', name: 'Bo', role: 'Designer' }, { provider: 'claude', name: 'Cy', role: 'Producer', facilitator: true }] });
const [ada, bo, cy] = m.seats;
script = () => `# Scene 12: the café\n\n${words(300, 'scene')}`;
await engine.giveFloor(m.id, ada.id, 'Write scene 12 in full.');
const root = path.join(project, 'Meetings', m.filesFolder);
check('assigned work with no [[ASSET]] tag is still logged, under its heading', m.assets.length === 1 && m.assets[0].title === 'Scene 12: the café' && m.assets[0].from === ada.id, JSON.stringify(m.assets.map((a) => a.title)));
check('it is saved as Markdown in the project folder the moment it arrives', tree(root).join('|') === 'assets/01_Scene 12 the café.md|manifest.md', tree(root).join('|'));
check('the file holds the whole delivered text, not a digest', get(root, 'assets/01_Scene 12 the café.md').includes('scene299') && (get(root, 'assets/01_Scene 12 the café.md').match(/^# /gm) || []).length === 1);
check('the meeting folder is dated, readable and safe on Windows', /^\d{4}-\d\d-\d\d Story Room “The Café”$/.test(m.filesFolder), m.filesFolder);
const delivered = m.assets[0].msgId;
script = (o) => (nameIn(o) === 'Cy' ? `Status: ${words(45, 'note')} Scene 12 is in. [[ASSET: Scene 12: The Café]]` : 'Nothing to add. [[PASS]]');
await engine.say(m.id, 'Where are we?');
check("a facilitator's status note does not become the asset: the log still opens the delivery", m.assets.length === 1 && m.assets[0].msgId === delivered);
script = () => 'As delivered above. [[ASSET: Scene 12 — the café]]';
await engine.giveFloor(m.id, ada.id);
check('naming a finished piece again adds nothing', m.assets.length === 1 && m.assets[0].versions.length === 1);
script = () => `# Scene 12: the café\n\n${words(280, 'redraft')}\n\n[[ASSET: Scene 12: the café]]`;
await engine.giveFloor(m.id, ada.id, 'Tighten scene 12.');
check('a real redraft is version 2 of the same asset', m.assets.length === 1 && m.assets[0].versions.length === 2 && m.assets[0].msgId !== delivered && m.assets[0].words > 270);
check('the latest version is the file, and the old one is kept as superseded', get(root, 'assets/01_Scene 12 the café.md').includes('redraft279') && get(root, 'assets/_superseded/01_Scene 12 the café_v1.md')?.includes('scene299'), tree(root).join('|'));
script = () => `# Scene 12: the café\n\n${words(200, 'bo')}`;
await engine.giveFloor(m.id, bo.id, 'Your take on scene 12.');
check('the same title from another seat is a new version of the one delivery', m.assets.length === 1 && m.assets[0].versions.length === 3 && m.assets[0].versions.map((v) => v.from).join() === [ada.id, ada.id, bo.id].join() && get(root, 'assets/01_Scene 12 the café.md').includes('*Bo (Designer) · version 3'));
script = () => `# Scene 12: the café\n\n${words(60, 'check')}\n\n[[ASSET: Scene 12: the café]]`;
await engine.giveFloor(m.id, cy.id, 'Check scene 12.');
check('a short check that carries the title of another seat\'s piece does not replace it', m.assets.length === 1 && m.assets[0].versions.length === 3);
script = () => `# Palette\n\n${words(200, 'colour')}`;
await engine.giveFloor(m.id, bo.id, 'The palette.');
script = () => 'Sure, will do.';
await engine.giveFloor(m.id, bo.id, 'Think about the colours.');
check('a short acknowledgement of assigned work is not logged as a delivery', m.assets.length === 2);
const logged = { id: 'b', kind: 'msg', from: cy.id, ts: 2, text: `Logged: Style sheet. ${words(60)}` };
const other = logAsset({ ...m, assets: [], transcript: [{ id: 'a', kind: 'msg', from: bo.id, ts: 1, text: `**Style sheet**\n${words(400)}` }, logged] }, cy, 'Style sheet', logged);
check("when the facilitator logs another seat's work, the credit and the link go to the seat that wrote it", other.msgId === 'a' && other.from === bo.id && other.loggedBy === cy.id);

const sheet = { id: 'v1', kind: 'msg', from: ada.id, ts: 1, text: `**House Voice Sheet — Week 0 to Opening**\n${words(900)}` };
const status = (id, ts) => ({ id, kind: 'msg', from: cy.id, ts, text: `The decisions log remains unsaved. ${words(24)}` });
const room = { ...m, assets: [], transcript: [sheet, status('s1', 2), status('s2', 3)] };
logAsset(room, ada, 'House Voice Sheet — Week 0 to Opening (Action 14)', sheet);
logAsset(room, cy, 'House Voice Sheet', room.transcript[1]);
logAsset(room, cy, 'House Voice Sheet — paste-ready draft', room.transcript[2]);
check('status notes that name a piece already in the log add no entries (as seen in an 18-seat meeting)', room.assets.length === 1 && room.assets[0].msgId === 'v1', JSON.stringify(room.assets.map((a) => a.title)));
const old = ensureMeeting({ ...m, pages: [], assets: [
  { id: '1', title: 'Style Sheet', from: cy.id, msgId: 'n1', words: 40 }, { id: '2', title: 'Scene 1', from: ada.id, msgId: 'd1', words: 300 }, { id: '3', title: 'Scene 1', from: ada.id, msgId: 'n2', words: 8 }, { id: '4', title: 'scene 1.', from: ada.id, msgId: 'd2', words: 290 }],
transcript: [
  { id: 'd0', kind: 'msg', from: cy.id, ts: 1, text: `# Style Sheet\n${words(500)}` }, { id: 'n1', kind: 'msg', from: cy.id, ts: 2, text: `The Style Sheet is agreed. ${words(35)}` },
  { id: 'd1', kind: 'msg', from: ada.id, ts: 3, text: `# Scene 1\n${words(300)}` }, { id: 'n2', kind: 'msg', from: ada.id, ts: 4, text: 'Scene 1 is done, see above.' }, { id: 'd2', kind: 'msg', from: ada.id, ts: 5, text: `# Scene 1\n${words(290)}` }] });
check('an older meeting is put right when it opens: the link moves to the delivery, repeats become versions', old.assets.length === 2 && old.assets[0].msgId === 'd0' && old.assets[1].versions.map((v) => v.msgId).join() === 'd1,d2' && old.assets[1].msgId === 'd2', JSON.stringify(old.assets.map((a) => [a.title, a.versions.map((v) => v.msgId)])));

// what an 18-seat meeting logged by mistake: instructions as titles, notes about a piece, and two pieces as one
{
  const g = engine.create({ title: 'Log', styleId: 'roundtable', workspace: path.join(tmp, 'Log'), settings: { floor: 'chair' }, seats: [{ provider: 'claude', name: 'Ada', role: 'Writer' }, { provider: 'codex', name: 'Bo', role: 'Designer' }, { provider: 'claude', name: 'Cy', role: 'Producer', facilitator: true }] });
  const [a, b, c] = g.seats, titles = () => g.assets.map((x) => x.title).join('|');
  script = () => `I am blocked: I cannot open the saved files. ${words(60)}`;
  await engine.giveFloor(g.id, a.id, 'Deliver in full in the room as [[ASSET: 16-Check]].');
  check('a reply that says it could not do the work is not logged as the delivery', !g.assets.length && g.tasks[0].status === 'missing' && /could not do it/.test(g.tasks[0].why), titles());
  script = () => words(80);
  await engine.giveFloor(g.id, a.id, 'File changes are allowed for this task only.\nDeliver it as [[ASSET: 16-Check]].');
  check('untagged work is named by the title the task gave it, never by its instructions', titles() === '16-Check' && g.tasks[1].status === 'delivered', titles());
  check('a title with its own number is not numbered again', tree(path.join(tmp, 'Log')).some((f) => f.endsWith('assets/16-Check.md')), tree(path.join(tmp, 'Log')).join('|'));
  script = () => `Merged the list. ${words(12)} [[ASSET: 16-Check]] [[ASSET: 99-Something-else]]`;
  await engine.giveFloor(g.id, c.id);
  check("a facilitator's short note about a piece is not a delivery", titles() === '16-Check', titles());
  script = () => `Here are both.\n\n[[ASSET: 18-Ledger]]\n\n${words(70, 'ledger')}\n\n[[ASSET: 19-Copy]]\n\n${words(50, 'copy')}`;
  await engine.giveFloor(g.id, b.id, 'Deliver the budget and the copy.');
  const two = tree(path.join(tmp, 'Log')).filter((f) => /1[89]-/.test(f)).map((f) => get(path.join(tmp, 'Log'), f));
  check('two pieces in one message become two files, each with its own text', two.length === 2 && /ledger69/.test(two[0]) && !/copy1/.test(two[0]) && /copy49/.test(two[1]) && !/ledger1/.test(two[1]), titles());
  script = () => `Write \`[[ASSET: title]]\` above each piece. ${words(50)}`;
  await engine.giveFloor(g.id, a.id);
  check('a quoted tag is not used', g.assets.length === 3, titles());
  script = () => `# Long\n\n${words(900, 'long')}\n\n[[ASSET: 20-Long]]`;
  await engine.giveFloor(g.id, a.id, 'Write the long one.');
  script = () => `# Long\n\n${words(900, 'newer')}\n\n[[ASSET: 20-Long v2 (clean)]]`;
  await engine.giveFloor(g.id, a.id, 'Revise the long one.');
  check('“v2” in a title makes a new version, not a second piece', g.assets.length === 4 && g.assets.at(-1).versions.length === 2 && /newer899/.test(get(path.join(tmp, 'Log'), tree(path.join(tmp, 'Log')).find((f) => /assets\/20-Long\.md$/.test(f)))), titles());
  calls = []; script = () => 'Read it. [[PASS]]';
  await engine.giveFloor(g.id, b.id);
  check('a message cut short in a prompt says which file holds all of it', /trimmed; the full text is in the project folder at Meetings\/.*\/assets\/20-Long\.md/.test(calls[0].prompt) && /Deliveries saved in the project folder/.test(calls[0].prompt));
}

// ---------------------------------------------------------------- one live copy, whoever delivers it and however
for (const git of [false, true]) {
  const dir = path.join(tmp, git ? 'live-git' : 'live'), tag = git ? ' (with git)' : '';
  fs.mkdirSync(dir, { recursive: true });
  if (git) for (const a of [['init', '-q'], ['config', 'user.email', 'a@b.c'], ['config', 'user.name', 'T']]) spawnSync('git', a, { cwd: dir });
  const g = engine.create({ title: 'Live', styleId: 'roundtable', workspace: dir, settings: { floor: 'round' }, seats: [{ provider: 'codex', name: 'Ada', role: 'Writer', build: true }, { provider: 'claude', name: 'Bo', role: 'Editor', build: true }] });
  const [a, b] = g.seats, at = () => path.join(dir, 'Meetings', g.filesFolder);
  // ten redeliveries of one title from two seats: some as files in the project, some over Conclave Studio's own copy, some as messages
  for (let i = 1; i <= 10; i++) {
    const text = `# 05-Budget\n\n${words(60)} round${i}\n`;
    script = (o) => {
      const how = i % 3;
      if (how === 1) fs.writeFileSync(path.join(o.cwd, i > 5 ? '05-Budget.md' : 'budget-notes.md'), text);
      if (how === 1 && i <= 5) fs.renameSync(path.join(o.cwd, 'budget-notes.md'), path.join(o.cwd, '05-Budget.md'));
      if (how === 2) fs.mkdirSync(path.join(at(), 'assets'), { recursive: true });
      if (how === 2) fs.writeFileSync(path.join(at(), 'assets', '05-Budget.md'), text);
      return how ? 'Saved it. [[ASSET: 05-Budget]]' : `[[ASSET: 05-Budget]]\n${text}`;
    };
    await engine.giveFloor(g.id, i % 2 ? a.id : b.id, 'Redeliver the budget.');
  }
  const live = tree(dir).filter((f) => !f.startsWith('.git/') && /budget/i.test(f) && !/_superseded/.test(f));
  check(`ten redeliveries of one title from two seats leave one live file${tag}`, live.length === 1 && get(dir, live[0]).includes('round10') && g.assets.length === 1 && g.assets[0].versions.length === 10, `${live.join('|')} assets ${g.assets.length} versions ${g.assets[0]?.versions.length}`);
  check(`every older version is kept${tag}`, [1, 2, 3, 4, 5, 6, 7, 8, 9].every((n) => get(at(), `assets/_superseded/05-Budget_v${n}.md`)?.includes(`round${n}`)), tree(at()).join('|'));
  check(`and the manifest names that file, with its version${tag}`, /\| 05-Budget \|[^|]*\| 10 \|/.test(get(at(), 'manifest.md')) && get(at(), 'manifest.md').includes(g.assets[0].versions.at(-1).file || 'assets/05-Budget.md') && !/not delivered/.test(get(at(), 'manifest.md')), get(at(), 'manifest.md'));

  // an edit that changes something it does not list waits for the chair
  const now = () => { const f = g.assets[0].file; return fs.readFileSync(path.isAbsolute(f) ? f : path.join(dir, f), 'utf8'); };
  const base = now().match(/word0[^\n]*/)[0];
  calls = []; script = () => `[[ASSET: The budget, again]]\n# 05-Budget\n\n${base.replace('word7 ', 'red7 ').replace('word20 ', '')}\n\n## Changes\n- word7 is now red7`;
  await engine.giveFloor(g.id, b.id, 'Make word 7 red.', { edit: g.assets[0].id });
  const as = g.assets[0];
  check(`an edit asks for only the named change, a list and no second file${tag}`, /Change only what the work above asks for/.test(calls[0].prompt) && /list every line you touched/.test(calls[0].prompt) && /Do not write a second file/.test(calls[0].prompt));
  check(`a change the seat did not list keeps the new version waiting${tag}`, g.assets.length === 1 && as.versions.length === 10 && as.pending?.diff.unlisted === 1 && now().includes('word7') && g.transcript.some((q) => q.event === 'held'), JSON.stringify(as.pending?.diff));
  const c = engine.changesOf(g, as);
  check(`the chair can see exactly what changed${tag}`, c.pending && c.changes.length === 1 && !c.changes[0].listed && c.changes[0].after.includes('red7'));
  await engine.assetControl(g.id, { assetId: as.id, op: 'reject' });
  check(`turning it down leaves the last version current${tag}`, !as.pending && as.versions.length === 10 && now().includes('word7'));
  if (as.versions.at(-1).file || !git) {
    script = (o) => { const f = path.isAbsolute(as.file) ? as.file : path.join(o.cwd, as.file); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('word9 ', 'blue9 ')); return 'Done. [[ASSET: 05-Budget]]'; };
    await engine.giveFloor(g.id, a.id, 'Tidy the budget.', { edit: as.id });
    check(`a file changed in place goes back while its version waits${tag}`, !!as.pending && now().includes('word9') && !now().includes('blue9'), JSON.stringify(as.pending?.diff));
    await engine.assetControl(g.id, { assetId: as.id, op: 'accept' });
    check(`accepting it makes it current${tag}`, as.versions.length === 11 && now().includes('blue9') && !as.pending);
  }
  const was = now();
  script = () => `[[ASSET: 05-Budget]]\n${was.replace('word5 ', 'green5 ')}\n\n## Changes\n- word5 became green5`;
  const n = as.versions.length;
  await engine.giveFloor(g.id, b.id, 'Make word 5 green.', { edit: as.id });
  check(`an edit that lists what it changed is current at once${tag}`, as.versions.length === n + 1 && !as.pending && as.versions.at(-1).diff.unlisted === 0 && now().includes('green5'), JSON.stringify([as.pending?.diff, as.versions.at(-1).diff]));

  await engine.assetControl(g.id, { assetId: as.id, op: 'retire' });
  const left = tree(dir).filter((f) => !f.startsWith('.git/') && /budget/i.test(f) && !/_superseded/.test(f));
  check(`a retired delivery leaves no live file, and the manifest says so${tag}`, !left.length && /## Retired[\s\S]*05-Budget/.test(get(at(), 'manifest.md')) && get(at(), `assets/_superseded/05-Budget_v${n + 1}.md`)?.includes('green5'), left.join('|'));
  calls = []; script = () => 'Ok.'; await engine.giveFloor(g.id, a.id);
  check(`seats are no longer pointed at it${tag}`, !/“05-Budget” by/.test(calls[0].prompt));
  await engine.assetControl(g.id, { assetId: as.id, op: 'restore' });
  check(`and it can be brought back${tag}`, now().includes('green5') && !as.retired && get(at(), `assets/_superseded/05-Budget_v${n + 1}.md`) === null, tree(at()).join('|'));
}
{
  // a file the chair has changed since is never removed
  const dir = path.join(tmp, 'mine'); fs.mkdirSync(dir, { recursive: true });
  const g = engine.create({ title: 'Mine', styleId: 'roundtable', workspace: dir, settings: { floor: 'round' }, seats: [{ provider: 'codex', name: 'Ada', role: 'Writer', build: true }] });
  script = (o) => { fs.writeFileSync(path.join(o.cwd, 'Plan.md'), `# Plan\n${words(60)}`); return 'Saved. [[ASSET: Plan]]'; };
  await engine.giveFloor(g.id, g.seats[0].id, 'The plan.');
  fs.appendFileSync(path.join(dir, 'Plan.md'), '\nThe chair\'s own line.');
  script = () => `[[ASSET: Plan]]\n# Plan\n${words(70, 'new')}`;
  await engine.giveFloor(g.id, g.seats[0].id, 'Again.');
  check('an older copy the chair has changed is left where it is, and the room says so', /own line/.test(get(dir, 'Plan.md')) && g.transcript.some((q) => q.event === 'kept' && /left where it is/.test(q.text)));
}

{
  // seen with real Claude Code seats: remarks around the piece were saved as part of it, and made a listed edit look silent
  const g = engine.create({ title: 'Remarks', styleId: 'roundtable', settings: { floor: 'round' }, seats: [{ provider: 'claude', name: 'Ada', role: 'Writer' }, { provider: 'claude', name: 'Bo', role: 'Editor' }] });
  const [a, b] = g.seats, text = () => bundleFiles(g).find((f) => /^assets\/[^_][^/]*Timeline\.md$/.test(f.path)).text;
  script = () => `The folder is empty, so I wrote this from the brief.\n\n[[ASSET: Timeline]]\n- 09:00 red flag. ${words(40)}\n- 10:00 race.\n\n@Bo, please check the last line.\n\n[[DID: timeline]]`;
  await engine.giveFloor(g.id, a.id, 'Write the timeline.', { quiet: true });
  check('what a seat says to the room around a piece stays out of its file', /red flag/.test(text()) && !/folder is empty|please check/.test(text()) && /folder is empty/.test(g.transcript.find((x) => x.id === g.assets[0].msgId).text), text());
  script = () => `I made the one change. A green flag usually means go, so the hold now reads backwards.\n\n[[ASSET: Timeline]]\n- 09:00 green flag. ${words(40)}\n- 10:00 race.\n\n## Changes\n- 09:00: "red flag" is now "green flag"`;
  await engine.giveFloor(g.id, b.id, 'Make the flag green.', { edit: g.assets[0].id, quiet: true });
  check('and do not count as changes the seat left off its list', g.assets[0].versions.length === 2 && !g.assets[0].pending && g.assets[0].versions[1].diff.changes === 1 && !/means go/.test(text()), JSON.stringify(g.assets[0].pending?.diff || g.assets[0].versions.at(-1).diff));
}

// ---------------------------------------------------------------- comparing two versions
{
  const body = '# Notes\n*Ada · **version 1***\n\n- He folds the map away and keeps the key.\n- The bus is at nine.\n- He did not sign the form.';
  const diff = (to, list = '') => compareVersions(body, `${to}${list ? `\n\n## Changes\n${list}` : ''}`);
  let c = diff(body.replace('version 1', 'version 2').replace(' and keeps the key', '').replace('nine', 'ten'), '- The bus moved from nine to ten.');
  check('a listed change and a silent one are told apart', c.changes.length === 2 && c.unlisted === 1 && /map/.test(c.changes.find((x) => !x.listed).before));
  c = diff(body.replace('did not sign', 'did sign'), '- Nothing else touched.');
  check('dropping one small word like “not” is a change, and unlisted', c.changes.length === 1 && c.unlisted === 1);
  check('a new version number and spacing are not changes', diff(body.replace('version 1', 'version 2').replace(/\n- /g, '\n\n* ')).changes.length === 0);
  c = compareVersions('Beat 7. Beat 8. Beat 9.', 'Drum 7. Beat 8. Silence 9.\n\n## Changes\n- Beat 7 is now drum 7');
  check('a silent edit does not pass because its old word is on the list for another change', c.unlisted === 1, JSON.stringify(c.changes));
  check('a scene heading with “change” in it does not hide what is under it', compareVersions('## Costume changes\nRed coat.', '## Costume changes\nBlue coat.').unlisted > 0);
}

// ---------------------------------------------------------------- the record: export any time
fs.appendFileSync(path.join(root, 'assets', '01_Scene 12 the café.md'), '\nMy own margin note.');
m.asks.push({ id: 'q1', from: bo.id, text: 'Colour or black and white?', open: true, ts: Date.now() });
script = () => 'Noted. [[PASS]]';
await engine.say(m.id, 'Colour. Final.');
script = (o) => (nameIn(o) === 'Ada' ? 'For it. [[VOTE: 1]]' : nameIn(o) === 'Bo' ? { ok: false, kind: 'failed', error: 'no answer' } : 'Against. [[VOTE: 2]]');
await engine.vote(m.id, { question: 'Shoot in colour?', options: ['Aye', 'No'], visibility: 'open' });
const v = m.votes[0];
check('a ballot that fails counts as absent, not spoiled', v.result.absent === 1 && v.result.spoiled === 0 && /2 cast \/ 1 absent/.test(v.text) && v.absent[0] === bo.id, v.text);
script = () => 'Fine. [[PASS]]';
const x = await engine.exportFiles(m.id);
check('Export writes the whole record at any time', x.dir === root && ['minutes.md', 'decisions.md', 'actions.md', 'pickups.md'].every((f) => get(root, f)), tree(root).join('|'));
check('decisions.md has the vote with its scores and who was absent', /Aye: 1/.test(get(root, 'decisions.md')) && /\*\*Bo:\*\* absent/.test(get(root, 'decisions.md')));
check("decisions.md has the chair's ruling next to the question", /Bo asked:\*\* Colour or black and white\?\n\s+\*\*Chair:\*\* Colour\. Final\./.test(get(root, 'decisions.md')));
check('a delivery someone edited is kept with the older versions, and one copy stays live', /margin note/.test(get(root, 'assets/_superseded/01_Scene 12 the café (edited).md') || '') && !/margin note/.test(get(root, 'assets/01_Scene 12 the café.md')) && !tree(root).some((f) => /^assets\/[^/]*edited/.test(f)));
const n1 = tree(root).length; await engine.exportFiles(m.id);
check('exporting twice makes no second copies', tree(root).length === n1);
const z = zip(bundleFiles(m));
const names = []; let at = z.readUInt32LE(z.length - 6);
let zipOk = true;
for (let i = 0; i < z.readUInt16LE(z.length - 12); i++) {
  const nl = z.readUInt16LE(at + 28), off = z.readUInt32LE(at + 42), size = z.readUInt32LE(at + 20);
  const name = z.subarray(at + 46, at + 46 + nl).toString('utf8'); names.push(name);
  const start = off + 30 + z.readUInt16LE(off + 26);
  if (zlib.inflateRawSync(z.subarray(start, start + size)).toString('utf8') !== bundleFiles(m).find((f) => f.path === name)?.text) zipOk = false;
  at += 46 + nl;
}
check('the .zip holds the same files, and they unpack', zipOk && names.includes('minutes.md') && names.includes('assets/01_Scene 12 the café.md'), names.join('|'));
fs.writeFileSync(path.join(tmp, 'record.zip'), z);
config.data.filesDir = path.join(tmp, 'All records');
const y = await engine.exportFiles(m.id);
check('one folder for all meetings can be chosen instead', y.dir === path.join(tmp, 'All records', m.filesFolder) && !!get(y.dir, 'minutes.md'));
config.data.filesDir = null;
const talk = engine.create({ title: 'CON', styleId: 'roundtable', seats: [{ provider: 'claude', name: 'Ada', role: 'Writer' }] });
script = () => `${words(60)} [[ASSET: a/b:c*?]]`;
await engine.giveFloor(talk.id, talk.seats[0].id, 'Write it.');
check('without a project folder, files go to the save folder', tree(path.join(tmp, 'exports')).some((f) => /CON file\/assets\/01_a b c\.md$/.test(f)), tree(path.join(tmp, 'exports')).join('|'));
check('names Windows refuses are made safe', safeName('nul') === 'nul file' && safeName(' . ') === 'Untitled' && safeName('Who? What: <1>') === 'Who What 1' && safeName(`${'long '.repeat(40)}`).length <= 80);

// ---------------------------------------------------------------- the working copy inside a meeting
const drive = path.join(tmp, 'My Drive', 'Film');
edit(drive, 'script.md', 'Draft 1');
const f = engine.create({ title: 'Film', styleId: 'roundtable', workspace: drive, settings: { floor: 'round', autoRounds: 1 }, seats: [{ provider: 'codex', name: 'Bo', role: 'Writer', build: true }, { provider: 'codex', name: 'Di', role: 'Reader' }] });
calls = [];
script = (o) => {
  if (o.cwd === drive) return { ok: false, kind: 'sandbox', error: `Codex CLI cannot use the folder ${drive}: its sandbox failed there (helper_unknown_error)` };
  if (o.files === 'write') { fs.writeFileSync(path.join(o.cwd, 'scene é.md'), `from ${nameIn(o)}: ${fs.readFileSync(path.join(o.cwd, 'script.md'), 'utf8')}`); return 'Wrote the scene. [[ASSET: scene é.md]]'; }
  return 'Read it. All good.';
};
await engine.say(f.id, '@all Get going.');
check("a turn whose sandbox cannot use the folder switches the seats to a copy and tries again", !!f.workCopy && f.transcript.some((q) => q.event === 'workcopy' && /its sandbox failed there/.test(q.text)) && !f.transcript.some((q) => q.kind === 'error'), f.transcript.map((q) => q.text.slice(0, 60)).join(' | '));
check('seats that fail together all try again in the copy', ['Bo', 'Di'].every((n) => f.transcript.some((q) => q.kind === 'msg' && f.seats.find((s) => s.id === q.from)?.name === n)));
check("what a seat writes in the copy lands in the project folder", get(drive, 'scene é.md') === 'from Bo: Draft 1', tree(drive).join('|'));
check("and is shown as that seat's change, without git", f.transcript.find((q) => q.changed)?.changed.map((c) => c.path).join() === 'scene é.md');
check('seats are briefed with the folder they really work in', calls.at(-1).prompt.includes(f.workCopy.dir) && !calls.at(-1).prompt.includes(`${drive}\n`));
check('the asset points at the file the seat made', f.assets[0]?.file === 'scene é.md', f.assets[0]?.file);
edit(drive, 'script.md', 'Draft 2, by the chair');
script = (o) => (o.files === 'write' ? `Saw: ${fs.readFileSync(path.join(o.cwd, 'script.md'), 'utf8')}` : 'OK. [[PASS]]');
await engine.giveFloor(f.id, f.seats[0].id);
check("the chair's edits in the project folder reach the next turn", f.transcript.at(-1).text === 'Saw: Draft 2, by the chair', f.transcript.at(-1).text);

script = (o) => { const at = o.cwd.split(path.sep).join('/'); return `See [the scene](<${at}/scene é.md>), [again](file:///${encodeURI(`${at}/scene é.md`).replace(/^\//, '')}) and \`${path.join(o.cwd, 'script.md')}\`, all in ${o.cwd}.`; };
await engine.giveFloor(f.id, f.seats[1].id);
check('links into the copy become places in the project, so the minutes make sense anywhere', f.transcript.at(-1).text === `See [the scene](<scene é.md>), [again](${encodeURI('scene é.md')}) and \`script.md\`, all in ${drive}.`, f.transcript.at(-1).text);

script = () => '[[DID: Added a second sentence to scene é.md]]';
await engine.giveFloor(f.id, f.seats[0].id);
check('a reply that is only a work note is shown, not left blank', f.transcript.at(-1).text === 'Added a second sentence to scene é.md' && f.seats[0].work.did === 'Added a second sentence to scene é.md', f.transcript.at(-1).text);

// ---------------------------------------------------------------- minutes read back
const md = minutesMarkdown({ ...m, list: [{ text: 'Closed one', by: ada.id, done: true }, { text: 'Parked idea', by: bo.id, done: true, archived: 1, archivedOpen: true }], actions: [{ text: 'Do it', by: ada.id, done: false }] });
const back = parseMinutes(md);
check('minutes show an item set aside as open, not finished', /- \[ \] Parked idea \(set aside\) \(proposed by Bo\)/.test(md) && /- \[x\] Closed one/.test(md));
check('a versioned asset reads back from the minutes', back.assets.some((a) => a.title === 'Scene 12: the café' && a.from === 'Bo' && a.words > 0), JSON.stringify(back.assets));
const again = engine.importMeeting(meetingFromMinutes(back, null, (p) => `${p}${Math.random().toString(36).slice(2)}`));
check('an item set aside is still set aside after importing the minutes', again.list.some((i) => i.text === 'Parked idea' && i.archivedOpen && i.done) && !again.list.some((i) => i.text === 'Closed one' && i.archivedOpen));

console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'ALL PASS');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
