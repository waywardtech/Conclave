// The room's working features, driven through the real engine with a scripted stand-in for the AI
// apps: switching a seat's app with a handoff, dismissing and readmitting, role changes and swaps,
// flipchart pages, work lines, the facilitator's lists and files, rounds without the chair, clear
// asks for the chair, and the persona library with its sigils. Usage: node bridge/test/unit-room.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../engine.mjs';
import { Usage } from '../usage.mjs';
import { minutesMarkdown } from '../minutes.mjs';
import { readyPersonas, getPersona, PERSONA_DISCLAIMER } from '../../lib/personas.js';
import { sigilSvg, fallbackSigil } from '../../lib/sigils.js';
import { parseMinutes } from '../../lib/minutes.js';

const fails = [];
const check = (l, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${l}${d ? ' · ' + d : ''}`); if (!ok) fails.push(l); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-room-'));
const store = { loadAll: () => [], save() {}, saveNow() {}, remove() {}, workDir: path.join(tmp, 'work'), filesDir: path.join(tmp, 'exports'), copiesDir: path.join(tmp, 'copies'), lastError: null, writeMinutes: () => path.join(tmp, 'minutes.md') };
const config = { get: () => ({ timeoutSec: 30 }) };

let calls = [];
let script = () => 'Fine. [[PASS]]';
const askFn = async (o) => {
  calls.push(o);
  const t = await script(o);
  if (t instanceof Error) return { ok: false, kind: 'failed', error: t.message };
  return { ok: true, text: t, ms: 3 };
};
const engine = new Engine({ store, config, askFn });
const nameIn = (o) => (o.prompt.match(/- Your name: (.+)/) || [])[1];
const turnOf = (o) => (o.prompt.split('## Your turn now')[1] || '');

// ---- what two 18-seat meetings asked for: decisions that hold, and carrying on when an app fails
{
  engine.retryWait = 5;
  const r = engine.create({ title: 'Rules', styleId: 'roundtable', agenda: 'One\nTwo\nThree\nFour', workspace: path.join(tmp, 'rules'), settings: { floor: 'chair', testRun: true }, seats: [{ provider: 'claude', name: 'Ada', role: 'Writer' }, { provider: 'codex', name: 'Bo', role: 'Editor' }, { provider: 'codex', name: 'Cy', role: 'Producer' }] });
  const [a, b, c] = r.seats, last = () => r.transcript.at(-1).text;
  script = (o) => (nameIn(o) === 'Ada' ? 'Blocked. [[ASK: Is the Friday deadline cleared for the hallway scene?]]' : 'Fine.');
  await engine.giveFloor(r.id, a.id);
  await engine.giveFloor(r.id, a.id);
  check('a question that is already waiting is not put to the chair twice', r.asks.length === 1);
  script = () => 'Understood.';
  await engine.say(r.id, '@Ada Yes, Friday is cleared.');
  check("the chair's answer becomes a numbered ruling with its question", r.rulings.length === 1 && r.rulings[0].n === 1 && /Friday deadline/.test(r.rulings[0].asks[0].text));
  calls = []; script = () => 'Hm. [[ASK: Is the Friday deadline cleared for the hallway scene?]]';
  await engine.giveFloor(r.id, b.id);
  check('every seat is given the rulings, and told they are hypothetical in a test run', /ruling 1\. Asked: .*Friday deadline.*Yes, Friday is cleared/.test(calls[0].prompt) && /TEST RUN/.test(calls[0].prompt) && /hypothetical: this is a test run/.test(calls[0].prompt));
  check('a question a ruling already answers does not go to the chair again', !r.asks.some((x) => x.open) && r.transcript.some((x) => x.event === 'ruled' && /Ruling 1/.test(x.text)));
  script = () => 'Hm. [[ASK: Is the Friday deadline cleared for the hallway scene now that the venue has withdrawn its permission?]]';
  await engine.giveFloor(r.id, b.id);
  check('the same question with something new in it does', r.asks.filter((x) => x.open).length === 1);
  engine.patchMeeting(r.id, { ruling: { id: r.rulings[0].id, text: 'Friday stands after all.' } });
  calls = []; script = () => 'Ok.'; await engine.giveFloor(r.id, c.id);
  check('a replaced ruling is no longer given to seats, and stays in the record', /ruling 2\..*Friday stands/.test(calls[0].prompt) && !/ruling 1\./.test(calls[0].prompt) && r.rulings.length === 2);

  await engine.say(r.id, '@Ada OK, next item. What do we need?');
  check('“Next item” from the chair moves the agenda', r.agenda[0].done && !r.agenda[1].done);
  await engine.say(r.id, "@Ada Let's move on to item 4.");
  check('so does “move on to item 4”', r.agenda[2].done && !r.agenda[3].done);
  await engine.say(r.id, "@Ada Don't move on yet. Move on from the joke in line two.");
  await engine.say(r.id, '@Ada Item 4 is weak.');
  check('other sentences about moving on do not', !r.agenda[3].done);

  engine.patchSeat(r.id, a.id, { build: true });
  check('turning building on is said in the room', /Ada can now create and change files/.test(last()));
  engine.patchSeat(r.id, a.id, { build: false });
  check('and turning it off', /Ada can no longer change project files/.test(last()));
  calls = []; await engine.giveFloor(r.id, b.id, 'Fix the script.', { build: true });
  check('files can be opened for one piece of work only', calls[0].files === 'write' && /READ and WRITE/.test(calls[0].prompt) && !b.build);
  calls = []; await engine.giveFloor(r.id, b.id);
  check('the next turn is read-only again', calls[0].files === 'read');
  check('assigned work gets at least ten minutes', await (async () => { calls = []; await engine.giveFloor(r.id, a.id, 'Audit it.'); return calls[0].timeoutMs === 600000; })(), String(calls[0]?.timeoutMs));

  const askReal = engine.ask; let n = 0;
  engine.ask = async (o) => { calls.push(o); return n++ ? { ok: true, text: 'Back again.', ms: 1 } : { ok: false, kind: 'failed', reason: 'memory', error: 'out of memory' }; };
  calls = []; await engine.giveFloor(r.id, a.id);
  check('an app that ran out of memory is tried once more by itself', calls.length === 2 && /Back again/.test(last()) && !r.transcript.some((x) => x.kind === 'error'));
  engine.ask = async (o) => { calls.push(o); return { ok: false, kind: 'timeout', error: 'did not answer within 600s' }; };
  await engine.giveFloor(r.id, a.id, 'Audit all of it.');
  const slow = r.transcript.findLast((x) => x.retry);
  calls = []; engine.ask = async (o) => { calls.push(o); return { ok: true, text: `Part one. ${'word '.repeat(60)}`, ms: 1 }; };
  const before = r.tasks.at(-1).status; await engine.retry(r.id, slow.id);
  check('Retry after running out of time gives twice as long and asks for parts', calls[0].timeoutMs === 1200000 && /Work in parts/.test(calls[0].prompt) && before === 'missing' && r.tasks.at(-1).status === 'delivered', String(calls[0]?.timeoutMs));

  engine.ask = async () => ({ ok: false, kind: 'failed', reason: 'credits', error: 'out of credits' });
  await engine.giveFloor(r.id, b.id);
  check('an app that has run out is reported with every seat on it', JSON.stringify(engine.appsOut(r).map((x) => [x.provider, x.reason, x.seats.length])) === '[["codex","credits",2]]');
  engine.ask = askReal; calls = [];
  await engine.moveSeats(r.id, 'codex', 'claude');
  check('all its seats move at once, without asking the app that failed', b.provider === 'claude' && c.provider === 'claude' && b.handoff.source === 'record' && !calls.length && !engine.appsOut(r).length);

  let release; script = (o) => (nameIn(o) === 'Ada' ? new Promise((res) => { release = () => res('Finished my turn. @Bo over to you.'); }) : 'Should not run.');
  const going = engine.giveFloor(r.id, a.id); while (!release) await new Promise((res) => setTimeout(res, 5));
  const waiting = engine.giveFloor(r.id, a.id, 'Then this.');
  engine.hold(r.id); calls = []; release(); await Promise.all([going, waiting]);
  check('Pause lets the running turn finish and starts nothing else', r.transcript.some((x) => /Finished my turn/.test(x.text)) && !calls.length && r.paused?.reason === 'chair' && r.tasks.at(-1).status === 'missing');

  script = (o) => (nameIn(o) === 'Ada' ? 'I hold my vote in reserve for a deadlock.' : nameIn(o) === 'Bo' ? 'For. [[VOTE: 1]]' : 'I like tea.');
  await engine.vote(r.id, { question: 'Lock?', options: ['Aye', 'No'] });
  check('an abstention is not called spoiled, and a spoiled ballot shows what was said', r.votes[0].result.abstained === 1 && r.votes[0].result.spoiled === 1 && r.transcript.some((x) => x.kind === 'ballot' && /I like tea\.[\s\S]*spoiled \(no choice/.test(x.text)), r.votes[0].text);
  script = () => 'Fine. [[PASS]]';
  await engine.adjourn(r.id);
  check('adjourning names the assigned work that never arrived', r.transcript.some((x) => x.event === 'missing' && /Then this/.test(x.text)));
  await engine.convene(r.id, { seatIds: [a.id], rollcall: false });
  check('a meeting can be resumed with only some seats', !a.muted && b.muted && c.muted && r.status === 'open');
  const copy = engine.importMeeting(JSON.parse(JSON.stringify(r)));
  check('rulings survive an export and import', copy.rulings.length === r.rulings.length && copy.seats.some((s) => s.id === copy.rulings[0].asks[0].from) && copy.settings.testRun);
  calls = []; script = () => 'Fine. [[PASS]]';
}

// ---- what the third production run asked for: warnings before a limit, signatures, and an agenda that moves once
{
  const usage = new Usage(), e = new Engine({ store, config, askFn, usage }), hour = 3600000, now = Date.now();
  for (let i = 0; i < 10; i++) usage.add('claude', { ok: true, ts: now - 30 * hour + i });
  usage.add('claude', { ok: false, reason: 'limit', ts: now - 30 * hour + 20 });
  usage.add('claude', { ok: false, reason: 'limit', ts: now - 30 * hour + 21 });
  check('the calls before a limit are remembered, and seats failing together count once', usage.of('claude').stop.calls === 10 && usage.of('claude').calls === 0);
  const back = new Usage(); back.load(`${Array.from({ length: 6 }, (_, i) => JSON.stringify({ t: new Date(now - i * 1000 - 5000).toISOString(), event: 'call', provider: 'codex', ok: true })).join('\n')}\n${JSON.stringify({ t: new Date(now).toISOString(), event: 'call', provider: 'codex', ok: false, reason: 'limit' })}\n{"t":"cut`);
  check('they are read back from the diagnostics log', back.of('codex').stop.calls === 6);
  const r = e.create({ title: 'Limits', styleId: 'roundtable', agenda: 'One\nTwo\nThree\nFour', workspace: path.join(tmp, 'limits'), settings: { floor: 'chair' }, seats: [{ provider: 'claude', name: 'Ada', role: 'Writer', facilitator: true }, { provider: 'claude', name: 'Bo', role: 'Editor' }, { provider: 'codex', name: 'Cy', role: 'Producer' }] });
  const [a, b, c] = r.seats, seen = (ev) => r.transcript.filter((x) => x.event === ev);
  script = () => 'Fine.';
  for (let i = 0; i < 7; i++) await e.giveFloor(r.id, a.id, 'Say one thing.', { chat: true });
  check('no warning while an app is well short of where it stopped', !seen('near-limit').length);
  await e.giveFloor(r.id, b.id, 'And another.', { chat: true });
  await e.giveFloor(r.id, b.id, 'And another.', { chat: true });
  check('the chair is warned once before an app reaches where it last stopped', seen('near-limit').length === 1 && /Claude Code may be close to its usage limit.*stopped after 10/.test(seen('near-limit')[0].text) && e.view(r).appUse.find((u) => u.provider === 'claude').near, seen('near-limit')[0]?.text);
  const real = e.ask; e.ask = async () => ({ ok: false, kind: 'failed', reason: 'limit', error: 'hit a usage limit' });
  await e.giveFloor(r.id, a.id, `The whole brief. ${'detail '.repeat(700)}END`);
  e.ask = real;
  check('one seat meeting a limit marks every seat on that app', a.outOf === 'limit' && b.outOf === 'limit' && !c.outOf);
  calls = []; await e.giveFloor(r.id, c.id);
  check('and the others are told not to hand those seats work', /Cannot take work right now: Ada \(on an app that has hit its usage limit\), Bo/.test(calls[0].prompt));
  await e.moveSeats(r.id, 'claude', 'codex');
  check('moving the seats takes each open job with its full brief', !a.outOf && !b.outOf && /END/.test(a.handoff.text) && /1 unfinished assignment moved/.test(r.transcript.findLast((x) => /^Moved 2 seats/.test(x.text)).text));

  calls = []; script = () => `[[ASSET: 14 addendum]]\nCONFIRMED. ${'word '.repeat(60)} @Cy what do you think?`;
  const said = () => r.transcript.filter((x) => x.kind === 'msg').length, n0 = said();
  await e.giveFloor(r.id, b.id, 'Check it.', { chat: true, quiet: true });
  check('“Answer in the chat” saves no delivery, and still counts as done', !r.assets.length && r.tasks.at(-1).status === 'delivered' && /Reply in the chat only/.test(calls[0].prompt) && !/Put \[\[ASSET/.test(calls[0].prompt));
  check('“No discussion afterwards” stops the seats it mentions from replying', said() === n0 + 1 && calls.length === 1);

  script = () => `[[ASSET: 02-Map]]\n${'map '.repeat(60)}`;
  await e.giveFloor(r.id, b.id, 'Write the map.');
  script = () => 'Read it all. [[SIGN: 02-Map | CONFIRMED]]';
  await e.giveFloor(r.id, c.id, 'Sign the map.', { chat: true });
  check('a signature names the version it covers', r.signs.length === 1 && r.signs[0].version === 1 && r.signs[0].verdict === 'CONFIRMED');
  script = () => 'For. [[VOTE: 1]]'; await e.vote(r.id, { question: 'Lock it?', options: ['Aye', 'No'] });
  let free; script = (o) => (nameIn(o) === 'Cy' ? new Promise((res) => { free = () => res('Signed. [[SIGN: 02 | NOT CONFIRMED]]'); }) : `[[ASSET: 02-Map]]\n${'map '.repeat(60)} later\n\n## Changes\n- added later`);
  const slowSign = e.giveFloor(r.id, c.id, 'Sign again.', { chat: true }); while (!free) await new Promise((res) => setTimeout(res, 5));
  await e.giveFloor(r.id, b.id, 'Add a word.');
  free(); await slowSign;
  check('a signature given while the file was changing covers the version the seat read', r.signs.length === 1 && r.signs[0].version === 1 && r.assets[0].versions.length === 2 && r.signs[0].verdict === 'NOT CONFIRMED');
  await e.exportFiles(r.id);
  const read = (f) => fs.readFileSync(path.join(r.workspace, 'Meetings', r.filesFolder, f), 'utf8');
  check('the manifest and decisions show signatures and votes that are out of date', /version 1 \(OUT OF DATE\)/.test(read('manifest.md')) && /02-Map version 1 \(OUT OF DATE: now version 2\)/.test(read('decisions.md')));
  const copy = e.importMeeting(JSON.parse(JSON.stringify(r)));
  check('signatures survive an export and import', copy.signs[0]?.seatId === copy.seats[2].id && copy.assets[0].versions[1].from === copy.seats[1].id);

  script = () => 'All covered. [[NEXT]]';
  await e.giveFloor(r.id, a.id);
  const on = () => r.agenda.filter((x) => x.done).length;
  check('the facilitator moves the agenda on', on() === 1);
  script = () => 'Fine.'; await e.say(r.id, '@Ada Next item.');
  check('the chair moving it on moments later is asked first, so no item is skipped', on() === 1 && !!r.moveAsk && seen('move-ask').length === 1);
  e.patchMeeting(r.id, { stayItem: true });
  check('staying clears the question', on() === 1 && !r.moveAsk);
  await e.say(r.id, '@Ada Next item.');
  check('and after that the chair can move it on', on() === 2);
  let done; script = (o) => (nameIn(o) === 'Bo' ? new Promise((res) => { done = () => res('Here. ' + 'word '.repeat(40)); }) : 'Moving on. [[NEXT]]');
  r.moved.ts = 0;
  const job = e.giveFloor(r.id, b.id, 'A long audit.'); while (!done) await new Promise((res) => setTimeout(res, 5));
  await e.giveFloor(r.id, a.id);
  check('the agenda does not leave work behind without asking', on() === 2 && /still being done by Bo/.test(r.moveAsk?.text || ''));
  e.patchMeeting(r.id, { nextItem: true }); done(); await job;
  check('the chair can move it on anyway', on() === 3 && !r.moveAsk);

  const long = `Rule: ${'a long ruling '.repeat(80)}END`;
  e.patchMeeting(r.id, { ruling: { text: long } });
  check('a ruling is shown whole in the room', r.transcript.at(-1).text.endsWith('END'));
  r.actions.push({ id: 't1', text: 'Ship the map', by: a.id, owner: b.id, done: false }, { id: 't2', text: 'Call the venue', by: a.id, owner: c.id, done: false });
  calls = []; script = (o) => (nameIn(o) === 'Bo' ? 'Pickup: all done. [[DONE: action 1]] [[DONE: action 2]]' : 'Pickup: the venue has not answered.');
  await e.adjourn(r.id);
  check('adjourning asks owners to close finished actions, and each can close only its own', r.actions[0].done && !r.actions[1].done && calls.some((o) => nameIn(o) === 'Bo' && /action 1\. Ship the map/.test(o.prompt)), JSON.stringify(r.actions.map((x) => x.done)));
  script = () => 'Fine. [[PASS]]'; calls = [];
}

// ---- persona library and sigils
const ready = readyPersonas();
const stock = ready.filter((p) => p.kind && p.kind !== 'custom');
check('30 stock personas: archetypes, history, myth and fiction', stock.length >= 30 && ['archetype', 'historical', 'myth', 'fiction'].every((k) => stock.some((p) => p.kind === k)), `${stock.length}`);
check('every ready persona has a sigil with a shape, two colours and a glyph', ready.every((p) => p.sigil?.shape && p.sigil.a && p.sigil.b && p.sigil.glyph));
check('persona ids are unique', new Set(ready.map((p) => p.id)).size === ready.length);
check('sigils are distinct at a glance', new Set(ready.map((p) => JSON.stringify(p.sigil))).size === ready.length);
const svg = sigilSvg(getPersona('socrates').sigil, { label: 'Socrates', id: 'socrates' });
check('a sigil renders as a small labelled SVG', /^<svg class="sigil"/.test(svg) && /aria-label="Socrates"/.test(svg) && /linearGradient/.test(svg));
check('anything without a sigil gets a steady fallback', JSON.stringify(fallbackSigil('x1')) === JSON.stringify(fallbackSigil('x1')));
check('the disclaimer says personas are not the real people', /not those people/.test(PERSONA_DISCLAIMER));

// ---- a meeting with a facilitator and a project folder
const ws = path.join(tmp, 'project');
fs.mkdirSync(path.join(ws, 'docs'), { recursive: true });
fs.writeFileSync(path.join(ws, 'docs', 'plan.md'), '# Plan');
const m = engine.create({
  title: 'Run-through', styleId: 'roundtable', agenda: 'Scope\nArt\nShip', workspace: ws, settings: { floor: 'round', autoRounds: 3 },
  seats: [
    { provider: 'claude', name: 'Ada', role: 'Designer' },
    { provider: 'gemini', name: 'Bo', role: 'Engineer', personaId: 'socrates' },
    { provider: 'codex', name: 'Cy', role: 'Producer', facilitator: true },
  ],
});
const [ada, bo, cy] = m.seats;
check('a new meeting starts its flipchart on the first agenda item', m.pages.length === 1 && m.pages[0].title === 'Scope' && m.page === m.pages[0].id);
check('a new meeting keeps going for the rounds it was given', m.settings.autoRounds === 3);

// ---- rounds without the chair, then a clear pause
calls = [];
script = (o) => (nameIn(o) === 'Cy'
  ? 'On it. [[ACTION: @Bo — write the parser]] [[PAGE: Art direction]] [[BOARD: Palette agreed]] [[FILE: docs/plan.md — in review]] [[DOING: chasing actions]]'
  : `Did a thing. [[DID: read the brief]] [[DOING: sketching]] [[NEXTUP: show the sketch]]`);
await engine.say(m.id, 'Kick off, everyone.');
const turnsPerSeat = calls.filter((c) => nameIn(c) === 'Ada').length;
check('after the chair speaks, the room works three rounds', turnsPerSeat === 3, `${turnsPerSeat}`);
check('rounds after the first are led as work without the chair', calls.some((c) => /carries on without the chair \(round 2 of 3\)/.test(turnOf(c))));
check('the room then pauses and says why', m.paused?.reason === 'rounds' && m.transcript.at(-1).event === 'paused' && /Paused after 3 rounds/.test(m.transcript.at(-1).text));
check('work lines show what each seat did, is doing and will do', ada.work?.did === 'read the brief' && ada.work?.doing === 'sketching' && ada.work?.next === 'show the sketch');
check('work tags stay out of the transcript text', !m.transcript.some((x) => /\[\[(DID|DOING|NEXTUP)/.test(x.text || '')));
check('[[PAGE]] turns to a new flipchart page and [[BOARD]] writes on it', m.pages.length === 2 && m.pages.find((p) => p.id === m.page)?.title === 'Art direction' && m.board === 'Palette agreed');
check('the old page is kept', m.pages[0].title === 'Scope');
check('an action naming a seat gets that seat as owner', m.actions[0]?.owner === bo.id);
check('the facilitator can record a file state', m.fileNotes['docs/plan.md']?.status === 'in review');

// the facilitator's own prompt: numbered lists to work, the files with who changed them
const facPrompt = calls.filter((c) => nameIn(c) === 'Cy').at(-1).prompt;
check('the facilitator is given the open actions by number, with owners', /action 1\. @Bo — write the parser \(owner: Bo\)/.test(facPrompt));
check('the facilitator is given the project files and their state', /docs\/plan\.md · 6 B · not changed in this meeting · state: in review/.test(facPrompt));
check('the facilitator is told to chase, close and steward files', /Work the lists every turn/.test(facPrompt) && /\[\[DONE: action 2\]\]/.test(facPrompt) && /file steward/.test(facPrompt));
check('other seats see their own open actions', /Your open actions:\n {2}action 1\./.test(calls.filter((c) => nameIn(c) === 'Bo').at(-1).prompt));
check('every seat sees the flipchart page on top and the other pages', /Flipchart, page on top \(2 of 2\): “Art direction”/.test(calls.at(-1).prompt) && /Other flipchart pages: “Scope”/.test(calls.at(-1).prompt));
check('a historical persona is briefed as a sketch, not the real person', /character sketch built from commonly known traits of Socrates/.test(calls.find((c) => nameIn(c) === 'Bo').prompt));
check('seats are told to say less and do more', /Say less, do more/.test(calls[0].prompt));

// ---- [[DONE]] closes items; [[NEXT]] turns to the next subject's page
m.settings.autoRounds = 1;
calls = [];
script = (o) => (nameIn(o) === 'Cy' ? 'Parser is in. [[DONE: action 1]] [[NEXT]]' : '[[PASS]]');
await engine.say(m.id, 'Status?');
check('[[DONE: action 1]] closes the action with a note', m.actions[0].done && m.actions[0].doneBy === cy.id && m.transcript.some((x) => x.event === 'done'));
check('[[NEXT]] moves the agenda and opens a page for the next subject', m.agenda[0].done && m.pages.find((p) => p.id === m.page)?.title === 'Art');
check('with one round set, the room does not pause after the chair', !m.transcript.slice(-3).some((x) => x.event === 'paused'));

// ---- a seat asks the chair: the room stops and says exactly what it needs
m.settings.autoRounds = 5;
calls = [];
script = (o) => (nameIn(o) === 'Ada' ? 'Two palettes are ready. [[ASK: pick palette A or B — the art pass depends on it]]' : 'Working. [[DOING: waiting on palette]]');
await engine.say(m.id, 'Carry on with the art.');
check('[[ASK]] records what the chair is needed for', m.asks.filter((a) => a.open).length === 1 && /palette A or B/.test(m.asks.at(-1).text));
check('the room pauses at once instead of running all five rounds', calls.filter((c) => nameIn(c) === 'Ada').length === 1 && m.paused?.reason === 'ask');
check('the pause says who needs what', /Waiting for you\. Ada asks: pick palette A or B/.test(m.transcript.at(-1).text));
check('the ask shows in the message as a need for the chair', m.transcript.some((x) => /\*\*Needs the chair:\*\* pick palette A or B/.test(x.text || '')));
m.settings.autoRounds = 1;
script = () => '[[PASS]]';
await engine.say(m.id, 'Palette B.');
check('the chair speaking answers the open ask', !m.asks.some((a) => a.open));
check('a round where everyone passes stops with a clear note', m.paused?.reason === 'passed' || m.transcript.some((x) => /Everyone passed/.test(x.text || '')));

// ---- a question to one seat gets its answer and stops there
m.settings.autoRounds = 4;
calls = [];
script = (o) => (nameIn(o) === 'Cy' ? 'docs/plan.md is in review, by nobody yet.' : 'x');
await engine.say(m.id, '@Cy where is the plan, and who has it?');
check('an @mention to one seat is answered by that seat only', calls.length === 1 && nameIn(calls[0]) === 'Cy');
m.settings.autoRounds = 1;

// ---- switching a seat to another app, with a handoff note
calls = [];
script = (o) => (/· handoff\]/.test(o.prompt) ? 'HANDOFF: I own the art pass; palette B chosen; next, finish sketches.' : 'ok');
const done = await engine.switchApp(m.id, ada.id, 'agy');
const handoffCall = calls.find((c) => /· handoff\]/.test(c.prompt));
check('switching asks the old app for a handoff note first', done === true && handoffCall?.provider === 'claude' && /moving your seat to another AI app \(Antigravity CLI\)/.test(handoffCall.prompt));
check('the seat moves: same name and role, new app', ada.provider === 'agy' && ada.name === 'Ada' && ada.role === 'Designer');
check('the room gets a notice of the move', /Ada moved from Claude Code to Antigravity CLI: same seat, same role\. Claude Code wrote the handoff note/.test(m.transcript.at(-1).text));
calls = [];
script = () => 'Picking up. [[DOING: sketches]]';
await engine.giveFloor(m.id, ada.id);
check('the new app is briefed with the handoff note as its memory', calls[0].provider === 'agy' && /## Carrying on from your previous AI app[\s\S]*HANDOFF: I own the art pass/.test(calls[0].prompt));

// an app that is failing cannot write its own note: one is built from the record instead
bo.status = 'error'; bo.lastError = 'usage limit reached';
calls = [];
await engine.switchApp(m.id, bo.id, 'claude');
check('a failing app is not asked; the note is built from the record', !calls.length && bo.handoff.source === 'record' && /You are Bo, Engineer/.test(bo.handoff.text) && bo.status === 'idle');
check('the record note carries the seat\'s work line and last words', /Work line: just did: read the brief; doing: waiting on palette/.test(bo.handoff.text) && /Your last words in the meeting:/.test(bo.handoff.text));
let threw = null;
try { engine.switchApp(m.id, bo.id, 'nope'); } catch (e) { threw = e; }
check('an unknown app is refused', threw?.status === 400);
bo.status = 'thinking';
threw = null;
try { engine.switchApp(m.id, bo.id, 'gemini'); } catch (e) { threw = e; }
check('a seat in the middle of a turn cannot be switched', threw?.status === 409 && /middle of a turn/.test(threw.message));
bo.status = 'idle';

// ---- roles: step in as facilitator, take a stance, swap, and go back
engine.changeRole(m.id, ada.id, { facilitator: true });
check('one seat steps in as facilitator and the other steps out', ada.facilitator && !cy.facilitator && /Ada steps in as facilitator, taking over from Cy/.test(m.transcript.at(-1).text));
engine.changeRole(m.id, bo.id, { role: "Devil's advocate", stance: 'Argue against shipping this week' });
check('a role change keeps the usual role and posts a notice', bo.role === "Devil's advocate" && bo.usualRole === 'Engineer' && /Bo changes role from Engineer to Devil's advocate/.test(m.transcript.at(-1).text));
calls = [];
script = () => 'Against. [[PASS]]';
await engine.giveFloor(m.id, bo.id);
check('the seat is told its role changed, with no rebriefing of the rest', /you were Engineer/.test(calls[0].prompt) && /Your stance for now, set by the chair: Argue against shipping this week/.test(calls[0].prompt));
engine.changeRole(m.id, bo.id, { swapWith: cy.id });
check('two seats can swap roles', cy.role === "Devil's advocate" && cy.stance === 'Argue against shipping this week' && bo.role === 'Producer' && /swap roles/.test(m.transcript.at(-1).text));
engine.changeRole(m.id, cy.id, { restore: true });
check('Back to usual role restores it', cy.role === 'Producer' && !cy.usualRole && !cy.stance);

// ---- dismissing is not muting
engine.patchSeat(m.id, cy.id, { muted: true });
check('a muted seat is still in the room', !cy.removed && m.seats.filter((s) => !s.removed).includes(cy));
engine.patchSeat(m.id, cy.id, { muted: false });
engine.dismiss(m.id, bo.id);
check('dismissing posts an official notice', /📜 Notice: .+ has dismissed Bo \(Producer\) from the meeting/.test(m.transcript.at(-1).text) && m.transcript.at(-1).event === 'dismissed');
calls = [];
script = () => 'ok [[PASS]]';
await engine.say(m.id, 'Next round.');
check('a dismissed seat takes no turns and is not listed to the others', !calls.some((c) => nameIn(c) === 'Bo') && !calls.some((c) => /\n- Bo: /.test(c.prompt)));
const mins = minutesMarkdown(m);
check('the minutes mark the seat as dismissed and still read back', /- Bo: .+ · dismissed/.test(mins) && parseMinutes(mins)?.seats?.find((s) => s.name === 'Bo')?.removed === true);
check('the minutes keep every flipchart page', /## Flipchart/.test(mins) && /### 2\. Art direction/.test(mins));
engine.readmit(m.id, bo.id);
check('a dismissed seat can be readmitted', !bo.removed && /readmitted Bo/.test(m.transcript.at(-1).text));

// ---- the chair's flipchart controls
const first = m.pages[0];
engine.patchMeeting(m.id, { topPage: first.id });
check('the chair can put any page on top', m.page === first.id && m.board === first.text);
engine.patchMeeting(m.id, { page: { id: first.id, text: 'Scope: three levels', title: 'Scope (v2)' } });
check('the chair can edit a page and its subject', first.text === 'Scope: three levels' && first.title === 'Scope (v2)' && m.board === 'Scope: three levels');
engine.patchMeeting(m.id, { newPage: 'Risks' });
check('the chair can start a new page, which goes on top', m.pages.at(-1).title === 'Risks' && m.page === m.pages.at(-1).id);
const n = m.pages.length;
engine.patchMeeting(m.id, { deletePage: m.page });
check('tearing off the page on top puts another one on top', m.pages.length === n - 1 && m.pages.some((p) => p.id === m.page));

// an older meeting with a single whiteboard opens with it as its first page
const { ensureMeeting } = await import('../engine.mjs');
const old = ensureMeeting({ board: 'Old board', agenda: [{ text: 'Intro', done: false }], settings: {}, transcript: [] });
check('an older meeting\'s whiteboard becomes its first flipchart page', old.pages.length === 1 && old.pages[0].text === 'Old board' && old.page === old.pages[0].id && old.settings.autoRounds === 1);

// ---- a room like the Poudre Trail panel: the facilitator on Demo, a real facilitator beside it,
// and two names where one starts with the other
const p = engine.create({
  title: 'Panel', styleId: 'roundtable', agenda: 'Visual assets\nText\nRatings', settings: { floor: 'round', autoRounds: 1 },
  seats: [
    { provider: 'demo', name: 'Briar', role: 'Panel Facilitator', facilitator: true },
    { provider: 'claude', name: 'Briar Patch', role: 'Historian' },
    { provider: 'codex', name: 'Doer', role: 'Facilitator' },
    { provider: 'gemini', name: 'Nyx', role: 'Family Historian' },
  ],
});
const [briar, patch, doer, nyx] = p.seats;
script = () => 'Present.';
await engine.convene(p.id);
check('a facilitator on Demo in a room of real AI seats is flagged once, naming a stand-in', p.transcript.filter((x) => x.event === 'facilitator').length === 1 && /Briar is the facilitator but is on the Demo app[\s\S]*Make Doer facilitator/.test(p.transcript.find((x) => x.event === 'facilitator')?.text || ''));
check('the room view carries the facilitator problem for the status bar', engine.view(p).facilIssue?.seatId === briar.id && engine.view(p).facilIssue?.suggestId === doer.id);
check('@Briar Patch is Briar Patch, not Briar', engine.mentioned(p, '@Briar Patch, agreed?').map((s) => s.name).join() === 'Briar Patch');
check('@Briar on its own is still Briar', engine.mentioned(p, 'Over to @Briar.').map((s) => s.name).join() === 'Briar');

calls = [];
script = (o) => (nameIn(o) === 'Doer'
  ? 'Logged. [[ACTION: @Briar — prepare the triage board]] [[ACTION: @Briar Patch — audit the Prologue art]]'
  : nameIn(o) === 'Briar Patch'
    ? 'Two ideas. [[PROPOSE: Split the art briefs into green-light and hold tracks]] [[PROPOSE: Add a year stamp per scene]]'
    : nameIn(o) === 'Nyx' ? 'Agreed. [[PROPOSE: Split art briefs into green light and hold tracks]]' : 'Noted.');
await engine.say(p.id, 'Go.');
const triage = p.actions.find((a) => /triage/.test(a.text));
check('an action for a seat on Demo gets no owner, and the room is told why', triage && triage.owner === null && p.transcript.some((x) => x.event === 'unassigned' && /Briar \(on the Demo app/.test(x.text)));
check('an action for Briar Patch goes to Briar Patch', p.actions.find((a) => /Prologue/.test(a.text))?.owner === patch.id);
const patchReplies = p.transcript.filter((x) => x.from === patch.id && x.kind === 'msg').length;
check('one new working-list item per reply, however many it proposes', patchReplies >= 1 && p.list.filter((i) => i.by === patch.id).length <= patchReplies && p.list.filter((i) => /year stamp/.test(i.text)).length <= 1, `${patchReplies} replies`);
check('a near-verbatim repeat backs the item already there instead of adding one', p.list.filter((i) => /green.light/i.test(i.text)).length === 1 && p.list[0].also?.includes(nyx.id));
const doerCall = calls.find((c) => nameIn(c) === 'Doer');
check('seats are told who cannot take work', /Cannot take work right now: Briar \(on the Demo app/.test(doerCall?.prompt || ''));
check('seats see the open working list so they do not propose it again', /Already on the working list \(\d open\)[\s\S]*green-light and hold/.test(doerCall?.prompt || ''));
check('everyone is told which agenda item the room is on', /Now on agenda item 1 of 3: “Visual assets”/.test(doerCall?.prompt || ''));
check('roll-call replies do not count as time on the agenda item', p.transcript.filter((x) => x.rollcall).length === 4 && !/Visual assets” \(4 messages/.test(calls[0]?.prompt || ''));

engine.changeRole(p.id, doer.id, { facilitator: true });
check('making Doer facilitator clears the warning', engine.view(p).facilIssue === null && doer.facilitator && !briar.facilitator);
calls = [];
script = (o) => (nameIn(o) === 'Doer' ? 'Chasing. [[DONE: list 1]]' : 'ok [[PASS]]');
await engine.say(p.id, 'Next.');
const steward = calls.find((c) => nameIn(c) === 'Doer')?.prompt || '';
check('the facilitator sees an owner who cannot do the work, and the workload per seat', /owner: Briar Patch\)/.test(steward) && /no owner yet: give it one/.test(steward) && /Open actions per seat: .*Briar Patch 1/.test(steward) && !/Open actions per seat: .*Briar \d/.test(steward));

// a full list takes new items from the facilitator only; the facilitator merges repeats
for (let i = 0; i < 25; i++) p.list.push({ id: `f${i}`, text: `Filler item number ${i} about topic ${'xyz'.repeat(i % 3 + 1)}${i}`, by: patch.id, done: false });
calls = [];
script = (o) => (nameIn(o) === 'Nyx' ? 'Idea. [[PROPOSE: Commission a brand new soundtrack]]' : nameIn(o) === 'Doer' ? 'Tidying. [[PROPOSE: Facilitator note on scope]] [[MERGE: list 2, 3, 4]]' : 'ok [[PASS]]');
await engine.say(p.id, 'More.');
check('a full working list takes no new items from other seats', !p.list.some((i) => /soundtrack/.test(i.text)));
check('the facilitator can still add to a full list', p.list.some((i) => /Facilitator note/.test(i.text)));
check('[[MERGE]] folds repeats into the first item named', p.list[2].done && p.list[2].mergedInto === p.list[1].id && p.list[3].mergedInto === p.list[1].id && !p.list[1].done && p.transcript.some((x) => x.event === 'merged' && /merged list items 3, 4 into 2/.test(x.text)));
check('the facilitator is asked to merge when the list is long', /The working list is (full|getting long)[\s\S]*\[\[MERGE: list 4, 9, 12\]\]/.test(calls.find((c) => nameIn(c) === 'Doer')?.prompt || ''));
// the list filling up again soon after is not announced a second time
const fullNotes = () => p.transcript.filter((x) => x.event === 'list-full').length;
p.list.filter((i) => !i.done).slice(0, 2).forEach((i) => { i.done = true; });
p.transcript.push({ id: 'xf', from: 'system', kind: 'system', text: 'The working list is full', event: 'list-full', ts: Date.now() });
const before = fullNotes();
script = (o) => (nameIn(o) === 'Nyx' ? 'Idea. [[PROPOSE: Record a narrator pass for chapter two]]' : nameIn(o) === 'Briar Patch' ? 'Idea. [[PROPOSE: Date-stamp every treaty mention]]' : 'ok [[PASS]]');
await engine.say(p.id, 'Any more?');
check('a list that fills up again soon after is not announced twice', p.list.filter((i) => !i.done).length === 25 && fullNotes() === before);

// dismissing a seat hands its open actions back
engine.dismiss(p.id, patch.id);
const prologue = p.actions.find((a) => /Prologue/.test(a.text));
check('dismissing a seat hands its open actions back, and says so', prologue.owner === null && prologue.from === patch.id && /The open action they owned has no owner now/.test(p.transcript.at(-1).text));

// ---- too long on one agenda item: a nudge, then a pause with Move on / Stay
const d = engine.create({
  title: 'Drift', styleId: 'roundtable', agenda: 'First\nSecond', settings: { floor: 'round', autoRounds: 20 },
  seats: [{ provider: 'claude', name: 'Al', role: 'Writer' }, { provider: 'codex', name: 'Fe', role: 'Facilitator', facilitator: true }],
});
let k = 0;
calls = [];
script = () => `Point ${++k} on the same subject.`;
await engine.say(d.id, 'Discuss.');
const limit = engine.view(d).itemNow?.limit;
check('the agenda limit is 12 messages plus 2 for each working seat', limit === 16, `${limit}`);
check('past the limit the room is told once, and the facilitator is asked to close the item', d.transcript.filter((x) => x.event === 'drift').length === 1 && calls.some((c) => nameIn(c) === 'Fe' && /⚠ The room has spent \d+ messages[\s\S]*\[\[NEXT\]\]/.test(c.prompt)));
check('at twice the limit the rounds stop and the chair is asked to move on or stay', d.paused?.reason === 'drift' && /Move on to “Second”, or stay on it/.test(d.paused.text) && engine.view(d).itemNow.msgs >= 32);
engine.patchMeeting(d.id, { stayItem: true });
check('Stay on it counts the item afresh', engine.view(d).itemNow.msgs === 0 && !d.paused);
engine.patchMeeting(d.id, { nextItem: true });
check('Move on closes the item and turns to a page for the next one', d.agenda[0].done && engine.view(d).itemNow.n === 2 && d.pages.find((x) => x.id === d.page)?.title === 'Second' && /moved on by/.test(d.transcript.at(-1).text));

// once every agenda item is done the room winds down instead of trading refinements
engine.patchMeeting(d.id, { nextItem: true });
calls = [];
const atEnd = d.transcript.length;
await engine.keepGoing(d.id);
const afterEnd = d.transcript.slice(atEnd).filter((x) => x.kind === 'msg' && x.from !== 'system').length;
check('with the agenda done, seats are told to sum up or pass, not open new threads', calls.some((c) => nameIn(c) === 'Fe' && /Every agenda item is done[\s\S]*whether to adjourn/.test(c.prompt)) && calls.some((c) => nameIn(c) === 'Al' && /Every agenda item is done[\s\S]*\[\[PASS\]\]/.test(c.prompt)));
check('a few messages after the agenda is done the rounds stop and offer Adjourn', d.paused?.reason === 'finished' && /Adjourn/.test(d.paused.text) && afterEnd >= 6 && afterEnd < 12, `${afterEnd}`);
const again = d.transcript.length;
await engine.keepGoing(d.id);
check('Keep going after that gives the room a fresh allowance', d.paused?.reason === 'finished' && d.transcript.slice(again).filter((x) => x.kind === 'msg' && x.from !== 'system').length >= 6);

const g = engine.create({ title: 'Pages', styleId: 'roundtable', agenda: 'Check the art\nList any issues that need to be resolved and how', seats: [{ provider: 'codex', name: 'Fe', role: 'Facilitator', facilitator: true }] });
g.pages.push({ id: 'early', title: 'Issues and resolutions', text: 'Held: brief 16', ts: Date.now(), by: g.seats[0].id });
const pagesBefore = g.pages.length;
engine.patchMeeting(g.id, { nextItem: true });
check('moving on uses a page already opened for the next item instead of adding a second one', g.pages.length === pagesBefore && g.page === 'early' && /brief 16/.test(g.board));

// ---- a big room: limits grow slowly, the list can be cleared, votes and the end stay in the chair's hands
{
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(10); } return false; };
/** A stand-in for a long turn: it ends when released, or when the engine cancels it. */
const slow = (o, text, gate) => new Promise((res) => {
  o.signal?.addEventListener('abort', () => res({ ok: false, kind: 'cancelled', error: 'Cancelled' }));
  gate.then(() => res({ ok: true, text, ms: 5 }));
});
const later = () => { let go; const p = new Promise((r) => { go = r; }); return { p, go }; };
const big = new Engine({ store, config, askFn: async (o) => { calls.push(o); const t = await script(o); return typeof t === 'string' ? { ok: true, text: t, ms: 3 } : t; } });
const eighteen = Array.from({ length: 18 }, (_, i) => ({ provider: ['claude', 'codex', 'gemini'][i % 3], name: `Seat${i + 1}`, role: i ? 'Writer' : 'Facilitator', facilitator: !i, build: i % 3 === 1 }));
const h = big.create({ title: 'Eighteen', styleId: 'roundtable', agenda: 'One\nTwo', workspace: ws, settings: { floor: 'round', autoRounds: 1 }, seats: eighteen });
check('in a room of 18 the agenda limit stops at 30, not 72', big.view(h).itemNow.limit === 30, `${big.view(h).itemNow.limit}`);
check('the working list has room for more in a bigger room', big.view(h).listCap === 51 && engine.view(d).listCap === 25, `${big.view(h).listCap}`);
big.patchMeeting(h.id, { settings: { listCap: 10 } });
check('and the chair can set the limit', big.view(h).listCap === 10);
const ideas = ['Shoot the harbour at dawn', 'Cut the second flashback', 'Hire a dialect coach', 'Give Marta the last line', 'Drop the voice-over', 'Move the chase indoors', 'Test the drone permit', 'Recast the landlord', 'Open on the letter', 'Lose the wedding', 'Score it for solo cello', 'Print the poster in two inks', 'Budget for rain cover', 'Lock the title font', 'Swap episodes three and four', 'Credit the archive', 'Rehearse the stunt twice', 'Add subtitles in Welsh'];
let n = 0;
script = () => `Idea. [[PROPOSE: ${ideas[n++ % 18]}]]`;
await big.say(h.id, 'Ideas, one each.');
check('the list stops at the limit the chair set, and only the facilitator can go past it', h.list.length === 11 && h.list.at(-1).by === h.seats[0].id, `${h.list.length}`);
h.list[0].done = true; h.list[1].done = true;
big.patchMeeting(h.id, { archive: { key: 'list', which: 'closed' } });
check('Archive closed takes only finished items off the list, and keeps them', h.list.length === 11 && h.list.filter((i) => i.archived).length === 2 && !h.list[2].archived);
big.patchMeeting(h.id, { archive: { key: 'list', which: 'open' } });
check('Archive all open sets the rest aside in one go, and the room is told', h.list.every((i) => i.archived) && h.list.filter((i) => i.archivedOpen).length === 9 && /set aside 9 open working-list items/.test(h.transcript.at(-1).text), h.transcript.at(-1).text);
calls = []; script = () => 'Fine. [[PASS]]';
const parked = h.list[5].text;
await big.giveFloor(h.id, h.seats[0].id);
check('the facilitator is no longer briefed with archived items', !calls.at(-1).prompt.includes(`list 6. ${parked}`));
script = () => `Again. [[PROPOSE: ${parked}]]`;
await big.giveFloor(h.id, h.seats[2].id);
check('proposing a set-aside item again does not bring it back', h.list.length === 11 && h.list[5].archived);
big.patchMeeting(h.id, { archive: { key: 'list', ids: [h.list[5].id], restore: true } });
script = () => 'Fine. [[PASS]]';
await big.giveFloor(h.id, h.seats[0].id);
check('an item can be brought back, open and with its old number', !h.list[5].archived && !h.list[5].done && !h.list[5].archivedOpen && calls.at(-1).prompt.includes(`list 6. ${parked}`));

// a roll call with one seat in the middle of a build
const build = later();
script = (o) => (o.files === 'write' ? slow(o, 'Built it.', build.p) : /BALLOT/.test(o.prompt) ? 'Aye. [[VOTE: 1]]' : 'Fine. [[PASS]]');
const builder = h.seats[1], second = h.seats[4];
const building = big.giveFloor(h.id, builder.id, 'Build the set.');
await until(() => builder.status === 'thinking');
let roll = big.vote(h.id, { question: 'Go?', options: ['Aye', 'No'], visibility: 'roll' });
await until(() => h.votes.at(-1)?.roll?.filter((r) => r.state === 'in').length === 17);
let v = h.votes.at(-1);
check('a roll call goes on past a seat that is in the middle of a build', v.roll.filter((r) => r.state === 'in').length === 17 && v.roll.find((r) => r.seatId === builder.id).state === 'busy', v.roll.map((r) => r.state).join());
const heldTurn = big.giveFloor(h.id, second.id, 'Build the props.');
await until(() => second.held);
check('a build turn asked for during a vote waits for the vote to close', second.held === 'vote' && second.status !== 'thinking');
check('each ballot has its time, so the page can say how long is left', v.roll.filter((r) => r.ms >= 0).length === 17);
big.voteControl(h.id, { voteId: v.id, op: 'close' });
await roll;
check('Close vote now counts what is in and lists the rest as absent', v.status === 'closed' && v.carried && v.result.cast === 17 && v.result.absent === 1 && v.absent.join() === builder.id && /17 cast \/ 1 absent/.test(v.text), v.text);
check('closing the vote leaves the build running', builder.status === 'thinking');
await until(() => calls.filter((c) => c.files === 'write').length === 2);
check('and the build turn that was waiting starts', !second.held && second.status === 'thinking');
// the chair needs the builder's vote now
const again2 = big.vote(h.id, { question: 'Go again?', options: ['Aye', 'No'], visibility: 'open' });
v = h.votes.at(-1);
await until(() => v.roll?.filter((r) => r.state === 'in').length === 16);
big.voteControl(h.id, { voteId: v.id, op: 'now', seatId: builder.id });
await until(() => v.roll?.find((r) => r.seatId === builder.id).state === 'in');
check("Vote now cancels a seat's build and takes its ballot", v.roll.find((r) => r.seatId === builder.id).state === 'in');
build.go();
await again2; await building; await heldTurn;
check('the vote closes by itself when the last busy seat is free', v.status === 'closed' && v.result.cast === 18 && !v.absent.length, `${v.result?.cast}`);
// skip: once puts a seat last, twice leaves it out
const stuck = later();
script = (o) => (/BALLOT/.test(o.prompt) ? (nameIn(o) === 'Seat1' ? slow(o, 'Aye. [[VOTE: 1]]', stuck.p) : 'No. [[VOTE: 2]]') : 'Fine. [[PASS]]');
roll = big.vote(h.id, { question: 'Skip test', options: ['Aye', 'No'], visibility: 'roll' });
v = h.votes.at(-1);
await until(() => v.roll[0].state === 'asking');
big.voteControl(h.id, { voteId: v.id, op: 'skip', seatId: h.seats[0].id });
await until(() => v.roll?.slice(1).every((r) => r.state === 'in') && v.roll[0].state === 'asking');
check('Skip takes the other ballots first, then comes back to the seat', v.roll?.[0].state === 'asking' && v.ballots.length === 17);
big.voteControl(h.id, { voteId: v.id, op: 'skip', seatId: h.seats[0].id });
await roll;
check('skipping it again leaves it out, as absent', v.absent.join() === h.seats[0].id && v.winner === 'No' && !v.roll);
let late409 = null; try { big.voteControl(h.id, { voteId: v.id, op: 'close' }); } catch (e) { late409 = e; }
check('a control used after the vote closed says so', late409?.status === 409 && /already over/.test(late409.message));

// adjourning with a turn in flight and more queued behind it
const flight = later();
script = (o) => (/pickup/i.test(turnOf(o) || o.prompt.slice(-600)) && !/BALLOT/.test(o.prompt) && h.adjourning ? 'Pick up here next time.' : nameIn(o) === 'Seat1' ? slow(o, 'My last thought. [[PROPOSE: A late idea]] [[NEXT]] @Seat2 go on.', flight.p) : 'Fine. [[PASS]]');
calls = [];
const talking = big.say(h.id, 'One more round.');
await until(() => h.seats.some((s) => s.status === 'thinking'));
const inFlight = h.seats.filter((s) => s.status === 'thinking').map((s) => s.name);
const mark = h.transcript.length, before = calls.length;
const ending = big.adjourn(h.id);
await wait(60);
check('Adjourn waits for a turn that is already running', h.adjourning && h.status === 'open' && inFlight.includes('Seat1'), inFlight.join());
flight.go();
await ending; await talking;
const tail = h.transcript.slice(mark), lateOnes = tail.filter((x) => x.late);
check('what it says is kept and marked as finished after adjourning', lateOnes.some((x) => /My last thought/.test(x.text)) && tail.filter((x) => x.kind === 'msg' && x.from !== 'system' && x.from !== 'chair').every((x) => x.late), tail.map((x) => `${x.kind}:${x.late ? 'late' : ''}${x.text.slice(0, 30)}`).join(' | '));
check('a late reply keeps what it proposed, but moves nothing on and calls no one else', h.list.some((i) => /late idea/i.test(i.text)) && h.agenda.every((a) => !a.done) && calls.length - before === 18 && calls.slice(before).every((c) => /Write your pickup note/.test(c.prompt)), `${calls.length - before} calls after Adjourn`);
check('every seat then writes only its pickup note', h.status === 'adjourned' && !h.adjourning && h.seats.every((s) => s.pickup) && /Pickup notes saved for 18 of 18/.test(h.transcript.at(-1).text), h.transcript.at(-1).text.slice(0, 120));
check('the minutes mark the late reply', /finished after adjourning/.test(minutesMarkdown(h)));

// asking every seat at once starts four apps at a time, whatever is being asked
let active = 0, most = 0, started = 0;
const crowd = new Engine({ store, config, askFn: async (o) => {
  active++; started++; most = Math.max(most, active);
  await new Promise((r) => { const t = setTimeout(r, 15); o.signal?.addEventListener('abort', () => { clearTimeout(t); r(); }); });
  active--;
  if (o.signal?.aborted) return { ok: false, kind: 'cancelled', error: 'Cancelled' };
  if (nameIn(o) === 'Seat3' && /called the meeting to order/.test(turnOf(o))) return { ok: false, kind: 'failed', error: 'It fell over' };
  return { ok: true, text: /BALLOT/.test(o.prompt) ? 'Aye. [[VOTE: 1]]' : 'Fine. [[PASS]]', ms: 15 };
} });
const c = crowd.create({ title: 'Crowd', styleId: 'roundtable', agenda: 'One', settings: { floor: 'open', autoRounds: 1 }, seats: eighteen.map((s) => ({ ...s, build: false })) });
const count = async (run) => { most = 0; started = 0; await run; return `${most} at once, ${started} in all`; };
const calling = count(crowd.convene(c.id));
await until(() => active === 4);
check('seats waiting for their place in a roll call say so', c.seats.filter((s) => s.held === 'line').length === 14 && c.seats.filter((s) => s.status === 'thinking').length === 4);
const called = await calling;
check('a roll call of 18 starts four apps at a time', called === '4 at once, 18 in all', called);
check('a seat that fails gives its place to the next', /17 of 18 present/.test(c.transcript.at(-1).text) && !c.seats.some((s) => s.held), c.transcript.at(-1).text.slice(0, 60));
const spoke = await count(crowd.say(c.id, 'Thoughts?')), everyone = await count(crowd.say(c.id, '@everyone, a word each.'));
check('so do an open floor and @everyone', /^4 at once, (18|36)/.test(spoke) && /^4 at once/.test(everyone), `${spoke}; ${everyone}`);
const balloted = await count(crowd.vote(c.id, { question: 'Go?', options: ['Aye', 'No'], visibility: 'secret' }));
check('and a vote taken all together, with every ballot counted', balloted === '4 at once, 18 in all' && c.votes.at(-1).result.cast === 18, balloted);
const halted = count(crowd.convene(c.id));
await until(() => active === 4);
crowd.stop(c.id);
const reached = await halted;
check('Stop in the middle of a roll call starts nobody else', /4 in all/.test(reached) && !c.seats.some((s) => s.held || s.status === 'thinking'), reached);
const closing = await count(crowd.adjourn(c.id));
check('and pickup notes are collected four at a time', closing === '4 at once, 18 in all' && /Pickup notes saved for 18 of 18/.test(c.transcript.at(-1).text), closing);

}

// ---- asking a talk meeting for written work
const t = engine.create({ title: 'Talk', styleId: 'roundtable', settings: { floor: 'round', autoRounds: 1 }, seats: [{ provider: 'agy', name: 'Jo', role: 'Historian' }] });
calls = [];
script = () => 'Here is my report.';
await engine.say(t.id, 'Now generate your full reports and trade them off.');
check('asking for reports with no project folder says nothing can be written, and what happens instead', t.transcript.some((x) => x.event === 'nowrite' && /it has no project folder/.test(x.text)));
check('the seat is told to deliver its part in full in the room, without the usual word cap', /deliver your part in full in this reply/.test(calls[0]?.prompt || '') && /as long as the work needs/.test(calls[0]?.prompt || ''));
const w = engine.create({ title: 'Folder', styleId: 'roundtable', workspace: path.join(tmp, 'w2'), settings: { floor: 'round', autoRounds: 1 }, seats: [{ provider: 'codex', name: 'Kim', role: 'Writer', build: false }] });
await engine.say(w.id, 'Please write the spec.');
check('with a folder but no seat building, the chair is told to press Let it build', w.transcript.some((x) => x.event === 'nowrite' && /press “Let it build” on a seat that runs .*Codex/.test(x.text)));
w.seats[0].build = true;
const notes = w.transcript.filter((x) => x.event === 'nowrite').length;
await engine.say(w.id, 'Now draft the plan.');
check('with a seat that builds, nothing extra is said', w.transcript.filter((x) => x.event === 'nowrite').length === notes);
await engine.say(w.id, 'How are we doing?');
check('an ordinary message is not taken as a request for written work', w.transcript.filter((x) => x.event === 'nowrite').length === notes && !/asked for written work/.test(calls.at(-1)?.prompt || ''));

console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'ALL PASS');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
