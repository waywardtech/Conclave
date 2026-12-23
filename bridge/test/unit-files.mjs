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
check('it is saved as Markdown in the project folder the moment it arrives', tree(root).join('|') === 'assets/01_Scene 12 the café.md', tree(root).join('|'));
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
check('the same title from another seat is its own asset', m.assets.length === 2 && m.assets[1].from === bo.id);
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
  await engine.giveFloor(g.id, b.id, 'Deliver the ledger and the copy.');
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

// ---------------------------------------------------------------- the record: export any time
fs.appendFileSync(path.join(root, 'assets', '02_Scene 12 the café.md'), '\nMy own margin note.');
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
check('a file someone edited is kept beside the fresh one', /margin note/.test(get(root, 'assets/02_Scene 12 the café (edited).md') || '') && !/margin note/.test(get(root, 'assets/02_Scene 12 the café.md')));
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
check('a versioned asset reads back from the minutes', back.assets.some((a) => a.title === 'Scene 12: the café' && a.from === 'Ada' && a.words > 0), JSON.stringify(back.assets));
const again = engine.importMeeting(meetingFromMinutes(back, null, (p) => `${p}${Math.random().toString(36).slice(2)}`));
check('an item set aside is still set aside after importing the minutes', again.list.some((i) => i.text === 'Parked idea' && i.archivedOpen && i.done) && !again.list.some((i) => i.text === 'Closed one' && i.archivedOpen));

console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'ALL PASS');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
