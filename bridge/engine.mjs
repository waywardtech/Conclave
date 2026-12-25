// The meeting engine. Runs in the bridge (Node), so there are no browser tabs to throttle and no
// pages to scrape: every turn is one call to an AI app's command-line program that carries the
// briefing, the meeting so far and what is asked now, and returns one answer or one clear error.
import path from 'node:path';
import fs from 'node:fs';
import { buildBriefing, formatDigestLines, LEADS, wordBudget, countWords, parseTags, parseBallot, tally, resultText, buildSummaryPrompt, buildPickupPrompt, buildHandoffPrompt, SUMMARY_THRESHOLD, cannotWork, listCap, pieceOnly, splitDeliveries, assetPath } from '../lib/protocol.js';
import { getStyle, STYLES } from '../lib/styles.js';
import { getPersona } from '../lib/personas.js';
import { ask, canBuild, PROVIDERS } from './providers.mjs';
import { resolveBin, runCli } from './spawn.mjs';
import { minutesMarkdown } from './minutes.mjs';
import { syncFolders, SKIP_DIRS } from './worksync.mjs';
import { assetFiles, assetText, bundleFiles, clearFiles, digest, livePath, manifestMarkdown, meetingFolder, oldPath, REPORT_WORDS, safeName, undelivered, writeFiles } from './bundle.mjs';
import { compareVersions } from '../lib/compare.js';
import { Usage } from './usage.mjs';

const TEXT_EXT = /\.(txt|md|markdown|csv|json|html?|xml|ya?ml|js|mjs|ts|tsx|jsx|py|cs|cpp|c|h|java|go|rs|gd|lua|ini|toml|log|rtf|tex|fountain)$/i;
const fmtDur = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };

const SUMMARY_WORDS = Math.max(SUMMARY_THRESHOLD, 150); // replies longer than this get key points from the facilitator
const BENCH_AFTER = 2; // consecutive failed turns before a seat sits out automatic rounds
const uid = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const norm = (s = '') => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EXTRA_LEADS = {
  rollcall: () => 'The chair has called the meeting to order. Confirm you are present in ONE short line, in character, plus at most one sentence of opening stance. Nothing else.',
};
const MAX_AUTO_ROUNDS = 20;
const AT_ONCE = 4; // AI apps started together when every seat is asked: each can need most of a gigabyte of memory
const NOTE_WORDS = 40; // a facilitator's message shorter than this, with an asset tag, is a note about the log
const DELIVERY_WORDS = 30; // a shorter message that logs an asset is naming a piece of work, not delivering it
const MOVE_GAP = 2 * 60000; // two different people moving the agenda within this time is usually one move made twice
const ASSIGN_MINUTES = 10; // the least time assigned work gets, when the chair does not set one
// a reply that says it could not do the work is an answer, not the delivery
const BLOCKED_RE = /\b(?:I(?:['’]m| am) (?:blocked|unable|not able)|I (?:cannot|can['’]?t|can not|could not|couldn['’]?t) (?:deliver|complete|open|read|access|finish|produce))\b/i;
// the chair moving the agenda on in so many words, at the start of a message: "Next item", "OK, move on to item 5"
const MOVE_ON_RE = /^(?:(?:ok(?:ay)?|right|good|great|thanks|please|let['’]?s|now|we can)[,.!]?\s+)*(?:next (?:agenda )?item(?=\s*(?:$|[.,!:;\n]|now\b|please\b))|(?:move|go) on(?: to (?:the )?next(?: (?:agenda )?item)?)?(?=\s*(?:$|[.,!:;\n]|now\b|please\b))|(?:(?:move|go) (?:on )?|on )to (?:agenda )?item (\d+)\b)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Where seats work: the project folder, or the copy of it on this PC when an app's sandbox cannot use it. */
const workingFolder = (m) => m.workCopy?.dir || m.workspace || null;
const appName = (id) => PROVIDERS[id]?.app || id;
// a chair message asking for written work: reports, documents, drafts, files…
const DELIVER_RE = /\b(write|draft|generate|produce|create|prepare|compile|put together|deliver|give me|send me)\b[^.?!\n]{0,60}?\b(reports?|documents?|docs?|files?|drafts?|specs?|specifications?|briefs?|memos?|write-?ups?|summar(?:y|ies)|plans?|code|scripts?|chapters?|letters?|proposals?)\b/i;
const FACIL_ROLE = /facilitat|chair|secretar|coordinat|organi[sz]er|assistant|admin|producer|manager|scribe/i;

/** The facilitator is there but cannot do the job: on Demo, not answering or muted. With a suggested stand-in. */
export function facilitatorIssue(m) {
  const f = m.seats.find((s) => s.facilitator && !s.removed);
  const why = f ? cannotWork(m, f) : null;
  if (!why) return null;
  const able = m.seats.filter((s) => s !== f && !cannotWork(m, s));
  const pick = able.find((s) => FACIL_ROLE.test(`${s.role} ${s.usualRole || ''}`)) || null;
  return { seatId: f.id, name: f.name, why, suggestId: pick?.id || null, suggestName: pick?.name || null };
}

// near-verbatim repeats on the lists: most content words of the shorter item appear in the longer one
const STOP = new Set('the and for with from into onto each every all any this that these those its their our your than then not only also before after per via add make keep use set give put get alongside rather instead them they who what when where which while until unless such like more most less same other both'.split(' '));
const keyWords = (t) => new Set(norm(t).split(' ').filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.slice(0, 5)));
export function sameItem(a, b) {
  const A = keyWords(a), B = keyWords(b);
  if (A.size < 2 || B.size < 2) return norm(a) === norm(b);
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size) >= 0.8;
}

/** The same question put again. Stricter than sameItem: a question with something new in it goes through. */
function sameAsk(a, b) {
  const A = keyWords(a), B = keyWords(b);
  if (A.size < 2 || B.size < 2) return norm(a) === norm(b);
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size) >= 0.7;
}

// ---------------------------------------------------------------- the chair's rulings

/** Rulings in force: one that was replaced no longer counts. */
export const rulingsNow = (m) => (m.rulings || []).filter((r) => !m.rulings.some((x) => x.replaces === r.id));

function addRuling(m, r) {
  const full = { id: uid('r'), n: Math.max(0, ...m.rulings.map((x) => x.n)) + 1, ts: Date.now(), asks: [], ...r, text: String(r.text).trim().slice(0, 4000) };
  m.rulings.push(full);
  return full;
}

/** Meetings saved before rulings were kept: the chair's answers to what seats asked. */
function rulingsFromAsks(m) {
  m.rulings = [];
  for (const a of m.asks || []) {
    const x = a.answerId && m.transcript.find((t) => t.id === a.answerId);
    if (!x) continue;
    const had = m.rulings.find((r) => r.msgId === x.id), ask = { from: a.from, text: a.text };
    if (had) had.asks.push(ask); else addRuling(m, { text: x.text, msgId: x.id, ts: x.ts, asks: [ask] });
  }
}

/** Seats named with @Name in a piece of text, earliest first. A longer name wins over a shorter one inside it (@Briar Patch is not @Briar). */
function mentionsIn(seats, text) {
  let t = String(text);
  const hits = [];
  for (const s of [...seats].sort((a, b) => b.name.length - a.name.length)) {
    const re = new RegExp(`@${escRe(s.name)}(?![\\w])`, 'gi');
    let at = -1;
    t = t.replace(re, (x, i) => { if (at < 0) at = i; return ' '.repeat(x.length); });
    if (at >= 0) hits.push({ s, at });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.s);
}

/**
 * Apps link a file by the path they found it at. In a working copy that path means nothing to anyone reading
 * the minutes, so it becomes the file's place in the project.
 */
function fromCopy(m, text) {
  const dir = m.workCopy?.dir;
  if (!dir || !text) return text;
  const slashed = dir.replace(/\\/g, '/');
  for (const d of new Set([slashed, encodeURI(slashed), dir])) {
    text = text.replace(new RegExp(`(?:file:/{2,3})?${escRe(d)}([\\\\/]?)`, process.platform === 'win32' ? 'gi' : 'g'), (_, slash) => (slash ? '' : m.workspace));
  }
  return text;
}

// ---------------------------------------------------------------- the asset log

// "Price note v2 (clean)" is a new version of "Price note", not another piece
const titleKey = (t = '') => String(t).toLowerCase().replace(/(\S)[\s_(–—-]+v(?:ersion)?[ .]?\d+\b.*$/u, '$1').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * The message a piece of work was delivered in, when the one that logs it may only name it: a long message
 * from the same seat (or, for the facilitator, any seat) that carries the title at its top or in a heading.
 * A short note may add to the name ("Voice Sheet — paste-ready draft"), so the part before the dash counts too.
 */
function deliveredIn(m, seat, title, msg) {
  const main = String(title).split(/\s[—–-]\s|: | \(/)[0];
  const short = !msg || countWords(msg.text) < 2 * DELIVERY_WORDS;
  return deliveryNamed(m, seat, titleKey(title), msg) || (short && countWords(main) > 1 ? deliveryNamed(m, seat, titleKey(main), msg) : null);
}

function deliveryNamed(m, seat, key, msg) {
  if (!key) return null;
  const end = msg ? m.transcript.indexOf(msg) : m.transcript.length;
  const score = (x) => {
    if (x.kind !== 'msg' || !m.seats.some((s) => s.id === x.from) || countWords(x.text) < DELIVERY_WORDS) return 0;
    if (x.from !== seat?.id && seat && !seat.facilitator) return 0;
    const text = String(x.text);
    const top = titleKey([text.slice(0, 200), ...(text.match(/^#{1,4} .+$|^\*\*.+\*\*$/gm) || [])].join(' \n '));
    return top.includes(key) ? 2 + (x.from === seat?.id ? 1 : 0) + (x.assigned ? 1 : 0) + (countWords(text) >= 150 ? 1 : 0) : 0;
  };
  let best = null, most = 0;
  for (let i = (end < 0 ? m.transcript.length : end) - 1; i >= 0; i--) { const n = score(m.transcript[i]); if (n > most) { most = n; best = m.transcript[i]; } }
  return best;
}

/**
 * The message that really carries a piece of work a seat has just logged. A status note that mentions a
 * finished piece is not the piece: when an earlier message has it and is much longer, that one counts.
 */
function carrierOf(m, seat, title, msg) {
  if (msg.assigned || msg.changed?.length) return msg;
  const src = deliveredIn(m, seat, title, msg);
  return src && countWords(src.text) >= 2 * countWords(msg.text) ? src : msg;
}

/** A reply that opens by saying the work could not be done. */
const blocked = (text) => BLOCKED_RE.test(String(text).slice(0, 300));
const inLog = (m, msg) => m.assets.some((a) => (a.versions || []).some((v) => v.msgId === msg.id));

/**
 * Log one asset. The log always points to the message that carries the delivered text. A title is one asset with
 * versions, whoever delivers it, so there is one current copy. Returns the asset when something new was logged, else null.
 */
export function logAsset(m, seat, title, msg) {
  title = String(title).replace(/\s+/g, ' ').trim().slice(0, 200);
  const key = titleKey(title) || title;
  const part = splitDeliveries(msg.raw || '', DELIVERY_WORDS)?.get(title) || null;
  // the facilitator naming a piece another seat has delivered is keeping the log, not delivering it again
  if (seat.facilitator && !part && !msg.assigned && !msg.changed?.length) {
    const theirs = m.assets.find((a) => !a.retired && a.from !== seat.id && (titleKey(a.title) || a.title) === key);
    if (theirs && countWords(msg.text) < Math.max(DELIVERY_WORDS, (theirs.words || 0) / 3)) return null;
  }
  // meetings from before 2.3.3 can hold the title twice: the seat's own comes first, then the newest
  const same = m.assets.filter((a) => !a.retired && (titleKey(a.title) || a.title) === key);
  let src = msg, a = same.find((x) => x.from === seat.id) || same.sort((x, y) => (y.ts || 0) - (x.ts || 0))[0];
  // another seat's piece is only replaced by a whole one, never by a check or a comment that carries its title
  if (a && a.from !== seat.id && !msg.changed?.length && countWords(part || msg.text) < (a.words || 0) / 3) return null;
  // named again in a message far too short to be a new version of it: it is in the log already
  if (a && !msg.assigned && !msg.changed?.length && countWords(msg.text) < (a.words || 0) / 3) return null;
  if (!a && !part) {
    src = carrierOf(m, seat, title, msg);
    if (src !== msg) {
      // a note about a piece that is in the log already, perhaps under a fuller name
      if (inLog(m, src)) return null;
    } else if (seat.facilitator && !msg.assigned && !msg.changed?.length && countWords(msg.text) < NOTE_WORDS) return null; // a status line, with no delivery behind it
  }
  const own = part || (src === msg && !msg.changed?.length ? pieceOnly(msg.raw || '', DELIVERY_WORDS) : null); // what the seat says to the room stays in the chat
  const v = { msgId: src.id, from: src.from, words: countWords(own || src.text), ts: src.ts, ...(own ? { text: own } : {}) };
  if (a) {
    if (a.versions.some((x) => x.msgId === v.msgId) || a.pending?.msgId === v.msgId) return null;
    for (const x of a.versions) x.from ??= a.from;
    a.versions.push(v);
  } else {
    // a title that brings its own number is not given another, unless that name is taken
    const plain = /^\d/.test(title) && !m.assets.some((x) => safeName(x.title).toLowerCase() === safeName(title).toLowerCase());
    a = { id: uid('f'), title, from: src.from, ...(plain ? { plain } : {}), versions: [v], ...(src.from !== seat.id ? { loggedBy: seat.id } : {}) };
    m.assets.push(a);
  }
  const { text, ...shown } = v;
  return Object.assign(a, shown);
}

/** Older meetings logged every tag as its own asset: fold repeats into versions and point each at its text. */
function repairAssets(m) {
  const old = m.assets || [];
  if (old.every((a) => Array.isArray(a.versions) && a.versions.length)) return;
  m.assets = [];
  for (const a of old) {
    if (Array.isArray(a.versions) && a.versions.length) { m.assets.push(a); continue; }
    const seat = m.seats?.find((s) => s.id === a.from);
    const msg = m.transcript.find((x) => x.id === a.msgId);
    const src = msg ? carrierOf(m, seat, a.title, msg) : deliveredIn(m, seat, a.title, null);
    if (src && src !== msg && inLog(m, src)) continue;
    const from = src && m.seats.some((s) => s.id === src.from) ? src.from : a.from;
    const v = { msgId: src?.id || null, words: src ? countWords(src.text) : a.words || 0, ts: src?.ts || a.ts || m.updatedAt || Date.now() };
    const twin = m.assets.find((x) => x.from === from && titleKey(x.title) === titleKey(a.title));
    if (!twin) m.assets.push({ ...a, from, ...v, versions: [v], ...(from !== a.from ? { loggedBy: a.from } : {}) });
    else if (v.words >= (twin.words || 0) / 3 && !twin.versions.some((x) => x.msgId === v.msgId)) { twin.versions.push(v); Object.assign(twin, v); }
  }
}

/** Fill in fields added after a meeting was saved, so older meetings open with every feature. */
export function ensureMeeting(m) {
  if (!Array.isArray(m.pages)) {
    m.pages = m.board ? [{ id: uid('p'), title: m.agenda?.find((a) => !a.done)?.text || 'Whiteboard', text: String(m.board), ts: m.updatedAt || Date.now(), by: null }] : [];
    m.page = m.pages[0]?.id || null;
  }
  if (!Array.isArray(m.asks)) m.asks = [];
  if (!Array.isArray(m.tasks)) m.tasks = [];
  if (!Array.isArray(m.signs)) m.signs = [];
  if (!Array.isArray(m.transcript)) m.transcript = [];
  if (!Array.isArray(m.rulings)) rulingsFromAsks(m);
  if (!m.fileNotes || typeof m.fileNotes !== 'object') m.fileNotes = {};
  if (m.settings && m.settings.autoRounds === undefined) m.settings.autoRounds = 1;
  agendaNow(m);
  repairAssets(m);
  return m;
}

/**
 * Seat messages that count towards time spent on one agenda item before the room is asked to move on. It
 * grows slowly with the room and stops at 30: in a room of 18, four rounds would be 72 messages.
 */
export const driftLimit = (m) => Math.min(30, 12 + 2 * (m.seats || []).filter((s) => !cannotWork(m, s)).length);

/** Seat messages since the agenda was finished (and since the chair last spoke), or null while items remain. */
export function afterAgenda(m) {
  if (!m.agenda?.length || m.agenda.some((a) => !a.done)) return null;
  let i = m.transcript.length - 1;
  while (i >= 0 && m.transcript[i].event !== 'agenda-done' && m.transcript[i].from !== 'chair') i--;
  if (i < 0) return null;
  i = Math.max(i, (m.wrapFrom || 0) - 1); // Keep going after the room wound down gives it a fresh allowance
  return { msgs: m.transcript.slice(i + 1).filter((x) => x.kind === 'msg' && x.from !== 'system' && x.from !== 'chair').length, limit: Math.max(6, Math.round(driftLimit(m) / 2)) };
}

/** The agenda item the room is on, and how long it has been on it (seat messages and minutes). */
export function agendaNow(m) {
  const i = (m.agenda || []).findIndex((a) => !a.done);
  if (!Array.isArray(m.transcript)) m.transcript = [];
  if (i < 0) { m.itemOn = null; return null; }
  const cur = m.agenda[i];
  if (!m.itemOn || m.itemOn.id !== cur.id) m.itemOn = { id: cur.id, at: m.transcript.length, ts: Date.now(), warned: false };
  const msgs = m.transcript.slice(m.itemOn.at).filter((x) => x.from !== 'system' && x.from !== 'chair' && !x.rollcall && (x.kind === 'msg' || x.kind === 'pass')).length;
  return { cur, n: i + 1, of: m.agenda.length, msgs, mins: Math.round((Date.now() - m.itemOn.ts) / 60000), limit: driftLimit(m) };
}

/** The project folder's files, newest first: path, size, when, and who changed each one last. */
export function projectFiles(m, limit = 400) {
  if (!m.workspace) return [];
  const out = [];
  const walk = (dir, depth) => {
    if (out.length >= limit || depth > 6) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= limit) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.test(e.name)) walk(p, depth + 1); continue; }
      if (!e.isFile()) continue;
      let st; try { st = fs.statSync(p); } catch { continue; }
      out.push({ path: path.relative(m.workspace, p).split(path.sep).join('/'), size: st.size, mtime: st.mtimeMs });
    }
  };
  walk(m.workspace, 0);
  // who touched each file last, from the build turns' checkpoints and the shared materials
  const touched = {};
  for (const x of m.transcript) for (const f of x.changed || []) touched[f.path] = { by: x.from, ts: x.ts, st: f.st, reverted: !!x.reverted };
  for (const d of m.docs || []) if (d.rel && !touched[d.rel]) touched[d.rel] = { by: 'chair', ts: null, st: 'A', material: true };
  return out.map((f) => ({ ...f, last: touched[f.path] || null, note: m.fileNotes?.[f.path] || null })).sort((a, b) => b.mtime - a.mtime);
}

const topPage = (m) => m.pages.find((p) => p.id === m.page) || null;
const findPage = (m, title) => m.pages.find((p) => norm(p.title) === norm(title)) || null;

// ---------------------------------------------------------------- prompts

function flipchartLines(m) {
  const top = topPage(m);
  if (!top && !m.board) return [];
  const L = [];
  if (top) {
    L.push(`Flipchart, page on top (${m.pages.indexOf(top) + 1} of ${m.pages.length}): “${top.title}”`, String(top.text || '(blank page)').slice(0, 2000));
    const others = m.pages.filter((p) => p !== top);
    if (others.length) {
      L.push(`Other flipchart pages: ${others.map((p) => `“${p.title}”`).join(', ')}.`);
      // the latest few other pages, in brief, so a finished subject's conclusions are not lost
      for (const p of others.filter((x) => (x.text || '').trim()).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 4)) L.push(`  “${p.title}”: ${String(p.text).replace(/\s+/g, ' ').slice(0, 240)}${p.text.length > 240 ? '…' : ''}`);
    }
  } else L.push('Whiteboard (from the facilitator):', String(m.board).slice(0, 2000));
  L.push('');
  return L;
}

/** What only the facilitator is given: the numbered lists to work, the files, and open asks. */
function stewardLines(m) {
  const L = ['## For the facilitator: lists, files and the chair'];
  const owner = (it) => {
    const s = it.owner ? m.seats.find((x) => x.id === it.owner) : null;
    if (!s) return ' (no owner yet: give it one)';
    const why = cannotWork(m, s);
    return why ? ` (owner: ${s.name}, who is ${why}: give it to someone who can do it)` : ` (owner: ${s.name})`;
  };
  const open = m.actions.map((a, i) => ({ a, n: i + 1 })).filter(({ a }) => !a.done);
  L.push(open.length ? 'Open actions:' : 'Open actions: none.');
  for (const { a, n } of open.slice(0, 30)) L.push(`  action ${n}. ${a.text}${owner(a)}${a.ts ? `, raised ${fmtDur(Date.now() - a.ts)} ago` : ''}`);
  // spread the work: who is carrying how much
  const load = m.seats.filter((s) => !cannotWork(m, s)).map((s) => `${s.name} ${open.filter(({ a }) => a.owner === s.id).length}`);
  if (open.length && load.length) L.push(`Open actions per seat: ${load.join(', ')}. Spread the work; don't take it all yourself.`);
  const list = m.list.map((it, i) => ({ it, n: i + 1 })).filter(({ it }) => !it.done);
  if (list.length) { L.push(`Working list (${list.length} open):`); for (const { it, n } of list.slice(0, 60)) L.push(`  list ${n}. ${it.text}`); }
  const cap = listCap(m);
  if (list.length >= cap * 0.6) L.push(`The working list is ${list.length >= cap ? `full (${list.length} open); other seats cannot add to it until you make room` : `getting long (${list.length} open)`}. Merge items that say the same thing with [[MERGE: list 4, 9, 12]] (kept as the first), close settled ones with [[DONE: list n]], and turn real work into actions.`);
  const asks = m.asks.filter((a) => a.open);
  if (asks.length) { L.push('Waiting on the chair:'); for (const a of asks) L.push(`  - ${m.seats.find((s) => s.id === a.from)?.name || 'Someone'}: ${a.text}`); }
  if (m.workspace) {
    const files = projectFiles(m, 120);
    L.push(files.length ? `Project folder files (newest first${files.length >= 120 ? ', first 120' : ''}):` : 'Project folder: empty so far.');
    for (const f of files.slice(0, 80)) {
      const who = f.last ? (f.last.by === 'chair' ? 'shared by the chair' : `last changed by ${m.seats.find((s) => s.id === f.last.by)?.name || 'someone'}${f.last.reverted ? ' (undone)' : ''}`) : 'not changed in this meeting';
      L.push(`  - ${f.path} · ${f.size < 1024 ? `${f.size} B` : `${Math.round(f.size / 1024)} KB`} · ${who}${f.note ? ` · state: ${f.note.status}` : ''}`);
    }
  }
  L.push('');
  return L;
}

const short = (t, n) => { const s = String(t).replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };

function context(m, seat) {
  // a seat on an app that cannot build is briefed as read-only, whatever its Can build setting
  const L = [buildBriefing(m, canBuild(seat.provider) ? seat : { ...seat, build: false }, { stateless: true, workspace: workingFolder(m) }), ''];
  if (m.deadline) L.push(`⏱ Time box: ${m.deadline > Date.now() ? `${fmtDur(m.deadline - Date.now())} left of ${fmtDur(m.settings.timeBoxMin * 60000)}` : 'the deadline has passed: wrap up and ship what works'}.`, '');
  const now = agendaNow(m);
  if (now) {
    L.push(`Now on agenda item ${now.n} of ${now.of}: “${now.cur.text}”${now.msgs ? ` (${now.msgs} message${now.msgs === 1 ? '' : 's'} so far)` : ''}.`);
    if (now.msgs >= now.limit) L.push(seat.facilitator
      ? `⚠ The room has spent ${now.msgs} messages${now.mins ? ` and ${fmtDur(now.mins * 60000)}` : ''} on this item, past the usual ${now.limit}. Close it in this turn: put its conclusions on the flipchart page, turn what is left into actions with owners, then write [[NEXT]]. If only the chair can decide whether to move on, ask with [[ASK: …]].`
      : '⚠ The room has been on this item a long time. Help close it: no new side topics, and put anything else on the list for later.');
    L.push('');
  } else if (afterAgenda(m)) {
    L.push(seat.facilitator
      ? "Every agenda item is done. Don't open new threads or add refinements: sum up the outcome on the flipchart page, then ask the chair with [[ASK: …]] whether to adjourn."
      : "Every agenda item is done. Don't open new threads or add refinements: answer only what is put to you, or [[PASS]].", '');
  }
  // who cannot take work, so nobody hands it to them
  const out = m.seats.filter((s) => s.id !== seat.id && !s.removed).map((s) => ({ s, why: cannotWork(m, s) })).filter((x) => x.why);
  if (out.length) L.push(`Cannot take work right now: ${out.map(({ s, why }) => `${s.name} (${why})`).join(', ')}. Don't assign them anything or wait on them.`, '');
  const ruled = rulingsNow(m);
  if (ruled.length) {
    L.push("## The chair's rulings", `These are settled${m.settings.testRun ? ' (hypothetical: this is a test run)' : ''}. Follow them, and don't ask for them again. If something has changed since, say what changed when you ask.`);
    if (ruled.length > 40) L.push(`(The latest 40 of ${ruled.length}.)`);
    for (const r of ruled.slice(-40)) L.push(`  ruling ${r.n}. ${r.asks[0] ? `Asked: ${short(r.asks[0].text, 200)} → ` : ''}${short(r.text, 2000)}`);
    L.push('');
  }
  if (m.moveAsk) L.push(`The chair has been asked whether to move the agenda on. Don't write [[NEXT]] until they answer.`, '');
  const saved = m.assets.filter((a) => !a.retired).map((a) => ({ a, p: assetPath(m, a) })).filter(({ p }) => p);
  if (saved.length) L.push(`Deliveries saved in the project folder (current versions${saved.length > 40 ? ', latest 40' : ''}). Messages below are trimmed, so open the file and read all of it before you check, quote or approve a piece:`, ...saved.slice(-40).map(({ a, p }) => `  - “${short(a.title, 120)}” by ${m.seats.find((s) => s.id === a.from)?.name || 'a seat'}, version ${a.versions?.length || 1}${a.pending ? ' (a newer one is waiting for the chair)' : ''}: ${p}`), '');
  if (seat.facilitator) L.push(...stewardLines(m));
  const mine = m.actions.map((a, i) => ({ a, n: i + 1 })).filter(({ a }) => !a.done && a.owner === seat.id);
  if (mine.length && !seat.facilitator) L.push('Your open actions:', ...mine.map(({ a, n }) => `  action ${n}. ${a.text}`), '');
  if (!seat.facilitator) {
    // everyone sees what is already on the list, so they don't propose it again
    const list = m.list.filter((it) => !it.done);
    if (list.length) {
      L.push(`Already on the working list (${list.length} open${list.length > 15 ? ', latest 15' : ''}): don't propose these again.`, ...list.slice(-15).map((it) => `  - ${it.text.slice(0, 140)}`));
      if (list.length >= listCap(m)) L.push(`The working list is full. Don't [[PROPOSE]] anything until the facilitator makes room; raise it in your reply instead.`);
      L.push('');
    }
  }
  L.push('## The meeting so far');
  L.push(...flipchartLines(m));
  const msgs = m.transcript.filter((x) => !x.private && ['msg', 'system', 'pass', 'ballot'].includes(x.kind));
  L.push(msgs.length ? formatDigestLines(m, msgs) : '(The meeting has just opened. Nothing has been said yet.)');
  return L.join('\n');
}

export function turnPrompt(m, seat, reason, ctx = {}) {
  const lead = (EXTRA_LEADS[reason] || LEADS[reason] || LEADS.floor)(m, seat, ctx);
  const L = [context(m, seat), '', '## Your turn now', `➤ ${lead}`];
  if (ctx.extra) L.push(ctx.extra);
  if (ctx.slow) L.push('Your last attempt ran out of time. Work in parts: finish the most important part completely in this reply, then say exactly what is left and which part comes next.');
  const builds = seat.build && canBuild(seat.provider) && m.workspace;
  const editing = reason === 'assign' && !ctx.chat && ctx.edit && m.assets.find((a) => a.id === ctx.edit && !a.retired);
  if (reason === 'assign' && ctx.chat) L.push("Reply in the chat only. Don't make a file and don't use [[ASSET]]: nothing in this reply is saved as a delivery. If you confirm or refuse a saved file, sign it with [[SIGN: title | CONFIRMED]] or [[SIGN: title | NOT CONFIRMED]].");
  else if (editing) L.push(`This is an edit of “${editing.title}”${assetPath(m, editing) ? `, saved at ${assetPath(m, editing)}` : ''}. Change only what the work above asks for, and leave every other word as it is. ${builds && assetPath(m, editing) ? `Edit that file where it is, then report here with [[ASSET: ${editing.title}]].` : `Redeliver the whole piece with [[ASSET: ${editing.title}]] on the line above it. Say anything else you have to say above that line, where it stays out of the file.`} Do not write a second file. End your reply with a heading “## Changes” and list every line you touched, quoting the old words and the new. A change you do not list is held back for the chair.`);
  else if (reason === 'assign' && m.assets.some((a) => !a.retired)) L.push('If you are changing a piece that is saved already, keep its exact title and do not write a second file. Change only what was asked, and end your reply with a heading “## Changes” that lists every line you touched.');
  if (reason === 'assign' && !ctx.chat && !editing && !builds) L.push('Put [[ASSET: title]] on a line of its own directly above the piece. Remarks to the room go above that line, where they stay out of the file. If you deliver several pieces, give each its own tag directly above it. If you cannot do the work, say what is missing instead.');
  if (reason !== 'rollcall') {
    if (seat.facilitator) L.push('Facilitator: end your reply with [[BOARD: …]] to update the whiteboard.');
    if (seat.repeats >= 1) L.push('Note: your last reply repeated your previous one word for word. Say something new, or reply [[PASS]].');
    if (ctx.deliver) L.push(seat.build && canBuild(seat.provider) && m.workspace
      ? 'The chair asked for written work. Write it as files in the project folder, then report briefly here: what you made and where.'
      : 'The chair asked for written work. You cannot write files from this seat, so deliver your part in full in this reply (headings and lists are fine), ready to use, and log it with [[ASSET: title]].');
    const cap = (reason === 'assign' && !ctx.chat) || ctx.deliver ? 'as long as the work needs' : `~${wordBudget(m, seat)} words`;
    L.push(`Reply as ${seat.name} (${seat.role || 'Participant'}) only, ≤ ${cap}. Build on the newest point; add one new idea, don't restate. Use [[PASS]] if you have nothing to add.`);
  }
  L.push('Write only your reply: no heading, no speaker label.');
  return L.join('\n');
}

function ballotPrompt(m, seat, vote) {
  const methodHelp = {
    single: 'Choose exactly ONE option, e.g. [[VOTE: 2]].',
    approval: 'Approve ANY number of options, comma-separated, e.g. [[VOTE: 1, 3]].',
    ranked: `Rank ALL options from best to worst, e.g. [[VOTE: ${vote.options.map((_, i) => i + 1).reverse().join(' > ')}]].`,
  }[vote.method];
  const vis = {
    secret: 'This is a SECRET ballot: only the tally is announced. Vote your honest judgment.',
    roll: 'This is a ROLL-CALL vote: your vote and reason are public.',
    open: 'This is an OPEN vote: votes are revealed together once everyone has voted.',
  }[vote.visibility];
  return [context(m, seat), '', `## 🗳 BALLOT: ${vote.question}`, ...vote.options.map((o, i) => `  ${i + 1}. ${o}`), '', methodHelp, vis,
    'Reply with one or two sentences of reasoning, then the [[VOTE: …]] tag. To take part without choosing, write [[VOTE: abstain]]. Nothing else.'].join('\n');
}

// ---------------------------------------------------------------- demo seat (no AI)

function demoAnswer(prompt) {
  const name = (prompt.match(/- Your name: (.+)/) || [])[1] || 'Demo';
  const last = [...prompt.matchAll(/— [^:\n]+\(([^)]*Chair)\): ([^\n]+)/g)].at(-1)?.[2] || 'the question';
  if (/## 🗳 BALLOT/.test(prompt)) return `It is the most practical option. [[VOTE: 1]]`;
  if (/write your pickup note/i.test(prompt)) return `Position: supportive. Owe: one draft. Next question: what is the deadline?`;
  if (/· handoff\]/.test(prompt)) return `Position: supportive. Done: opening remarks. Owe: one draft. Next: agree the first step.`;
  if (/summary request/.test(prompt)) return `- Point one\n- Point two\nAsks the group: agree next steps.`;
  if (/called the meeting to order/.test(prompt.split('## Your turn now')[1] || '')) return `${name}, present. Ready to work.`;
  const board = /Facilitator: end your reply/.test(prompt) ? `\n[[BOARD: Item 1 open. ${name} has summarised the positions.]]` : '';
  return `${name} here: one thought on "${last.slice(0, 80)}" — let's make it concrete and pick a first step.${board}\n[[DID: read the latest point]] [[DOING: shaping a first step]] [[NEXTUP: draft it]]`;
}

/**
 * The meeting as the room sees it: no document bodies, raw replies or other internals, which can be
 * large and are sent to every open screen on every change. Exports keep everything.
 */
export function publicMeeting(m, extra = {}) {
  const { written, ...shown } = m; // checksums of the files Conclave Studio wrote: no use to a screen
  return {
    ...shown,
    docs: (m.docs || []).map(({ content, ...d }) => ({ ...d, chars: content ? content.length : 0 })),
    assets: m.assets.map((a) => (a.pending || a.versions?.some((v) => v.text) ? { ...a, versions: (a.versions || []).map(({ text, ...v }) => v), ...(a.pending ? { pending: (({ text, ...v }) => v)(a.pending) } : {}) } : a)),
    transcript: m.transcript.map(({ raw, tags, ...x }) => x),
    seats: m.seats.map(({ lastNorm, ...s }) => s),
    ...extra,
  };
}

// ---------------------------------------------------------------- engine

export class Engine {
  constructor({ store, config, onChange, askFn, onCall, usage }) {
    this.usage = usage || new Usage();
    this.store = store;
    this.config = config;
    this.onChange = onChange || (() => {});
    this.onCall = onCall || (() => {});
    this.ask = askFn || ask;
    this.meetings = new Map();
    this.live = new Map(); // seatKey -> AbortController
    this.chains = new Map(); // seatKey -> Promise (one turn at a time per seat)
    this.epochs = new Map(); // meetingId -> number; Stop moves it on, so queued and looping turns stand down
    this.busy = new Map(); // meetingId -> running chair actions
    this.ballots = new Map(); // voteId -> the controls of a vote that is being taken
    this.turning = new Set(); // turns under way: {m, seat, done}
    this.syncs = new Map(); // meetingId -> Promise (one sync of the working copy at a time)
    this.gits = new Map(); // meetingId -> Promise (one git command sequence at a time)
    for (const m of store.loadAll()) {
      for (const s of m.seats) { if (s.status === 'thinking') { s.status = 'idle'; s.since = null; } s.held = null; }
      for (const v of m.votes || []) if (v.status === 'open') { v.status = 'cancelled'; delete v.roll; } // interrupted by a restart
      m.adjourning = null;
      // the save folder can be shared between PCs, so the working copy's place is worked out on each one
      if (m.workCopy) Object.assign(m.workCopy, this.copyPlace(m));
      ensureMeeting(m);
      for (const t of m.tasks) if (t.status === 'open') Object.assign(t, { status: 'missing', why: 'Conclave Studio was closed before it finished' });
      this.meetings.set(m.id, m);
    }
  }

  list() {
    return [...this.meetings.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((m) => ({
      id: m.id, title: m.title, status: m.status, styleId: m.styleId, updatedAt: m.updatedAt, createdAt: m.createdAt,
      seats: m.seats.map((s) => ({ name: s.name, provider: s.provider })), messages: m.transcript.filter((x) => x.kind === 'msg').length,
    }));
  }

  /** What the lobby shows: where each meeting stands, without the conversation itself. */
  lobby() {
    const now = Date.now();
    return [...this.meetings.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((m) => {
      const total = m.agenda.length, done = m.agenda.filter((a) => a.done).length;
      const progress = m.progress ?? (total ? Math.round((done / total) * 100) : null);
      const current = m.agenda.find((a) => !a.done)?.text || (total ? 'All agenda items done' : null);
      let eta = null;
      if (m.deadline) eta = { kind: 'deadline', at: m.deadline, left: m.deadline - now };
      else if (m.convenedAt && progress > 5 && progress < 100 && m.status === 'open' && now - m.convenedAt > 10 * 60000) {
        // only once there is enough history for the pace to mean something
        const spent = now - m.convenedAt; eta = { kind: 'estimate', left: Math.round(spent * (100 - progress) / progress) };
      }
      const working = m.seats.filter((s) => s.status === 'thinking').map((s) => s.name);
      return {
        id: m.id, title: m.title, styleId: m.styleId, styleName: getStyle(m.styleId)?.name || '', icon: getStyle(m.styleId)?.icon || '', category: getStyle(m.styleId)?.category || '', status: m.status, updatedAt: m.updatedAt, convenedAt: m.convenedAt || null,
        phase: current, progress, agenda: { done, total }, statusLine: m.statusLine || '', eta, working,
        seats: m.seats.filter((s) => !s.removed).map((s) => ({ name: s.name, role: s.role, provider: s.provider, status: s.muted ? 'muted' : s.benched ? 'benched' : s.status, build: !!s.build })),
        assets: m.assets.slice(-5).reverse().map((a) => ({ title: a.title, from: m.seats.find((s) => s.id === a.from)?.name || '' })), assetCount: m.assets.length,
        lastDecision: m.lastDecision || null, actionsOpen: m.actions.filter((a) => !a.done).length, checkpoints: m.checkpoints || 0, workspace: m.workspace ? path.basename(m.workspace) : null,
      };
    });
  }
  get(id) { return this.meetings.get(id) || null; }
  need(id) { const m = this.get(id); if (!m) throw Object.assign(new Error('Meeting not found'), { status: 404 }); return m; }
  view(m) {
    const now = agendaNow(m);
    return publicMeeting(m, {
      busy: this.busy.get(m.id) || 0, saveError: this.store.lastError || null,
      appsOut: this.appsOut(m), appUse: this.appUse(m), undelivered: undelivered(m).map((t) => t.id),
      facilIssue: facilitatorIssue(m), listCap: listCap(m),
      itemNow: now ? { id: now.cur.id, n: now.n, msgs: now.msgs, limit: now.limit } : null,
    });
  }

  changed(m) {
    if (m.deleted) return; // a turn that finishes after its meeting was deleted must not bring it back
    m.updatedAt = Date.now();
    if (!this.checking) { this.checking = true; try { this.checkFacilitator(m); } finally { this.checking = false; } }
    this.store.save(m);
    this.onChange(m);
  }

  post(m, msg) {
    const full = { id: uid('x'), ts: Date.now(), kind: 'msg', ...msg };
    m.transcript.push(full);
    this.changed(m);
    return full;
  }
  note(m, text, extra = {}) { return this.post(m, { from: 'system', kind: 'system', text, ...extra }); }

  /** Say once, plainly, when the facilitator cannot do the job, and who could take over. */
  checkFacilitator(m) {
    if (!m.convenedAt || !m.seats) return;
    const f = facilitatorIssue(m);
    const key = f ? `${f.seatId}:${f.why}` : null;
    if (key === (m.facilWarned || null)) return;
    m.facilWarned = key;
    if (!f) return;
    this.note(m, `⚠ ${f.name} is the facilitator but is ${f.why}, so nobody is working the lists, the flipchart or the files. ${f.suggestName ? `Make ${f.suggestName} facilitator (Role… on their seat)` : 'Use Role… to make another seat facilitator'}, or switch ${f.name} to a connected app.`, { event: 'facilitator' });
  }

  // ---- running chair actions: Stop, and the "busy" signal the room shows a Stop button for

  ep(m) { return this.epochs.get(m.id) || 0; }

  /** Run one chair action, counting it as busy until it finishes. */
  async track(m, fn) {
    this.busy.set(m.id, (this.busy.get(m.id) || 0) + 1);
    this.changed(m);
    try { return await fn(); }
    finally {
      const n = (this.busy.get(m.id) || 1) - 1;
      if (n > 0) this.busy.set(m.id, n); else this.busy.delete(m.id);
      this.changed(m);
    }
  }

  /** Stop everything the meeting is doing: running turns are cancelled and queued ones never start. */
  stop(id) {
    const m = this.need(id);
    this.epochs.set(m.id, this.ep(m) + 1);
    let n = 0;
    for (const [k, ac] of this.live) if (k.startsWith(`${m.id}:`)) { ac.abort(); n++; }
    this.note(m, `Stopped by the chair.${n ? ` ${n} running turn${n > 1 ? 's were' : ' was'} cancelled.` : ''} Nothing else is queued.`);
    return n;
  }

  /**
   * Pause: turns that are running finish and are kept, and nothing new starts until the chair says so.
   * Stop, by contrast, cancels them.
   */
  hold(id) {
    const m = this.need(id);
    if (m.status !== 'open') throw Object.assign(new Error('This meeting is not running'), { status: 409 });
    if (this.votesIn(m).length) throw Object.assign(new Error('A vote is open. Let it finish or press Close vote now, then pause.'), { status: 409 });
    this.epochs.set(m.id, this.ep(m) + 1);
    const mid = m.seats.filter((s) => s.status === 'thinking').map((s) => s.name);
    const text = `Paused by ${m.chair.name}.${mid.length ? ` ${mid.join(', ')} ${mid.length === 1 ? 'finishes the turn it is' : 'finish the turns they are'} on.` : ''} Nothing else starts until you press Keep going or send a message.`;
    m.paused = { reason: 'chair', text, ts: Date.now() };
    this.note(m, text, { event: 'paused' });
    return mid.length;
  }

  /** Apps that have run out of credits or hit a limit, and the seats waiting on each. */
  appsOut(m) {
    const out = new Map();
    for (const s of m.seats) if (!s.removed && s.outOf) out.set(s.provider, s.outOf);
    return [...out].map(([provider, reason]) => ({ provider, app: appName(provider), reason, seats: m.seats.filter((s) => !s.removed && s.provider === provider).map((s) => s.name) }));
  }

  /** Calls to each of this meeting's apps in the last five hours, and whether that is near where it last stopped. */
  appUse(m) {
    return [...new Set(this.active(m).map((s) => s.provider))].filter((p) => p !== 'demo')
      .map((provider) => ({ provider, app: appName(provider), ...this.usage.of(provider), seats: this.active(m).filter((s) => s.provider === provider).length }));
  }

  /** Before a batch of calls: say once when an app is near the point where it last hit its limit. */
  checkUse(m, seats) {
    for (const provider of new Set(seats.map((s) => s.provider))) {
      const n = seats.filter((s) => s.provider === provider).length, u = this.usage.of(provider, n);
      if (!u.near || m.seats.some((s) => s.provider === provider && s.outOf)) continue;
      const key = `${provider}:${u.stop.at}`;
      if (m.useWarned?.[key] > Date.now() - 5 * 3600000) continue;
      m.useWarned = { ...m.useWarned, [key]: Date.now() };
      const on = this.active(m).filter((s) => s.provider === provider).map((s) => s.name);
      this.note(m, `⚠ ${appName(provider)} may be close to its usage limit. It has answered ${u.calls} calls in the last five hours, and it stopped after ${u.stop.calls} on ${new Date(u.stop.at).toLocaleDateString()}. Give it the most important work first, or move some of its seats to another app: ${on.join(', ')}. This is an estimate from Conclave Studio's own calls on this PC.`, { event: 'near-limit' });
    }
  }

  // ---- create / import

  create(spec) {
    const style = getStyle(spec.styleId || 'roundtable') || STYLES[0];
    const seats = (spec.seats || []).filter((s) => s.provider).map((s, i) => this.newSeat(style, s, i));
    // names must be unique for @mentions
    const seen = {};
    for (const s of seats) { const k = s.name.toLowerCase(); seen[k] = (seen[k] || 0) + 1; if (seen[k] > 1) s.name = `${s.name} ${seen[k]}`; }
    const m = {
      id: uid('m'), format: 'conclave2-meeting', createdAt: Date.now(), updatedAt: Date.now(), status: 'open',
      title: String(spec.title || '').trim() || 'Untitled meeting', objective: spec.objective || '', styleId: style.id,
      agenda: (Array.isArray(spec.agenda) ? spec.agenda : String(spec.agenda || '').split('\n')).map((t) => (typeof t === 'string' ? t.trim() : t.text)).filter(Boolean).map((text) => ({ id: uid('a'), text, done: false })),
      chair: { name: String(spec.chair?.name || '').trim() || 'Chair', title: String(spec.chair?.title || '').trim() || style.chairTitle || 'Chair' },
      seats, docs: [], workspace: spec.workspace ? path.resolve(String(spec.workspace)) : null,
      settings: { floor: spec.settings?.floor || style.floor || 'round', crossCap: Number(spec.settings?.crossCap ?? 3), maxWords: Number(spec.settings?.maxWords || 80), extraRules: spec.settings?.extraRules || '',
        timeBoxMin: Number(spec.settings?.timeBoxMin ?? style.timeBoxMin ?? 0) || 0, voteThreshold: Number(spec.settings?.voteThreshold ?? style.voteRule?.threshold ?? 0) || 0,
        autoRounds: Math.max(1, Math.min(MAX_AUTO_ROUNDS, Number(spec.settings?.autoRounds ?? 1) || 1)),
        listCap: Math.max(0, Math.min(200, Number(spec.settings?.listCap) || 0)), geminiTrust: spec.settings?.geminiTrust !== false, testRun: !!spec.settings?.testRun },
      transcript: [], board: '', pages: [], page: null, asks: [], rulings: [], tasks: [], signs: [], fileNotes: {}, list: [], actions: [], motions: [], votes: [], assets: [], hands: [], statusLine: '', progress: null, checkpoints: 0,
    };
    // one page per agenda item to start, with the first one on top
    if (m.agenda.length) { m.pages = [{ id: uid('p'), title: m.agenda[0].text, text: '', ts: Date.now(), by: null }]; m.page = m.pages[0].id; }
    if (m.workspace) fs.mkdirSync(m.workspace, { recursive: true });
    // the check at setup found an app that cannot use this folder: the roll call starts the working copy
    if (m.workspace && spec.workCopy) m.copyWanted = String(spec.workCopy.why || 'the chair asked for it.').slice(0, 400);
    if (m.workspace && spec.access) m.access = spec.access; // what the check found: {app id: {read, write}}
    m.docs = (spec.docs || []).map((d) => this.material(m, d)).filter(Boolean);
    this.meetings.set(m.id, m);
    this.changed(m);
    return m;
  }

  newSeat(style, s, i = 0) {
    const persona = s.personaId ? getPersona(s.personaId) : null;
    return {
      id: uid('s'), provider: s.provider, model: s.model || '',
      name: (String(s.name || '').trim() || persona?.name || PROVIDERS[s.provider]?.name || `Seat ${i + 1}`).trim(),
      role: String(s.role || '').trim() || persona?.role || style.roles?.[i % (style.roles?.length || 1)] || 'Participant',
      specialization: s.specialization || persona?.specialization || '', persona: s.persona || persona?.persona || '',
      personaId: s.personaId || null, instructions: s.instructions || '', facilitator: !!s.facilitator,
      voice: s.voice || null, status: 'idle', turns: 0, repeats: 0, fails: 0, lastNorm: '', pickup: s.pickup || null,
      build: s.build === undefined ? !!style.build : !!s.build,
    };
  }

  /**
   * One piece of meeting material. Text, links, or a file on this PC: text files are read into the
   * briefing; with a project folder every file is also copied into <project>/materials so seats can open it.
   */
  material(m, d) {
    if (!d) return null;
    if (d.url) return { id: uid('d'), kind: 'link', name: d.name || d.url, url: d.url, content: '' };
    if (d.content && !d.path) return { id: uid('d'), kind: 'text', name: d.name || 'Document', content: d.content, url: '' };
    if (!d.path) return null;
    const src = path.resolve(String(d.path));
    let st;
    try { st = fs.statSync(src); } catch { return { id: uid('d'), kind: 'link', name: `Missing file: ${src}`, url: src, content: '' }; }
    let where = src;
    if (m.workspace && st.isFile() && !src.startsWith(m.workspace + path.sep)) {
      const dir = path.join(m.workspace, 'materials');
      fs.mkdirSync(dir, { recursive: true });
      where = path.join(dir, path.basename(src));
      try { fs.copyFileSync(src, where); } catch { where = src; }
    }
    const shown = m.workspace && where.startsWith(m.workspace + path.sep) ? path.relative(m.workspace, where).split(path.sep).join('/') : where;
    if (st.isFile() && TEXT_EXT.test(src) && st.size < 400000) {
      return { id: uid('d'), kind: 'text', name: `${path.basename(src)} (${shown})`, content: fs.readFileSync(src, 'utf8'), url: '', path: where, rel: shown };
    }
    return { id: uid('d'), kind: 'link', name: `${st.isDirectory() ? 'Folder' : 'File'} on this PC${m.workspace ? '' : ' (seats can only open it if it is inside the project folder)'}`, url: shown, content: '', path: where };
  }

  // ---- git checkpoints for build turns

  async git(m, ...args) {
    const bin = resolveBin('git');
    if (!bin) return { code: 127, stdout: '', stderr: 'git was not found' };
    return runCli({ bin, args: ['-c', 'user.name=Edge Conclave Studio', '-c', 'user.email=conclave@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.quotepath=false', ...args], cwd: m.workspace, timeoutMs: 120000 });
  }

  /** Run one sequence of git commands at a time per meeting, so two seats finishing together don't collide. */
  gitTurn(m, fn) {
    const run = (this.gits.get(m.id) || Promise.resolve()).catch(() => {}).then(fn);
    this.gits.set(m.id, run);
    return run;
  }

  hasGit(m) { return !!m.workspace && fs.existsSync(path.join(m.workspace, '.git')); }

  /** Commit the project folder after a build turn (only if it is a git repository). Resolves {sha, files} or null. */
  async checkpoint(m, label) {
    if (!this.hasGit(m)) return null;
    return this.gitTurn(m, () => this.commitAll(m, label));
  }

  async commitAll(m, label) {
    if ((await this.git(m, 'add', '-A')).code !== 0) return null;
    const c = await this.git(m, 'commit', '-q', '--no-verify', '-m', label.slice(0, 200));
    if (c.code !== 0) return { sha: null, files: [] }; // nothing changed
    m.checkpoints = (m.checkpoints || 0) + 1;
    const show = await this.git(m, 'show', '--name-status', '--format=%h', 'HEAD');
    const lines = show.stdout.trim().split('\n');
    const sha = lines.shift() || null;
    const files = lines.filter(Boolean).map((l) => { const [st, ...p] = l.split('\t'); return { st: st[0], path: p.at(-1) }; });
    return { sha, files };
  }

  /** Write files of Conclave Studio's own, and commit those alone, so they never count as a seat's changes. */
  writeOwn(m, dir, files, label) {
    return this.gitTurn(m, async () => {
      const changed = writeFiles(m, dir, files);
      const rel = m.workspace ? path.relative(m.workspace, dir) : '..';
      if (!changed.length || !this.hasGit(m) || rel.startsWith('..') || path.isAbsolute(rel)) return changed;
      const paths = changed.map((f) => path.join(rel, ...f.split('/')).split(path.sep).join('/'));
      if ((await this.git(m, 'add', '--', ...paths)).code === 0) await this.git(m, 'commit', '-q', '--no-verify', '-m', label.slice(0, 200), '--', ...paths);
      return changed;
    });
  }

  /** Undo one build turn's changes with `git revert`, leaving the history intact. */
  async revert(id, msgId) {
    const m = this.need(id);
    const msg = m.transcript.find((x) => x.id === msgId);
    if (!msg?.sha) throw Object.assign(new Error('That reply has no checkpoint to undo'), { status: 400 });
    if (msg.reverted) return;
    if (m.seats.some((s) => s.status === 'thinking' && s.build)) throw Object.assign(new Error('Wait until no seat is building, then undo'), { status: 409 });
    const r = await this.gitTurn(m, async () => {
      const x = await this.git(m, 'revert', '--no-edit', msg.sha);
      if (x.code !== 0) await this.git(m, 'revert', '--abort');
      return x;
    });
    if (r.code !== 0) {
      throw Object.assign(new Error(`Could not undo it cleanly: ${(r.stderr || r.stdout).trim().split('\n').slice(-1)[0] || 'git refused'}. The folder is unchanged.`), { status: 409 });
    }
    msg.reverted = true;
    m.checkpoints = (m.checkpoints || 0) + 1;
    await this.sync(m);
    this.note(m, `Undid ${this.nameOf(m, msg.from)}'s changes (${msg.changed?.length || 0} file${msg.changed?.length === 1 ? '' : 's'}, checkpoint ${msg.sha}).`);
  }

  // ---- the local working copy, for project folders an app's sandbox cannot use

  copyPlace(m) { const base = path.join(this.store.copiesDir, m.id); return { base, dir: path.join(base, 'files') }; }

  /** Move the seats to a copy of the project folder on this PC. The project folder stays where the work ends up. */
  async useWorkCopy(m, why) {
    m.copyWanted = null;
    if (!m.workspace || m.workCopy) return this.sync(m);
    m.workCopy = { ...this.copyPlace(m), why: String(why || '').slice(0, 400), since: Date.now() };
    const r = await this.sync(m);
    this.note(m, `Seats now work in a copy of the project folder on this PC. Why: ${m.workCopy.why || 'the chair asked for it'} The copy is at ${m.workCopy.dir}. Conclave Studio keeps it in step with ${m.workspace}, so what seats make still lands there${r ? '' : ' as soon as that folder can be reached'}.`, { event: 'workcopy' });
  }

  /** Bring the working copy and the project folder into step. Resolves what changed, or null. Never rejects. */
  sync(m, seat = null) {
    if (!m.workCopy || !m.workspace) return Promise.resolve(null);
    const run = (this.syncs.get(m.id) || Promise.resolve()).then(() => this.syncOnce(m, seat));
    this.syncs.set(m.id, run);
    return run;
  }

  async syncOnce(m, seat) {
    const wc = m.workCopy, file = path.join(wc.base, 'sync.json');
    const once = (key, text) => { wc.said = wc.said || {}; if (!wc.said[key]) { wc.said[key] = true; this.note(m, text, { event: 'sync' }); } };
    let state = { files: {} };
    try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* the first sync */ }
    try {
      fs.mkdirSync(wc.dir, { recursive: true });
      const r = await syncFolders({ home: m.workspace, work: wc.dir, state, keepDir: path.join(wc.base, 'replaced'), seatTag: `${seat?.name || 'a seat'}'s version`.replace(/[<>:"/\\|?*]+/g, ' ') });
      fs.writeFileSync(file, JSON.stringify(state));
      if (wc.said?.lost) { wc.said.lost = false; this.note(m, `The project folder can be reached again, and the work done meanwhile has been copied to it.`, { event: 'sync' }); }
      if (r.refilled) this.note(m, 'The working copy had been emptied, so it was filled again from the project folder. Nothing was removed from the project folder.', { event: 'sync' });
      for (const c of r.conflicts) this.note(m, `${c.path} was changed in the project folder and by a seat at the same time. The project folder's version was kept, and the seat's is beside it as “${path.posix.basename(c.kept)}”.`, { event: 'sync' });
      if (r.tooBig.length) once('big', `Not copied for the seats, because of size: ${r.tooBig.slice(0, 5).map((f) => `${f.path} (${Math.round(f.size / 1048576)} MB)`).join(', ')}${r.tooBig.length > 5 ? ` and ${r.tooBig.length - 5} more` : ''}. Seats cannot open these files.`);
      if (r.errors.length) once(`err:${r.errors[0].path}`, `Could not copy ${r.errors.slice(0, 3).map((e) => `${e.path} (${e.error})`).join(', ')}${r.errors.length > 3 ? ` and ${r.errors.length - 3} more` : ''}. Conclave Studio tries again before the next turn.`);
      wc.synced = Date.now();
      // work copied back by another seat's sync, while this seat was still writing, is still a building seat's work
      const key = (f) => f.path;
      const out = [...new Map([...(wc.unclaimed || []), ...r.out].map((f) => [key(f), f])).values()];
      wc.unclaimed = seat ? [] : out.slice(-200);
      r.moved = out;
      return r;
    } catch (e) {
      once('lost', `The project folder cannot be reached (${e.code === 'EMPTIED' ? e.message : e.code || e.message}). Seats carry on in the working copy, and their work is copied back when the folder returns: ${m.workspace}`);
      return null;
    }
  }

  // ---- the meeting's own files: deliveries as they arrive, and the record

  /** The folder this meeting's files go in: the chair's choice, else the project folder, else the save folder. */
  filesDir(m) {
    const parent = this.config.get().filesDir || (m.workspace ? path.join(m.workspace, 'Meetings') : this.store.filesDir);
    return parent ? meetingFolder(m, parent) : null;
  }

  /** The meeting's own folder as a path inside the project ("Meetings/2026-12-20 Story Room"), or null when it is elsewhere. */
  ownRel(m, dir) {
    const rel = m.workspace ? path.relative(m.workspace, dir) : '..';
    return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel.split(path.sep).join('/');
  }

  /**
   * A seat that made or changed a delivery's file in this turn has delivered it: that file is the version, and
   * its text is kept with the meeting. Without this, the seat's file and Conclave Studio's copy are both live.
   */
  adoptFile(m, asset, msg) {
    const v = asset.versions.at(-1);
    if (v.msgId !== msg.id || !msg.changed?.length || !m.workspace) return;
    const was = assetPath(m, asset), key = titleKey(asset.title);
    const own = (p) => path.posix.basename(p).replace(/\.[^.]+$/, '').replace(/^\d\d_(?=\S)/, '');
    const f = msg.changed.find((x) => x.st !== 'D' && x.path === was) || msg.changed.find((x) => x.st !== 'D' && (x.path === asset.title || path.posix.basename(x.path) === asset.title || titleKey(own(x.path)) === key));
    if (!f) return;
    v.file = f.path;
    if (!TEXT_EXT.test(f.path)) return;
    try {
      const at = path.join(m.workspace, ...f.path.split('/'));
      if (fs.statSync(at).size > 1024 * 1024) return;
      v.text = fs.readFileSync(at, 'utf8');
      asset.words = v.words = countWords(v.text);
      const dir = this.filesDir(m), rel = dir && this.ownRel(m, dir);
      if (rel && f.path.startsWith(`${rel}/`)) (m.written ||= {})[f.path.slice(rel.length + 1)] = digest(v.text);
    } catch { /* it has gone again: the message is what is left */ }
  }

  /** The manifest as it stands: it also lists assigned work, so it is written again when that is settled. */
  async saveManifest(m) {
    if (!m.assets.length || m.deleted) return;
    try { const dir = this.filesDir(m); if (dir) await this.writeOwn(m, dir, [{ path: 'manifest.md', text: manifestMarkdown(m) }], 'Conclave Studio: manifest'); } catch { /* the folder is out of reach: the next save tries again */ }
  }

  /** Change files of the project outside a turn, committed on their own so no seat is credited with them. */
  tidy(m, label, fn) {
    return this.gitTurn(m, async () => {
      const paths = fn();
      if (!paths.length || !this.hasGit(m)) return;
      for (const p of paths) await this.git(m, 'add', '-A', '--', p);
      await this.git(m, 'commit', '-q', '--no-verify', '-m', label.slice(0, 200), '--', ...paths);
    });
  }

  /** Save one delivery as it arrives: one current copy, every older version in _superseded, and the manifest. */
  async saveAsset(m, asset) {
    const v = asset.versions.at(-1), src = m.transcript.find((x) => x.id === asset.msgId);
    try {
      const dir = this.filesDir(m);
      if (!dir) return;
      const files = assetFiles(m, asset), live = livePath(m, asset), rel = this.ownRel(m, dir);
      const mine = files.some((f) => f.path === live);
      asset.file = asset.retired ? null : v.file || (mine ? path.join(dir, ...live.split('/')) : src?.changed?.find((f) => f.st !== 'D')?.path || null);
      const said = await this.writeOwn(m, dir, [...files, { path: 'manifest.md', text: manifestMarkdown(m) }], `Conclave Studio: ${asset.title}`);
      const kept = said.find((p) => / \(edited(?: \d+)?\)\.md$/.test(p) && p.startsWith('assets/'));
      if (kept) this.note(m, `“${asset.title}” had been changed in the folder since it was saved. That copy is kept as ${kept}.`, { event: 'kept' });
      // whatever was the current copy before is not left lying beside the new one
      const seatLive = v.file && !asset.retired ? v.file : null;
      if (!mine && !(rel && seatLive === `${rel}/${live}`)) {
        const gone = clearFiles(m, dir, [live]);
        if (gone.length && rel) await this.tidy(m, `Conclave Studio: ${asset.title}`, () => gone.map((p) => `${rel}/${p}`));
      }
      const stale = m.workspace ? asset.versions.filter((x) => x.file && !x.moved && x.file !== seatLive && !(rel && x.file === `${rel}/${live}`)) : [];
      if (stale.length) await this.tidy(m, `Conclave Studio: replaced ${asset.title}`, () => stale.map((x) => {
        const at = path.join(m.workspace, ...x.file.split('/'));
        let now = null;
        try { now = fs.readFileSync(at, 'utf8'); } catch { x.moved = true; return null; }
        if (x.text === undefined || now !== x.text) { x.moved = true; this.note(m, `${x.file} is an older copy of “${asset.title}”, but it has changed since it was delivered, so it was left where it is. Remove it yourself if you no longer need it.`, { event: 'kept' }); return null; }
        fs.rmSync(at); x.moved = true;
        return x.file;
      }).filter(Boolean));
      this.changed(m);
    } catch (e) { this.note(m, `“${asset.title}” could not be saved as a file (${e.code || e.message}). Its full text is in the message; use Export files to try again.`, { event: 'nofile' }); }
  }

  /** Write the whole record: minutes, decisions, actions, pickup notes and every delivery in full. */
  async exportFiles(id) {
    const m = this.need(id);
    const files = bundleFiles(m);
    let dir;
    try {
      dir = this.filesDir(m);
      if (dir) await this.writeOwn(m, dir, files, 'Conclave Studio: meeting files');
    } catch (e) { throw Object.assign(new Error(`Could not write the files${e.path ? ` (${e.path})` : ''}: ${e.code || e.message}. Check that the folder can be reached, then try again.`), { status: 500 }); }
    if (!dir) throw Object.assign(new Error('There is no folder to export to. Choose a save folder on the home screen.'), { status: 409 });
    for (const a of m.assets) { const own = assetFiles(m, a).find((f) => f.path === livePath(m, a)); if (own && !a.file) a.file = path.join(dir, ...own.path.split('/')); }
    this.changed(m);
    return { dir, files: files.length, deliveries: files.filter((f) => /^assets\/(?!_superseded)/.test(f.path)).length };
  }

  /**
   * A new version is compared with the one before it. When the chair asked for an edit, a version that changes
   * something the seat did not list waits: the last version stays the current one until the chair decides.
   */
  async compare(m, a, msg, edit) {
    const n = a.versions.length, v = a.versions[n - 1];
    const before = assetText(m, a, n - 1), after = assetText(m, a, n);
    if (n < 2 || !before || !after) return true;
    const c = compareVersions(before, after, v.file ? msg.text : '');
    v.diff = { changes: c.changes.length, unlisted: c.unlisted, list: c.hasList };
    const hold = edit && c.unlisted > 0, name = this.nameOf(m, v.from);
    const say = `${c.changes.length} change${c.changes.length === 1 ? '' : 's'} from version ${n - 1}${!c.changes.length ? '' : !c.hasList ? ', with no list of them from the seat' : c.unlisted ? `, ${c.unlisted} of them not in the seat's own list` : ', all in the seat\'s own list'}`;
    if (hold) {
      await this.holdVersion(m, a);
      this.note(m, `“${a.title}” from ${name} is waiting for ${m.chair.name}: ${say}. Version ${n - 1} is still the current one.`, { event: 'held' });
      return false;
    }
    const late = m.signs.filter((s) => s.assetId === a.id && s.version === n - 1).map((s) => this.nameOf(m, s.seatId));
    if (c.changes.length) this.note(m, `“${a.title}” is now version ${n}, from ${name}: ${say}.${late.length ? ` Signed for an earlier version, so out of date: ${late.join(', ')}.` : ''}`, { event: 'compared' });
    return true;
  }

  /** Put a new version to one side. A file the seat has already changed goes back to the current version's text. */
  async holdVersion(m, a) {
    const n = a.versions.length - 1, was = assetText(m, a, n), prevFile = a.versions[n - 1].file || null;
    const v = a.versions.pop(), prev = a.versions.at(-1);
    Object.assign(a, { msgId: prev.msgId, words: prev.words, ts: prev.ts });
    a.pending = v;
    if (!v.file || v.text === undefined) return;
    const dir = this.filesDir(m), rel = dir && this.ownRel(m, dir), at = path.join(m.workspace, ...v.file.split('/'));
    const live = rel ? `${rel}/${livePath(m, a)}` : null;
    const text = v.file === prevFile ? was : v.file === live ? assetFiles(m, a).find((f) => f.path === livePath(m, a))?.text : null;
    await this.tidy(m, `Conclave Studio: ${a.title} is waiting for the chair`, () => {
      try { if (text) fs.writeFileSync(at, text); else fs.rmSync(at); } catch { return []; }
      return [v.file];
    });
    if (v.file === live && text) m.written[livePath(m, a)] = digest(text);
    if (v.file !== prevFile) delete v.file; // saved by Conclave Studio in the usual place if the chair accepts it
  }

  /** The chair's decisions about a delivery: accept or turn down a waiting version, retire it, or bring it back. */
  async assetControl(id, { assetId, op } = {}) {
    const m = this.need(id), a = m.assets.find((x) => x.id === assetId), chair = m.chair.name;
    if (!a) throw Object.assign(new Error('That delivery is not in this meeting'), { status: 404 });
    const none = (text) => Object.assign(new Error(text), { status: 409 });
    if (op === 'accept') {
      const v = a.pending;
      if (!v) throw none('Nothing is waiting for that delivery');
      a.pending = null;
      for (const x of a.versions) x.from ??= a.from;
      a.versions.push(v);
      Object.assign(a, { msgId: v.msgId, words: v.words, ts: v.ts });
      if (v.file && v.text !== undefined) await this.tidy(m, `Conclave Studio: ${a.title}, accepted by the chair`, () => { const at = path.join(m.workspace, ...v.file.split('/')); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, v.text); return [v.file]; });
      this.note(m, `${chair} accepted “${a.title}” version ${a.versions.length}. It is the current version now.`, { event: 'accepted' });
    } else if (op === 'reject') {
      if (!a.pending) throw none('Nothing is waiting for that delivery');
      const who = this.nameOf(m, a.pending.from);
      a.pending = null;
      this.note(m, `${chair} turned down the new version of “${a.title}” from ${who}. Version ${a.versions.length} is still the current one: work from that.`, { event: 'turned-down' });
    } else if (op === 'retire') {
      if (a.retired) return m;
      a.retired = Date.now(); a.pending = null;
      this.note(m, `${chair} retired “${a.title}” from ${this.nameOf(m, a.from)}. Don't use it. Its text is kept in assets/_superseded.`, { event: 'retired' });
    } else if (op === 'restore') {
      if (!a.retired) return m;
      if (m.assets.some((x) => x !== a && !x.retired && titleKey(x.title) === titleKey(a.title))) throw none('Another current delivery has this title. Retire that one first.');
      delete a.retired;
      const v = a.versions.at(-1), dir = this.filesDir(m);
      if (v.file && v.text !== undefined) { delete v.file; delete v.moved; } // its own file was cleared away: it is saved in the usual place now
      if (dir) clearFiles(m, dir, [oldPath(m, a, a.versions.length)]);
      this.note(m, `${chair} brought back “${a.title}”.`, { event: 'restored' });
    } else throw Object.assign(new Error('Unknown action for a delivery'), { status: 400 });
    await this.saveAsset(m, a);
    this.changed(m);
    return m;
  }

  /** What changed between a version of a delivery (or the one that is waiting) and the version before it. */
  changesOf(m, a, version = 0) {
    const pending = !version && !!a.pending, n = version || a.versions.length;
    const v = pending ? a.pending : a.versions[n - 1], base = pending ? a.versions.length : n - 1;
    const msg = v && m.transcript.find((x) => x.id === v.msgId);
    const before = base > 0 ? assetText(m, a, base) : null, after = v?.text || msg?.text || null;
    if (!before || !after) return null;
    return { title: a.title, from: base, to: base + 1, pending, by: this.nameOf(m, v.from || a.from), ...compareVersions(before, after, v.file ? msg?.text || '' : '') };
  }

  /** The project's files and their times, to tell what a build turn changed where there is no git to ask. */
  snapshot(m) { return new Map(projectFiles(m, 5000).map((f) => [f.path, `${f.size}:${f.mtime}`])); }
  filesSince(m, was) {
    const now = this.snapshot(m), dir = this.filesDir(m), rel = dir && this.ownRel(m, dir), out = [];
    // files Conclave Studio wrote meanwhile are not the seat's
    const own = (p) => { if (!rel || !p.startsWith(`${rel}/`)) return false; try { return m.written?.[p.slice(rel.length + 1)] === digest(fs.readFileSync(path.join(m.workspace, ...p.split('/')))); } catch { return false; } };
    for (const [p, sig] of now) if (was.get(p) !== sig && !own(p)) out.push({ st: was.has(p) ? 'M' : 'A', path: p });
    for (const p of was.keys()) if (!now.has(p) && !(rel && p.startsWith(`${rel}/`))) out.push({ st: 'D', path: p });
    return out;
  }

  nameOf(m, id) { return id === 'chair' ? m.chair.name : m.seats.find((s) => s.id === id)?.name || 'Unknown'; }

  /** Import a Conclave 1 export (.conclave.json) or a Conclave 2 meeting file. */
  importMeeting(data) {
    if (!data || !Array.isArray(data.seats) || !Array.isArray(data.transcript)) throw Object.assign(new Error('This is not an Edge Conclave Studio or Conclave meeting file'), { status: 400 });
    const site2provider = { chatgpt: 'codex', claude: 'claude', gemini: 'gemini', antigravity: 'agy', demo: 'demo' };
    const map = {};
    const seats = data.seats.filter((s) => !s.removed).map((s) => {
      const id = uid('s'); map[s.id] = id;
      return {
        id, provider: s.provider || site2provider[s.site] || 'claude', model: s.model || '', name: s.name, role: s.role || 'Participant',
        specialization: s.specialization || '', persona: s.persona || '', personaId: s.personaId || null, instructions: s.instructions || '',
        facilitator: !!s.facilitator, voice: s.voice || null, status: 'idle', turns: s.turns || 1, repeats: 0, fails: 0, lastNorm: '', pickup: s.pickup || null, build: !!s.build,
      };
    });
    const from = (f) => (f === 'chair' || f === 'system' ? f : map[f] || null);
    const transcript = data.transcript.map((x) => ({ ...x, from: from(x.from), history: undefined, retry: undefined, kind: x.kind === 'msg' || x.kind === 'system' || x.kind === 'pass' || x.kind === 'ballot' ? x.kind : (x.from === 'system' ? 'system' : 'msg') }))
      .filter((x) => x.from && !x.private && (x.text || '').trim());
    // Conclave 2 files carry `list` and `actions`; Conclave 1 files and rebuilt minutes carry named `lists`
    const named = (pred) => (data.lists || []).filter(pred).flatMap((l) => l.items || []);
    const aside = (i) => (i.aside || i.archivedOpen ? { done: true, archived: i.archived || Date.now(), archivedOpen: true } : i.archived ? { archived: i.archived } : {});
    const items = (data.list || named((l) => l.name !== 'Action items')).map((i) => ({ id: uid('i'), text: i.text, by: from(i.by) || 'chair', done: !!i.done, ...aside(i) }));
    const actions = (data.actions || named((l) => l.name === 'Action items')).map((i) => ({ ...(data.actions ? i : {}), id: uid('t'), text: i.text, by: from(i.by) || 'chair', owner: from(i.owner), done: !!i.done, ...aside(i) }));
    const m = {
      id: uid('m'), format: 'conclave2-meeting', createdAt: Date.now(), updatedAt: Date.now(), status: 'adjourned',
      title: data.title || 'Imported meeting', objective: data.objective || '', styleId: getStyle(data.styleId)?.id === data.styleId ? data.styleId : 'roundtable',
      agenda: (data.agenda || []).map((a) => ({ id: uid('a'), text: a.text || String(a), done: !!a.done })),
      chair: data.chair || { name: 'Chair', title: 'Chair' }, seats,
      docs: (data.docs || []).filter((d) => d.kind === 'text' || d.kind === 'link' || d.text).map((d) => ({ id: uid('d'), kind: d.kind === 'link' ? 'link' : 'text', name: d.name, content: d.content || d.text || '', url: d.url || '' })),
      settings: { floor: data.settings?.floor || 'round', crossCap: data.settings?.crossCap ?? 3, maxWords: data.settings?.maxWords || 80, extraRules: data.settings?.extraRules || '', timeBoxMin: data.settings?.timeBoxMin || 0, voteThreshold: data.settings?.voteThreshold || 0,
        listCap: Math.max(0, Math.min(200, Number(data.settings?.listCap) || 0)), geminiTrust: data.settings?.geminiTrust !== false, testRun: !!data.settings?.testRun },
      ...(Array.isArray(data.rulings) ? { rulings: data.rulings.map((r) => ({ ...r, asks: (r.asks || []).map((a) => ({ ...a, from: from(a.from) || 'chair' })) })) } : {}),
      tasks: (data.tasks || []).map((t) => ({ ...t, seatId: from(t.seatId) })).filter((t) => t.seatId),
      transcript, board: data.board || '', list: items, actions, motions: data.motions || [], votes: (data.votes || []).filter((v) => v.result).map((v) => ({ ...v, ballots: [] })),
      assets: (data.assets || []).map(({ file, ...a }) => ({ ...a, from: from(a.from) || 'chair', ...(a.loggedBy ? { loggedBy: from(a.loggedBy) } : {}),
        ...(Array.isArray(a.versions) ? { versions: a.versions.map((v) => (v.from ? { ...v, from: from(v.from) || 'chair' } : v)) } : {}), ...(a.pending ? { pending: { ...a.pending, from: from(a.pending.from) || 'chair' } } : {}) })), hands: [],
      signs: (data.signs || []).map((s) => ({ ...s, seatId: from(s.seatId) })).filter((s) => s.seatId), importedFrom: data.id || null,
      workspace: data.workspace || null, statusLine: data.statusLine || '', progress: data.progress ?? null, checkpoints: 0,
      pages: Array.isArray(data.pages) ? data.pages.map((p) => ({ ...p, by: from(p.by) })) : undefined, page: data.page || null, fileNotes: data.fileNotes || {},
    };
    if (m.pages && !m.pages.some((p) => p.id === m.page)) m.page = m.pages[0]?.id || null;
    ensureMeeting(m);
    m.asks = [];
    this.meetings.set(m.id, m);
    this.note(m, `Imported from an earlier meeting with ${transcript.length} messages. Press Resume to continue where it left off.`);
    return m;
  }

  // ---- calling one seat

  key(m, seat) { return `${m.id}:${seat.id}`; }

  /**
   * One call to a seat's AI app, one at a time per seat. Resolves {ok, text|error}. `prompt` may be a function,
   * so a turn that has waited is briefed with the meeting as it is when it starts.
   */
  async call(m, seat, prompt, opts = {}) {
    const ep = opts.ep ?? this.ep(m);
    for (;;) {
      const r = await this.callOnce(m, seat, prompt, { ...opts, ep });
      if (r.held) {
        // no build starts while a vote is being taken: it would keep the room waiting for that seat's ballot
        if (!seat.held) { seat.held = 'vote'; this.changed(m); }
        await Promise.all(this.votesIn(m).map((c) => c.over));
        seat.held = null;
        continue;
      }
      if (r.useCopy) { await this.useWorkCopy(m, `${r.error}.`); continue; }
      return r;
    }
  }

  callOnce(m, seat, prompt, { build = false, ep, purpose = 'turn', gate = null, onStart = null, minutes = 0, slow = 0 }) {
    const k = this.key(m, seat);
    const prev = this.chains.get(k) || Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      if (m.deleted || ep !== this.ep(m)) return { ok: false, kind: 'cancelled', stopped: true, error: 'Stopped by the chair' };
      if (gate && !gate()) return { ok: false, kind: 'cancelled', error: 'No longer needed' };
      build = build && canBuild(seat.provider); // it may have changed app while it waited
      if (build && this.votesIn(m).length) return { held: true };
      const ac = new AbortController();
      onStart?.(ac);
      this.live.set(k, ac);
      seat.status = 'thinking'; seat.since = Date.now(); seat.lastError = null; seat.working = build ? 'build' : purpose;
      this.changed(m);
      const cfg = this.config.get();
      // a second try after running out of time gets twice as long
      const timeoutMs = Math.min(build ? 7200 : 3600, Math.max(build ? cfg.buildTimeoutSec || 1200 : cfg.timeoutSec || 240, minutes * 60) * 2 ** slow) * 1000;
      const files = build ? 'write' : m.workspace ? 'read' : 'none';
      let before = null;
      let r, text = '', moved = null, inCopy = false, again = false;
      try {
        if (m.copyWanted) await this.useWorkCopy(m, m.copyWanted);
        else await this.sync(m); // what changed in the project folder since the last turn
        inCopy = !!m.workCopy;
        if (build && !inCopy && !this.hasGit(m)) before = this.snapshot(m);
        text = typeof prompt === 'function' ? prompt() : prompt;
        const run = () => (ac.signal.aborted ? { ok: false, kind: 'cancelled', error: 'Cancelled by the chair' } : this.ask({
          provider: seat.provider, model: seat.model, prompt: text, timeoutMs, signal: ac.signal, config: cfg, files, trust: m.settings.geminiTrust !== false,
          // a sandbox that cannot use the folder is stopped at its first error, unless a talk turn could still answer
          sandboxStop: build || (!!m.workspace && !inCopy),
          cwd: workingFolder(m) || path.join(this.store.workDir, seat.provider), demo: (p) => this.demo(p, ac.signal),
        }));
        r = await run();
        // an app that crashed or ran short of memory often starts the second time, once others have finished.
        // A build turn is not repeated by itself: it may have changed files already.
        if (!r.ok && !build && ['crash', 'memory'].includes(r.reason) && !ac.signal.aborted) { again = true; await sleep(this.retryWait ?? 3000); r = await run(); }
        if (r.ok && inCopy) r.text = fromCopy(m, r.text);
        if (before) moved = { moved: this.filesSince(m, before) };
        else if (build) moved = await this.sync(m, seat); // also after a failure: files made before it are still the seat's work
      } catch (e) { r = { ok: false, kind: 'failed', error: String(e.message || e) }; }
      if (this.live.get(k) === ac) this.live.delete(k);
      if (moved) r.moved = moved.moved;
      if (r.kind === 'sandbox' && m.workspace && !inCopy) r.useCopy = true; // try again in the copy, even if another seat has just started it
      if (!r.ok && r.kind === 'cancelled' && ep !== this.ep(m)) r.stopped = true;
      this.onCall({ meeting: m.title, meetingId: m.id, seat: seat.name, provider: seat.provider, purpose: build ? 'build' : purpose, files, ok: r.ok, kind: r.kind || null, reason: r.reason || null, ms: r.ms ?? null, error: r.ok ? null : r.error, args: r.args || null, promptChars: text.length, ...(again ? { secondTry: true } : {}), ...(m.workCopy ? { workCopy: true } : {}) });
      if (r.useCopy) { seat.status = 'idle'; seat.since = null; seat.working = null; this.changed(m); return r; }
      seat.status = r.ok || r.kind === 'cancelled' ? 'idle' : 'error'; seat.since = null; seat.working = null;
      seat.lastError = r.ok || r.kind === 'cancelled' ? null : r.error; seat.lastMs = r.ms;
      seat.outOf = !r.ok && ['credits', 'limit'].includes(r.reason) ? r.reason : r.kind === 'cancelled' ? seat.outOf || null : null;
      // a limit belongs to the app, so every seat on it shows it, and none looks ready until the app answers again
      if (r.ok || seat.outOf) for (const s of m.seats) if (s.provider === seat.provider) s.outOf = r.ok ? null : seat.outOf;
      if (r.kind !== 'cancelled') this.usage.add(seat.provider, { ok: r.ok, reason: r.reason });
      if (r.ok) { seat.fails = 0; if (seat.benched) { seat.benched = null; this.note(m, `${seat.name} answered again and is back in the rotation.`); } }
      else if (r.kind !== 'cancelled') {
        r.benchedNow = this.failed(m, seat, r);
        // a turn posts its error first and then this note; other calls (ballots, summaries) have no error post
        if (r.benchedNow && purpose !== 'turn' && purpose !== 'rollcall') this.benchNote(m, seat, r);
      }
      this.changed(m);
      return r;
    });
    this.chains.set(k, run);
    return run;
  }

  /** After repeated failures (or when its app is missing), a seat sits out automatic rounds. True when it just started sitting out. */
  failed(m, seat, r) {
    seat.fails = (seat.fails || 0) + 1;
    if (seat.benched || (r.kind !== 'missing' && seat.fails < BENCH_AFTER)) return false;
    seat.benched = { reason: r.error, at: Date.now(), missing: r.kind === 'missing' };
    return true;
  }

  benchNote(m, seat) {
    this.note(m, `${seat.name} is sitting out after ${seat.benched?.missing ? 'its app could not be found' : `${seat.fails} failed turns in a row`}. It skips rounds and votes until you press Retry, switch its app, or @mention it.`, { event: 'benched' });
  }

  async demo(prompt, signal) {
    const delay = Number(process.env.CONCLAVE_DEMO_DELAY || 600);
    await new Promise((res) => { const t = setTimeout(res, delay); signal?.addEventListener('abort', () => { clearTimeout(t); res(); }); });
    if (signal?.aborted) return { ok: false, kind: 'cancelled', error: 'Cancelled by the chair' };
    return { ok: true, text: demoAnswer(prompt), ms: delay };
  }

  cancel(id, seatId) {
    const m = this.need(id);
    const seat = m.seats.find((s) => s.id === seatId);
    if (!seat) return;
    this.live.get(this.key(m, seat))?.abort();
  }

  /** Seats in the room (not muted). */
  active(m) { return m.seats.filter((s) => !s.muted && !s.removed); }
  /** Seats that take part in automatic rounds, votes and adjourn (not sitting out after failures). */
  available(m) { return this.active(m).filter((s) => !s.benched); }

  mentioned(m, text, exceptId) {
    if (/@(all|everyone)\b/i.test(text)) return this.available(m).filter((s) => s.id !== exceptId);
    const named = new Set(mentionsIn(m.seats.filter((s) => !s.removed), text).map((s) => s.id));
    return this.active(m).filter((s) => s.id !== exceptId && named.has(s.id));
  }

  // ---- turns

  /**
   * A line for work every seat is asked for together: `await line(seat, fn)` runs `fn` once fewer than AT_ONCE
   * others in the same line are running. With 18 apps started in one second, six failed on a 24 GB PC.
   */
  line(m) {
    let free = AT_ONCE;
    const waiting = [];
    return async (seat, fn) => {
      if (free) free--;
      else {
        seat.held = 'line'; this.changed(m);
        await new Promise((go) => waiting.push(go)); // the seat that finishes hands its place on
        seat.held = null; this.changed(m);
      }
      try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else free++; }
    };
  }

  async turn(m, seat, reason, ctx, budget = {}) {
    if (budget.ep === undefined) budget.ep = this.ep(m); // the budget is shared by one chair message's whole exchange
    const t = { m, seat, done: this.takeTurn(m, seat, reason, ctx, budget).then(async (msg) => { if (ctx?.task) { this.settle(m, seat, ctx.task, msg); await this.saveManifest(m); } return msg; }) };
    this.turning.add(t);
    try { return await t.done; } finally { this.turning.delete(t); }
  }

  /** Whether assigned work arrived. Until it does, or the chair drops it, adjourning asks first. */
  settle(m, seat, id, msg) {
    const t = m.tasks.find((x) => x.id === id);
    if (!t || t.status === 'dropped') return;
    const words = countWords(msg?.text || '');
    const done = msg && msg.kind !== 'pass' && (t.chat ? !blocked(msg.text) : msg.changed?.length || inLog(m, msg) || (words >= DELIVERY_WORDS && !blocked(msg.text)));
    Object.assign(t, done ? { status: 'delivered', msgId: msg.id, why: null }
      : { status: 'missing', msgId: msg?.id || null, why: !msg ? seat.lastError || 'the turn was stopped' : msg.kind === 'pass' ? 'it passed' : blocked(msg.text) ? 'it said it could not do it' : 'it answered without delivering' });
    this.changed(m);
  }

  async takeTurn(m, seat, reason, ctx, budget) {
    const ep = budget.ep;
    if (ep !== this.ep(m) || m.deleted) return null;
    // "may change files" can be given for one piece of work, without turning building on for the seat
    const as = () => (ctx?.build ? { ...seat, build: true } : seat);
    const build = !!(as().build && canBuild(seat.provider) && m.workspace && reason !== 'rollcall');
    if (budget.deliver && reason !== 'rollcall') ctx = { ...ctx, deliver: true };
    let read = {}; // the version of each delivery there was to read when the turn began: what a signature covers
    const r = await this.call(m, seat, () => { read = Object.fromEntries(m.assets.map((a) => [a.id, a.versions?.length || 1])); return turnPrompt(m, as(), reason, ctx || {}); }, { build, ep, slow: ctx?.slow || 0, minutes: ctx?.minutes || 0, purpose: reason === 'rollcall' ? 'rollcall' : 'turn' });
    if (!r.ok) {
      if (r.stopped) return null;
      if (r.kind !== 'cancelled') this.post(m, { from: 'system', kind: 'error', seatId: seat.id, text: `${seat.name}: ${r.error}`, retry: { seatId: seat.id, reason, ctx, ...(r.kind === 'timeout' ? { timedOut: true } : {}) } });
      else this.note(m, `${seat.name}'s turn was cancelled.`);
      if (r.benchedNow) this.benchNote(m, seat);
      return null;
    }
    let cp = build ? await this.checkpoint(m, `${seat.name}: ${parseTags(r.text).clean.split('\n')[0].slice(0, 120) || 'turn'}`) : null;
    if (!cp && r.moved?.length) cp = { sha: null, files: r.moved }; // no git, but the working copy shows what changed
    return this.reply(m, seat, r.text, budget, reason, cp, { ...ctx, read });
  }

  async reply(m, seat, text, budget, reason, cp = null, ctx = {}) {
    let { tags, clean, isPass } = parseTags(text);
    // a turn that was already running when the chair adjourned: it is kept, labelled, and moves nothing on
    const late = budget?.ep !== this.ep(m) && (m.adjourning || m.status === 'adjourned');
    if (late) tags = tags.filter((t) => !['NEXT', 'ASK', 'HAND', 'MOTION'].includes(t.type));
    if (ctx?.chat) tags = tags.filter((t) => t.type !== 'ASSET'); // the chair asked for an answer, not a file
    const editing = ctx?.edit && !ctx.chat ? m.assets.find((a) => a.id === ctx.edit && !a.retired) : null;
    // an edit is a new version of that piece, whatever the seat calls it
    if (editing && tags.filter((t) => t.type === 'ASSET').length === 1) tags = tags.map((t) => (t.type === 'ASSET' ? { ...t, value: editing.title } : t));
    // a reply that is only a work note still says something: show the note, not an empty message
    if (!isPass && !clean.trim()) clean = tags.find((t) => t.type === 'DID' && t.value)?.value || tags.find((t) => t.type === 'DOING' && t.value)?.value || clean;
    seat.turns = (seat.turns || 0) + 1;
    m.hands = m.hands.filter((h) => h !== seat.id);
    const changed = cp?.files?.length ? { changed: cp.files.slice(0, 60), changedMore: Math.max(0, cp.files.length - 60), sha: cp.sha } : {};
    let msg;
    if (isPass) msg = this.post(m, { from: seat.id, kind: 'pass', text: `${seat.name} passes.`, ...changed, ...(late ? { late } : {}) });
    else msg = this.post(m, { from: seat.id, text: clean, raw: text, tags, ms: seat.lastMs, ...changed, ...(reason === 'rollcall' ? { rollcall: true } : {}), ...(reason === 'assign' ? { assigned: true } : {}), ...(late ? { late } : {}) });
    const logged = this.applyTags(m, seat, tags, msg, ctx?.read);
    // a turn that changed a delivery's own file has delivered a new version of it, tagged or not
    for (const a of m.assets) if (!a.retired && a.file && !logged.includes(a) && msg.changed?.some((f) => f.st !== 'D' && f.path === assetPath(m, a)) && msg.kind !== 'pass') { if (logAsset(m, seat, a.title, msg) === a) logged.push(a); }
    // assigned work is a delivery whether or not the seat remembered the [[ASSET]] tag
    if (reason === 'assign' && !ctx?.chat && !isPass && !logged.length && !tags.some((t) => t.type === 'ASSET') && !changed.changed && countWords(clean) >= DELIVERY_WORDS && !blocked(clean)) {
      // named by the task's own [[ASSET: title]], else by its heading. A task's first line is an instruction, not a title.
      const asked = [...new Set(parseTags(String(ctx?.extra || '')).tags.filter((t) => t.type === 'ASSET' && t.value).map((t) => t.value))];
      const heading = (clean.match(/^#{1,3} +(.+)$/m) || clean.match(/^\*\*(.{3,90}?)\*\*\s*$/m) || [])[1];
      const n = m.assets.filter((x) => x.from === seat.id && /^Work from /.test(x.title)).length + 1;
      const a = logAsset(m, seat, (editing?.title || (asked.length === 1 && asked[0]) || heading || `Work from ${seat.name}${n > 1 ? ` ${n}` : ''}`).replace(/[*_`#]+/g, ''), msg);
      if (a) logged.push(a);
    }
    for (const a of logged) {
      if (!isPass) this.adoptFile(m, a, msg);
      if (await this.compare(m, a, msg, editing === a)) { a.pending = null; await this.saveAsset(m, a); }
    }
    // a build turn that changed files but said nothing about it still shows what it just did
    if (cp?.files?.length && !tags.some((t) => t.type === 'DID')) this.setWork(seat, { did: `Changed ${cp.files.length} file${cp.files.length === 1 ? '' : 's'}: ${cp.files.slice(0, 3).map((f) => f.path).join(', ')}${cp.files.length > 3 ? '…' : ''}` });

    const n = norm(clean);
    if (!isPass && n && n === seat.lastNorm) {
      seat.repeats = (seat.repeats || 0) + 1;
      this.note(m, `${seat.name} repeated its previous reply word for word; cross-talk was stopped. It will be asked for something new next time.`, { event: 'loop-breaker' });
      return msg;
    }
    if (!isPass) { seat.repeats = 0; seat.lastNorm = n; }
    this.changed(m);

    const facil = m.seats.find((s) => s.facilitator && !s.muted && !s.removed && !s.benched);
    if (!isPass && facil && facil.id !== seat.id && countWords(clean) > SUMMARY_WORDS) this.summarise(m, facil, msg, seat, budget.ep);

    if (budget && budget.left > 0 && !isPass && reason !== 'rollcall') {
      const targets = this.mentioned(m, clean, seat.id).filter((s) => s.status !== 'thinking');
      for (const t of targets) {
        if (budget.left <= 0 || budget.ep !== this.ep(m)) break;
        budget.left--;
        await this.turn(m, t, 'mention', { by: seat.name }, budget);
      }
    }
    return msg;
  }

  setWork(seat, w) {
    seat.work = { ...(seat.work || {}), ...Object.fromEntries(Object.entries(w).map(([k, v]) => [k, String(v).replace(/\s+/g, ' ').trim().slice(0, 160)])), ts: Date.now() };
  }

  /** The seat named by the first @Name in a piece of text, if any. */
  ownerIn(m, text) {
    return mentionsIn(m.seats, text)[0]?.id || null;
  }

  // ---- the flipchart: one page per subject, one page on top

  flip(m, title, by = null) {
    title = String(title).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!title) return null;
    let p = findPage(m, title);
    if (!p) { p = { id: uid('p'), title, text: '', ts: Date.now(), by }; m.pages.push(p); }
    m.page = p.id;
    m.board = p.text;
    return p;
  }

  writeBoard(m, text, by = null) {
    let p = topPage(m);
    if (!p) p = this.flip(m, m.agenda.find((a) => !a.done)?.text || 'Whiteboard', by);
    p.text = String(text); p.ts = Date.now(); p.by = by;
    m.board = p.text;
  }

  /** Apply a reply's inline tags to the meeting. Returns the assets it logged. */
  applyTags(m, seat, tags, msg, read = {}) {
    let advanced = false, proposed = 0;
    const logged = [], cap = listCap(m);
    const refused = new Map(); // seat name → why it cannot take the action given to it
    // a [[PAGE]] flips first, so a [[BOARD]] in the same reply lands on the new page
    const ordered = [...tags.filter((t) => t.type === 'PAGE'), ...tags.filter((t) => t.type !== 'PAGE')];
    for (const t of ordered) {
      if (t.type === 'PROPOSE' && t.value) {
        // one new item per reply; a repeat backs the item already there; a full list takes items from the facilitator only
        const open = m.list.filter((it) => !it.done);
        // an item the chair set aside stays aside when a seat proposes it again
        const same = m.list.find((it) => (!it.done || it.archivedOpen) && sameItem(it.text, t.value));
        if (same) { if (same.by !== seat.id) same.also = [...new Set([...(same.also || []), seat.id])]; continue; }
        if ((proposed && !seat.facilitator) || (open.length >= cap && !seat.facilitator)) continue;
        proposed++;
        m.list.push({ id: uid('i'), text: t.value, by: seat.id, done: false, ts: Date.now() });
        if (open.length + 1 === cap && !m.transcript.slice(-40).some((x) => x.event === 'list-full')) this.note(m, `The working list is full at ${cap} open items. New ideas stay in the messages until the facilitator merges or closes some, or you archive some on the List tab or raise the limit in Settings.`, { event: 'list-full' });
      }
      else if (t.type === 'ACTION' && t.value) {
        if (m.actions.some((a) => !a.done && sameItem(a.text, t.value))) continue;
        let owner = this.ownerIn(m, t.value);
        const why = cannotWork(m, this.seatOf(m, owner));
        if (why) { refused.set(this.nameOf(m, owner), why); owner = null; }
        m.actions.push({ id: uid('t'), text: t.value, by: seat.id, done: false, owner, ts: Date.now() });
      }
      else if (t.type === 'MERGE' && t.value) this.mergeItems(m, seat, t.value);
      else if (t.type === 'MOTION' && t.value) m.motions.push({ id: uid('o'), text: t.value, by: seat.id, status: 'tabled' });
      else if (t.type === 'HAND' && !m.hands.includes(seat.id)) m.hands.push(seat.id);
      else if (t.type === 'PAGE' && t.value) this.flip(m, t.value, seat.id);
      else if (t.type === 'BOARD' && t.value) this.writeBoard(m, t.value, seat.id);
      else if (t.type === 'STATUS' && t.value) m.statusLine = t.value.slice(0, 300);
      else if (t.type === 'PROGRESS') { const n = parseFloat(t.value); if (Number.isFinite(n)) m.progress = Math.max(0, Math.min(100, Math.round(n))); }
      else if (t.type === 'NEXT' && !advanced) {
        // one agenda step per reply, however many times the tag appears; a fresh flipchart page
        // for the next subject, unless this reply already wrote or turned the page
        advanced = true;
        if (!this.askToMove(m, seat.id)) this.advance(m, seat.id, !tags.some((x) => x.type === 'PAGE' || x.type === 'BOARD'));
      }
      else if (t.type === 'ASSET' && t.value) { const a = logAsset(m, seat, t.value, msg); if (a && !logged.includes(a)) logged.push(a); }
      else if (t.type === 'SIGN' && t.value) this.sign(m, seat, t.value, msg, read);
      else if (t.type === 'DID' && t.value) this.setWork(seat, { did: t.value });
      else if (t.type === 'DOING' && t.value) this.setWork(seat, { doing: t.value });
      else if (t.type === 'NEXTUP' && t.value) this.setWork(seat, { next: t.value });
      else if (t.type === 'ASK' && t.value && this.askedAlready(m, seat, t.value)) continue;
      else if (t.type === 'ASK' && t.value) m.asks.push({ id: uid('q'), from: seat.id, text: t.value.slice(0, 600), ts: Date.now(), open: true, msgId: msg.id });
      else if (t.type === 'DONE' && t.value) this.closeItem(m, seat, t.value);
      else if (t.type === 'FILE' && t.value) {
        const [p, ...rest] = t.value.split(/\s+[—–|]\s+|\s+-\s+/);
        const status = rest.join(' ').trim();
        if (p && status) m.fileNotes[p.trim().replace(/\\/g, '/').replace(/^\.\//, '')] = { status: status.slice(0, 60), by: seat.id, ts: Date.now() };
      }
    }
    if (refused.size) {
      const who = [...refused].map(([name, why]) => `${name} (${why})`).join(', ');
      this.note(m, `Not assigned: ${who} cannot take work right now, so ${seat.name}'s new action has no owner yet. The facilitator will give it to someone who can do it.`, { event: 'unassigned' });
    }
    // the first time the room overstays an agenda item, say so; the facilitator's next turn is asked to close it
    const now = agendaNow(m);
    if (now && now.msgs >= now.limit && !m.itemOn.warned) {
      m.itemOn.warned = true;
      this.note(m, `Still on agenda item ${now.n}, “${now.cur.text}”, after ${now.msgs} messages. The facilitator has been asked to wrap it up and move on.`, { event: 'drift' });
    }
    return logged;
  }

  /** [[SIGN: title | CONFIRMED]]: a signature on the version the seat had to read when its turn began. */
  sign(m, seat, value, msg, read) {
    const [what, ...rest] = value.split('|'), key = titleKey(what), verdict = rest.join('|').replace(/\s+/g, ' ').trim().slice(0, 80) || 'signed';
    const live = m.assets.filter((a) => !a.retired);
    const near = live.filter((a) => titleKey(a.title).startsWith(`${key} `));
    const hits = /^(all|everything)$/.test(key) ? live : [live.find((a) => titleKey(a.title) === key) || (near.length === 1 ? near[0] : null)].filter(Boolean);
    if (!hits.length) { this.note(m, `${seat.name} signed “${short(what.trim(), 120)}”, but no current delivery has that title, so the signature was not recorded.`, { event: 'unsigned' }); return; }
    for (const a of hits) {
      m.signs = m.signs.filter((s) => !(s.seatId === seat.id && s.assetId === a.id));
      m.signs.push({ id: uid('g'), seatId: seat.id, assetId: a.id, version: read[a.id] || a.versions.length, verdict, ts: Date.now(), msgId: msg.id });
    }
  }

  /** A question that is already waiting, or that a ruling already answers, does not go to the chair again. */
  askedAlready(m, seat, text) {
    const waiting = m.asks.find((a) => a.open && sameAsk(a.text, text));
    if (waiting) { if (waiting.from !== seat.id) waiting.also = [...new Set([...(waiting.also || []), seat.id])]; return true; }
    const r = rulingsNow(m).findLast((x) => x.asks.some((a) => sameAsk(a.text, text)));
    if (!r) return false;
    this.note(m, `${seat.name} asked something the chair has already ruled on. Ruling ${r.n}: ${r.text}\n\nIf something has changed, ask again and say what changed.`, { event: 'ruled' });
    return true;
  }

  /** The chair's words at the start of a message can move the agenda: "Next item", "Move on to item 5". */
  chairMoves(m, text) {
    // "@Facilitator next item" is as good as "Next item"
    const names = m.seats.map((s) => escRe(s.name)).sort((a, b) => b.length - a.length).join('|');
    const hit = text.replace(new RegExp(`^(?:@(?:all|everyone|${names})(?!\\w)[,:]?\\s*)+`, 'i'), '').match(MOVE_ON_RE);
    if (!hit) return;
    const to = hit[1] ? Number(hit[1]) - 1 : null, at = () => m.agenda.findIndex((a) => !a.done);
    if (to !== null && (to >= m.agenda.length || at() < 0 || at() >= to)) return;
    if (this.askToMove(m, 'chair')) return;
    if (to === null) { this.advance(m, 'chair'); return; }
    while (at() >= 0 && at() < to) this.advance(m, 'chair');
  }

  /**
   * Ask the chair before the agenda moves when someone else moved it moments ago, or when work assigned during
   * this item is still being done. True when it asked, so nothing has moved.
   */
  askToMove(m, by) {
    const now = agendaNow(m);
    if (!now) return false;
    const open = m.tasks.filter((t) => t.status === 'open' && t.ts >= m.itemOn.ts && t.seatId !== by);
    const just = m.moved && m.moved.by !== by && Date.now() - m.moved.ts < (this.moveGap ?? MOVE_GAP);
    if (!just && !open.length) return false;
    if (m.moveAsk) return true;
    const nx = m.agenda[now.n];
    const why = just ? `${this.nameOf(m, m.moved.by)} moved it to this item less than two minutes ago` : `work assigned during this item is still being done by ${[...new Set(open.map((t) => this.nameOf(m, t.seatId)))].join(', ')}`;
    m.moveAsk = { by, text: `${this.nameOf(m, by)} asked to close “${now.cur.text}”${nx ? ` and start “${nx.text}”` : ''}, but ${why}.`, ts: Date.now() };
    this.note(m, `The agenda has not moved. ${m.moveAsk.text} ${m.chair.name} can move it on or stay on this item.`, { event: 'move-ask' });
    return true;
  }

  /** Close the current agenda item and move to the next, with a fresh flipchart page for it. */
  advance(m, by, newPage = true) {
    const cur = m.agenda.find((a) => !a.done);
    if (!cur) return false;
    cur.done = true;
    m.moveAsk = null; m.moved = { by, ts: Date.now() };
    const nx = m.agenda.find((a) => !a.done);
    // a page the facilitator already opened for the next item is used, not a second one beside it
    const ready = nx && m.pages.find((p) => sameItem(p.title, nx.text));
    if (nx && newPage) this.flip(m, ready ? ready.title : nx.text, by === 'chair' ? 'chair' : by);
    agendaNow(m);
    this.note(m, `Agenda: “${cur.text}” done${by === 'chair' ? ` (moved on by ${m.chair.name})` : ''}.${nx ? ` Next: “${nx.text}”.` : ' All agenda items are done.'}`, nx ? {} : { event: 'agenda-done' });
    return true;
  }

  /** [[MERGE: list 4, 9, 12]]: fold repeats into the first item named; the others close as merged. */
  mergeItems(m, seat, value) {
    const key = /\baction/i.test(value) ? 'actions' : 'list';
    const nums = [...new Set((value.match(/\d+/g) || []).map(Number))];
    const items = nums.map((n) => m[key][n - 1]).filter((it) => it && !it.done);
    if (items.length < 2) return;
    const [keep, ...rest] = items;
    for (const it of rest) {
      it.done = true; it.mergedInto = keep.id; it.doneBy = seat.id; it.doneAt = Date.now();
      keep.also = [...new Set([...(keep.also || []), it.by, ...(it.also || [])].filter((id) => id && id !== keep.by))];
      if (key === 'actions' && !keep.owner && it.owner) keep.owner = it.owner;
    }
    this.note(m, `${seat.name} merged ${key === 'list' ? 'list items' : 'actions'} ${nums.slice(1).filter((n) => rest.includes(m[key][n - 1])).join(', ')} into ${nums[0]}: “${keep.text.slice(0, 120)}”.`, { event: 'merged' });
  }

  /** [[DONE: action 2]] or [[DONE: list 3]]: tick off an item by its number as listed to the facilitator. */
  closeItem(m, seat, value) {
    const n = parseInt((value.match(/\d+/) || [])[0], 10);
    const key = /\b(list|item)\b/i.test(value) ? 'list' : 'actions';
    const it = Number.isFinite(n) ? m[key][n - 1] : null;
    if (!it || it.done) return;
    it.done = true; it.doneBy = seat.id; it.doneAt = Date.now();
    this.note(m, `${seat.name} closed ${key === 'list' ? 'list item' : 'action'} ${n}: “${it.text.slice(0, 120)}”.`, { event: 'done' });
  }

  async summarise(m, facil, msg, speaker, ep) {
    const r = await this.call(m, facil, buildSummaryPrompt(m, msg, speaker.name), { ep, purpose: 'summary' });
    if (r.ok) { msg.summary = parseTags(r.text).clean; this.changed(m); }
  }

  // ---- chair actions

  /** Open the room, or resume it: with every seat, or only `seatIds` (the others are muted), with or without a roll call. */
  async convene(id, { seatIds = null, rollcall = true } = {}) {
    const m = this.need(id);
    const chosen = Array.isArray(seatIds) && m.seats.some((s) => !s.removed && seatIds.includes(s.id)) ? seatIds : null;
    return this.track(m, async () => {
      m.status = 'open';
      if (!m.convenedAt) m.convenedAt = Date.now();
      if (m.settings.timeBoxMin && !m.deadline) m.deadline = Date.now() + m.settings.timeBoxMin * 60000;
      m.paused = null;
      if (chosen) {
        for (const s of m.seats) if (!s.removed) s.muted = !chosen.includes(s.id);
        const quiet = m.seats.filter((s) => !s.removed && s.muted).map((s) => s.name);
        if (quiet.length) this.note(m, `${m.chair.name} resumed with ${this.active(m).map((s) => s.name).join(', ')}. Muted for now: ${quiet.join(', ')}. Press Unmute on a seat to bring it back.`);
      }
      if (!rollcall) { this.note(m, 'Meeting resumed without a roll call. Send a message or assign work to start.'); return; }
      const seats = this.active(m); // a roll call gives seats that sat out a fresh chance
      const ep = this.ep(m);
      this.note(m, `${m.chair.name} called the meeting to order.${m.deadline ? ` Time box: ${fmtDur(m.deadline - Date.now())}.` : ''} Roll call…`);
      if (m.copyWanted) await this.useWorkCopy(m, m.copyWanted); // before the seats start, so the note comes first
      this.checkUse(m, seats);
      const line = this.line(m);
      const res = await Promise.all(seats.map((s) => line(s, () => this.turn(m, s, 'rollcall', {}, { left: 0, ep }))));
      if (ep !== this.ep(m)) return;
      const present = res.filter(Boolean).length;
      const mark = (v) => (v ? '✓' : '✗');
      const files = Object.entries(m.access || {}).filter(([id]) => seats.some((s) => s.provider === id)).map(([id, a]) => `${appName(id)} reads ${mark(a.read)}${a.write === null ? '' : ` writes ${mark(a.write)}`}`);
      this.note(m, `${present} of ${seats.length} present.${present < seats.length ? ' Press Retry on a missing seat, or carry on without it.' : ''}${files.length ? ` Project files${m.workCopy ? ', through the copy on this PC' : ', as checked at setup'}: ${files.join(' · ')}.` : ''}`);
    });
  }

  async say(id, text) {
    const m = this.need(id);
    text = String(text || '').trim();
    if (!text) return;
    return this.track(m, async () => {
      if (m.status !== 'open') { m.status = 'open'; this.note(m, 'Meeting resumed.'); }
      // the chair speaking answers whatever the room was waiting on
      const asked = m.asks.filter((a) => a.open);
      for (const a of asked) { a.open = false; a.answeredAt = Date.now(); }
      this.stayOnItem(m);
      m.paused = null;
      const said = this.post(m, { from: 'chair', text, raw: text });
      for (const a of asked) a.answerId = said.id;
      if (asked.length) addRuling(m, { text, msgId: said.id, asks: asked.map((a) => ({ from: a.from, text: a.text })) });
      this.chairMoves(m, text);
      const before = m.transcript.length;
      const budget = { left: Number(m.settings.crossCap ?? 3), ep: this.ep(m) };
      if (DELIVER_RE.test(text)) { budget.deliver = true; this.cannotWrite(m); }
      const targets = this.mentioned(m, text);
      // a question put to named seats gets their answers and stops there; a message to the room keeps the room working
      const line = this.line(m);
      if (targets.length) await Promise.all(targets.map((s) => line(s, () => this.turn(m, s, 'floor', {}, budget))));
      else await this.floor(m, budget);
      if (!targets.length || /@(all|everyone)\b/i.test(text)) {
        const said = m.transcript.slice(before).filter((x) => this.seatOf(m, x.from));
        if (budget.ep === this.ep(m) && said.length && said.every((x) => x.kind === 'pass') && !m.asks.some((a) => a.open)) this.pause(m, 'passed');
        else await this.carryOn(m, budget.ep, 1);
      }
      else if (budget.ep === this.ep(m) && m.asks.some((a) => a.open)) this.pause(m, 'ask');
    });
  }

  /** Keep going after the chair's message, round after round, until the room needs the chair. */
  async carryOn(m, ep, done = 0) {
    const of = Math.max(1, Math.min(MAX_AUTO_ROUNDS, Number(m.settings.autoRounds) || 1));
    let round = done;
    // a recognised-only floor with no facilitator has nobody to carry it on
    if (!['open', 'round'].includes(m.settings.floor) && !this.available(m).some((s) => s.facilitator)) {
      if (m.asks.some((a) => a.open)) this.pause(m, 'ask');
      return;
    }
    const why = () => {
      if (ep !== this.ep(m) || m.deleted || m.status !== 'open') return 'stopped';
      if (m.asks.some((a) => a.open)) return 'ask';
      if (!this.available(m).length) return 'nobody';
      const now = agendaNow(m);
      if (now && now.msgs >= 2 * now.limit) return 'drift';
      const fin = afterAgenda(m);
      if (fin && fin.msgs >= fin.limit) return 'finished';
      return null;
    };
    while (round < of) {
      const stop = why();
      if (stop) return this.pause(m, stop);
      const before = m.transcript.length;
      round++;
      const budget = { left: Number(m.settings.crossCap ?? 3), ep };
      await this.floor(m, budget, { reason: 'continue', round, of });
      const said = m.transcript.slice(before).filter((x) => this.seatOf(m, x.from));
      if (said.length && said.every((x) => x.kind === 'pass')) return this.pause(m, 'passed');
      if (!said.length) return this.pause(m, why() || 'quiet');
    }
    const stop = why();
    if (stop) return this.pause(m, stop);
    if (of > 1 || done === 0) this.pause(m, 'rounds', of);
  }

  seatOf(m, id) { return m.seats.find((s) => s.id === id) || null; }

  /** Say clearly that the room is waiting for the chair, and why. */
  pause(m, reason, rounds = 0) {
    if (reason === 'stopped') return;
    const ask = m.asks.filter((a) => a.open);
    const text = {
      ask: `Waiting for you. ${ask.map((a) => `${this.nameOf(m, a.from)} asks: ${a.text}`).join(' · ')}`,
      passed: 'Everyone passed: the room has nothing more without you. Give a steer, assign work, or move the agenda on.',
      rounds: `Paused after ${rounds} round${rounds === 1 ? '' : 's'} without you, as set in Settings. Read the work lines, then reply to steer or press Keep going.`,
      nobody: 'Nobody can take a turn: every seat is muted, dismissed or sitting out. Switch a seat to an app that is connected, or bring one back.',
      quiet: 'No seat could take a turn this round. Check the errors on the seats, then press Keep going.',
      finished: 'Every agenda item is done. Adjourn to write the minutes, or give the room something new.',
      drift: (() => { const now = agendaNow(m); const nx = now && m.agenda[now.n]; return now ? `Still on agenda item ${now.n}, “${now.cur.text}”, after ${now.msgs} messages, more than twice the usual ${now.limit}. ${nx ? `Move on to “${nx.text}”` : 'Close it'}, or stay on it.` : 'The room is waiting for you.'; })(),
    }[reason] || 'The room is waiting for you.';
    m.paused = { reason, text, ts: Date.now() };
    this.note(m, text, { event: 'paused' });
  }

  /** "Keep going": more rounds without a new message from the chair. */
  async keepGoing(id) {
    const m = this.need(id);
    return this.track(m, async () => {
      if (m.status !== 'open') { m.status = 'open'; this.note(m, 'Meeting resumed.'); }
      for (const a of m.asks) if (a.open) { a.open = false; a.answeredAt = Date.now(); }
      this.stayOnItem(m);
      m.paused = null;
      this.note(m, `${m.chair.name} asked the room to keep going.`);
      await this.carryOn(m, this.ep(m), 0);
    });
  }

  /** After a "still on this item" pause, the chair carrying on means: stay on it, and count afresh. */
  stayOnItem(m) {
    if (m.paused?.reason === 'finished') { m.wrapFrom = m.transcript.length; return; }
    if (m.paused?.reason !== 'drift' || !m.itemOn) return;
    m.itemOn.at = m.transcript.length; m.itemOn.ts = Date.now(); m.itemOn.warned = false;
  }

  /** The chair asked for written work. If nobody can write files, say so and what to do. */
  cannotWrite(m) {
    if (this.available(m).some((s) => s.build && canBuild(s.provider) && m.workspace)) return;
    const apps = Object.values(PROVIDERS).filter((p) => p.canBuild !== false && p.id !== 'demo').map((p) => p.app);
    const apps2 = apps.length > 1 ? `${apps.slice(0, -1).join(', ')} or ${apps.at(-1)}` : apps[0];
    this.note(m, m.workspace
      ? `Nobody in this meeting can write files right now: no seat has building turned on. Each seat will write its part in full here in the room, and Conclave Studio saves each delivery as a Markdown file in the project folder. To let a seat work on the project's own files, press “Let it build” on a seat that runs ${apps2}.`
      : `Nobody in this meeting can write files: it has no project folder. Each seat will write its part in full here in the room, and Conclave Studio saves each delivery as a Markdown file.`, { event: 'nowrite' });
  }

  async floor(m, budget, cont = null) {
    let seats = this.available(m).sort((a, b) => Number(a.facilitator) - Number(b.facilitator)); // facilitator speaks last
    let mode = m.settings.floor;
    if (!seats.length && this.active(m).length) {
      if (!cont) this.note(m, 'Every seat is sitting out after failed turns, so nobody can answer. Press Retry on an error, switch a seat to another app, or @mention a seat to try it again.');
      return;
    }
    // with a recognised-only floor, the facilitator alone keeps the room moving between the chair's messages
    if (cont && mode !== 'open' && mode !== 'round') { seats = seats.filter((s) => s.facilitator); mode = 'round'; }
    const reason = (r) => (cont ? 'continue' : r);
    const ctx = (extra = {}) => (cont ? { ...extra, round: cont.round, of: cont.of } : extra);
    this.checkUse(m, seats);
    if (mode === 'open') { const line = this.line(m); await Promise.all(seats.map((s) => line(s, () => this.turn(m, s, reason('open'), ctx(), budget)))); return; }
    if (mode === 'round') {
      const order = seats.map((s) => s.name).join(' → ');
      for (const s of seats) {
        if (budget.ep !== this.ep(m) || (cont && m.asks.some((a) => a.open))) break;
        await this.turn(m, s, reason('round'), ctx({ order }), budget);
      }
      return;
    }
    this.note(m, 'Recognized-only floor: @mention a participant, or use Give floor, to let someone speak.');
  }

  /** Give a seat the floor, or a piece of work. A busy seat starts on it when its current turn ends. */
  async giveFloor(id, seatId, extra, { build = false, minutes = 0, edit = null, chat = false, quiet = false } = {}) {
    const m = this.need(id);
    const seat = m.seats.find((s) => s.id === seatId);
    if (!seat) return;
    let ctx = {};
    if (extra) {
      edit = !chat && m.assets.some((a) => a.id === edit && !a.retired) ? edit : null;
      build = build && !chat;
      const how = { minutes: Math.max(1, Math.min(60, Number(minutes) || ASSIGN_MINUTES)), ...(build ? { build: true } : {}), ...(edit ? { edit } : {}), ...(chat ? { chat: true } : {}), ...(quiet ? { quiet: true } : {}) };
      // the whole brief is kept: it goes with the seat if its app has to change
      const task = { id: uid('w'), seatId: seat.id, text: String(extra).trim().slice(0, 20000), ts: Date.now(), status: 'open', ...how };
      m.tasks.push(task);
      ctx = { extra, task: task.id, ...how };
      this.checkUse(m, [seat]);
      if (build) this.note(m, canBuild(seat.provider) && m.workspace ? `${seat.name} may create and change files in the project folder for this piece of work.` : `${seat.name} cannot change files: ${m.workspace ? `${appName(seat.provider)} seats can only read them` : 'this meeting has no project folder'}. It will deliver the work in the room.`, { event: 'files' });
    }
    return this.track(m, () => this.turn(m, seat, extra ? 'assign' : 'floor', ctx, { left: quiet && extra ? 0 : Number(m.settings.crossCap ?? 3), ep: this.ep(m) }));
  }

  async retry(id, msgId) {
    const m = this.need(id);
    const msg = m.transcript.find((x) => x.id === msgId);
    if (!msg?.retry) return;
    const seat = m.seats.find((s) => s.id === msg.retry.seatId);
    if (!seat || seat.status === 'thinking') return;
    msg.retried = true;
    seat.fails = 0;
    const ctx = msg.retry.timedOut ? { ...msg.retry.ctx, slow: Math.min(3, (msg.retry.ctx?.slow || 0) + 1) } : msg.retry.ctx;
    const task = m.tasks.find((t) => t.id === ctx?.task);
    if (task) Object.assign(task, { status: 'open', why: null });
    this.changed(m);
    return this.track(m, () => this.turn(m, seat, msg.retry.reason, ctx, { left: ctx?.quiet ? 0 : Number(m.settings.crossCap ?? 3), ep: this.ep(m) }));
  }

  patchMeeting(id, patch) {
    const m = this.need(id);
    if (typeof patch.board === 'string') this.writeBoard(m, patch.board, 'chair');
    // flipchart pages: edit one, add one, put one on top, tear one off
    if (patch.page?.id) {
      const p = m.pages.find((x) => x.id === patch.page.id);
      if (p) {
        if (typeof patch.page.text === 'string') { p.text = patch.page.text; p.ts = Date.now(); p.by = 'chair'; }
        if (typeof patch.page.title === 'string' && patch.page.title.trim()) p.title = patch.page.title.trim().slice(0, 120);
        if (p.id === m.page) m.board = p.text;
      }
    }
    if (typeof patch.newPage === 'string' && patch.newPage.trim()) { const p = this.flip(m, patch.newPage, 'chair'); this.note(m, `${m.chair.name} turned the flipchart to “${p.title}”.`); }
    if (patch.topPage) { const p = m.pages.find((x) => x.id === patch.topPage); if (p && p.id !== m.page) { m.page = p.id; m.board = p.text; this.note(m, `${m.chair.name} turned the flipchart to “${p.title}”.`); } }
    if (patch.deletePage) {
      const i = m.pages.findIndex((x) => x.id === patch.deletePage);
      if (i >= 0) { const [gone] = m.pages.splice(i, 1); if (m.page === gone.id) { const top = m.pages[Math.min(i, m.pages.length - 1)] || null; m.page = top?.id || null; m.board = top?.text || ''; } }
    }
    if (patch.ask?.id) { const a = m.asks.find((x) => x.id === patch.ask.id); if (a && patch.ask.open === false) { a.open = false; a.answeredAt = Date.now(); if (!m.asks.some((x) => x.open) && m.paused?.reason === 'ask') m.paused = null; } }
    if (patch.paused === null) m.paused = null;
    if (patch.ruling) this.patchRuling(m, patch.ruling);
    if (patch.dropTask) { const t = m.tasks.find((x) => x.id === patch.dropTask); if (t && t.status !== 'delivered') { t.status = 'dropped'; this.note(m, `${m.chair.name} dropped the work assigned to ${this.nameOf(m, t.seatId)}: “${short(t.text, 160)}”.`, { event: 'dropped' }); } }
    if (patch.nextItem) { this.advance(m, 'chair'); if (m.paused?.reason === 'drift') m.paused = null; }
    if (patch.stayItem && m.moveAsk) { m.moveAsk = null; if (m.moved) m.moved.ts = 0; this.note(m, `${m.chair.name} chose to stay on this agenda item.`); }
    else if (patch.stayItem && agendaNow(m)) {
      Object.assign(m.itemOn, { at: m.transcript.length, ts: Date.now(), warned: false });
      if (m.paused?.reason === 'drift') m.paused = null;
      this.note(m, `${m.chair.name} chose to stay on this agenda item.`);
    }
    if (typeof patch.title === 'string' && patch.title.trim()) m.title = patch.title.trim();
    if (typeof patch.objective === 'string') m.objective = patch.objective;
    if (patch.settings) {
      const s = patch.settings;
      for (const k of ['floor', 'crossCap', 'maxWords', 'extraRules', 'voteThreshold']) if (k in s) m.settings[k] = s[k];
      if ('listCap' in s) m.settings.listCap = Math.max(0, Math.min(200, Math.round(Number(s.listCap) || 0)));
      if ('testRun' in s && !!s.testRun !== !!m.settings.testRun) {
        m.settings.testRun = !!s.testRun;
        this.note(m, m.settings.testRun ? 'This meeting is now marked as a test run: its decisions and approvals are hypothetical.' : 'This meeting is no longer marked as a test run.', { event: 'testrun' });
      }
      if ('geminiTrust' in s) m.settings.geminiTrust = !!s.geminiTrust;
      if ('autoRounds' in s) m.settings.autoRounds = Math.max(1, Math.min(MAX_AUTO_ROUNDS, Number(s.autoRounds) || 1));
      if ('timeBoxMin' in s) {
        m.settings.timeBoxMin = Math.max(0, Number(s.timeBoxMin) || 0);
        m.deadline = m.settings.timeBoxMin && m.convenedAt ? m.convenedAt + m.settings.timeBoxMin * 60000 : null;
        m.timeNotes = {};
      }
    }
    for (const key of ['list', 'actions', 'motions', 'agenda']) {
      if (patch[key]?.id) { const it = m[key].find((x) => x.id === patch[key].id); if (it) Object.assign(it, patch[key]); }
    }
    if (patch.archive) this.archive(m, patch.archive);
    if (patch.addAgenda) m.agenda.push({ id: uid('a'), text: String(patch.addAgenda), done: false });
    if (patch.addDoc) { const d = this.material(m, patch.addDoc); if (d) { m.docs.push(d); this.note(m, `New material shared: ${d.name}.`); } }
    if (typeof patch.statusLine === 'string') m.statusLine = patch.statusLine;
    this.changed(m);
    return m;
  }

  /** The Rulings tab: record one, replace one (the old one stays in the record), or remove one that was not a ruling. */
  patchRuling(m, { id, text, remove }) {
    const old = id && m.rulings.find((r) => r.id === id);
    if (remove) { if (old) { m.rulings = m.rulings.filter((r) => r !== old); this.note(m, `${m.chair.name} removed ruling ${old.n}: it no longer applies.`, { event: 'ruling' }); } return; }
    if (!String(text || '').trim() || (id && !old)) return;
    const r = addRuling(m, { text, ...(old ? { replaces: old.id, asks: old.asks } : {}) });
    this.note(m, `Ruling ${r.n} from ${m.chair.name}${old ? `, replacing ruling ${old.n}` : ''}: ${r.text}`, { event: 'ruling' });
  }

  /**
   * Take items off the working list (or the actions) without losing them: the closed ones, every open one,
   * or the ones named. They keep their numbers, and an open item set aside comes back as it was.
   */
  archive(m, { key = 'list', which = '', ids = [], restore = false } = {}) {
    if (!['list', 'actions'].includes(key)) return;
    const pick = m[key].filter((it) => (ids.length ? ids.includes(it.id) : which === 'closed' ? it.done && !it.archived : which === 'open' ? !it.done : restore && it.archived));
    let open = 0;
    for (const it of pick) {
      if (restore) { if (!it.archived) continue; it.archived = null; if (it.archivedOpen) { it.archivedOpen = false; it.done = false; open++; } continue; }
      if (it.archived) continue;
      it.archived = Date.now();
      if (!it.done) { it.done = true; it.archivedOpen = true; it.doneBy = 'chair'; open++; }
    }
    // the room only needs telling when open items come or go
    if (open) this.note(m, `${m.chair.name} ${restore ? 'brought back' : 'set aside'} ${open} open ${key === 'list' ? 'working-list item' : 'action'}${open === 1 ? '' : 's'}${restore ? '' : `. Don't raise ${open === 1 ? 'it' : 'them'} again unless the chair asks`}.`, { event: 'archived' });
  }

  patchSeat(id, seatId, patch) {
    const m = this.need(id);
    const seat = m.seats.find((s) => s.id === seatId);
    if (!seat) return m;
    const built = !!seat.build;
    for (const k of ['muted', 'model', 'provider', 'instructions', 'voice', 'build', 'role', 'specialization']) if (k in patch) seat[k] = patch[k];
    if ('provider' in patch || patch.benched === false) {
      // a new app, or the chair bringing it back: a fresh start
      if (seat.status === 'error') seat.status = 'idle';
      seat.fails = 0; seat.lastError = null; seat.outOf = null;
      if (seat.benched) { seat.benched = null; this.note(m, `${seat.name} is back in the rotation${'provider' in patch ? ` on ${PROVIDERS[seat.provider]?.app || seat.provider}` : ''}.`); }
    }
    // said in the room, so a press that did not do what the chair meant is easy to see
    if ('build' in patch && !!seat.build !== built) this.note(m, !seat.build ? `${seat.name} can no longer change project files. It can still read them.` : canBuild(seat.provider) && m.workspace ? `${seat.name} can now create and change files in the project folder.` : `${seat.name} still cannot change files: ${m.workspace ? `${appName(seat.provider)} seats can only read them` : 'this meeting has no project folder'}.`, { event: 'files' });
    this.changed(m);
    return m;
  }

  addSeat(id, spec) {
    const m = this.need(id);
    if (!PROVIDERS[spec.provider]) throw Object.assign(new Error('Unknown app for the new seat'), { status: 400 });
    const seat = this.newSeat(getStyle(m.styleId), spec, m.seats.length);
    if (m.seats.some((s) => s.name.toLowerCase() === seat.name.toLowerCase())) seat.name += ` ${m.seats.length + 1}`;
    m.seats.push(seat);
    this.note(m, `${seat.name} (${seat.role}) joined the meeting.`);
    return seat;
  }

  seatOrThrow(m, seatId) {
    const seat = m.seats.find((s) => s.id === seatId);
    if (!seat) throw Object.assign(new Error('That seat is not in this meeting'), { status: 404 });
    return seat;
  }

  /**
   * Move a seat to another AI app at any time. Same seat, name, role and lists; the new app gets a
   * handoff note: written by the old app when it can still answer, otherwise built from the record.
   * Checks run before anything starts, so a refusal comes back to the chair at once.
   */
  switchApp(id, seatId, provider, model, { record = false } = {}) {
    const m = this.need(id);
    const seat = this.seatOrThrow(m, seatId);
    if (!PROVIDERS[provider]) throw Object.assign(new Error('Unknown app'), { status: 400 });
    if (seat.removed) throw Object.assign(new Error(`${seat.name} has been dismissed. Readmit them first.`), { status: 409 });
    if (seat.status === 'thinking') throw Object.assign(new Error(`${seat.name} is in the middle of a turn. Cancel it or wait, then switch.`), { status: 409 });
    if (provider === seat.provider && (model === undefined || model === seat.model)) return Promise.resolve(false);
    const from = seat.provider;
    return this.track(m, async () => {
      let text = null, source = 'record';
      // ask the old app for its own note only if it has been answering; a failing app would just waste time
      if (provider !== from && (seat.turns || 0) > 0 && !record && !seat.benched && !seat.outOf && seat.status !== 'error') {
        const r = await this.call(m, seat, `${context(m, seat)}\n\n${buildHandoffPrompt(m, seat, appName(provider))}`, { purpose: 'handoff' });
        if (r.ok) { text = parseTags(r.text).clean.slice(0, 4000); source = from; }
      }
      if (!text) text = this.recordHandoff(m, seat);
      seat.provider = provider;
      seat.model = model === undefined || provider !== from ? (model || '') : model;
      seat.handoff = { from, to: provider, text, source, ts: Date.now() };
      seat.fails = 0; seat.lastError = null; seat.lastNorm = ''; seat.benched = null; seat.outOf = null;
      const there = m.seats.find((s) => s !== seat && !s.removed && s.provider === provider && s.outOf);
      if (there) seat.outOf = there.outOf;
      if (seat.status === 'error') seat.status = 'idle';
      this.note(m, provider === from
        ? `${seat.name} now uses ${appName(provider)} with ${seat.model ? `the model ${seat.model}` : 'its default model'}.`
        : `${seat.name} moved from ${appName(from)} to ${appName(provider)}: same seat, same role. ${source === 'record' ? 'Its handoff note was built from the meeting record.' : `${appName(from)} wrote the handoff note it carries over.`}`, { event: 'switch' });
      return true;
    });
  }

  /** Move every seat on one app to another, for an app that has run out. Their notes come from the record: the app cannot write them. */
  moveSeats(id, from, to) {
    const m = this.need(id);
    if (!PROVIDERS[to] || !PROVIDERS[from] || from === to) throw Object.assign(new Error('Choose another app to move the seats to'), { status: 400 });
    const seats = m.seats.filter((s) => !s.removed && s.provider === from);
    const busy = seats.filter((s) => s.status === 'thinking'), free = seats.filter((s) => s.status !== 'thinking');
    if (!free.length) throw Object.assign(new Error(busy.length ? `Every ${appName(from)} seat is in the middle of a turn. Wait or cancel them, then move them.` : `No seat is on ${appName(from)}`), { status: 409 });
    return this.track(m, async () => {
      for (const s of free) await this.switchApp(id, s.id, to, undefined, { record: true });
      const owed = undelivered(m).filter((t) => free.some((s) => s.id === t.seatId)).length;
      const lost = !canBuild(to) ? free.filter((s) => s.build).map((s) => s.name) : [];
      this.note(m, `Moved ${free.length} seat${free.length === 1 ? '' : 's'} from ${appName(from)} to ${appName(to)}.${busy.length ? ` Still in the middle of a turn, so not moved: ${busy.map((s) => s.name).join(', ')}.` : ''}${lost.length ? ` ${appName(to)} cannot change files, so ${lost.join(', ')} can now only read them.` : ''}${owed ? ` ${owed} unfinished assignment${owed === 1 ? '' : 's'} moved with ${free.length === 1 ? 'it' : 'them'}, with the full brief.` : ''} Press Retry on a turn that failed to run it on the new app.`, { event: 'switch' });
      return free.length;
    });
  }

  /** A handoff note made from what the meeting record shows about a seat. */
  recordHandoff(m, seat) {
    const L = [`You are ${seat.name}, ${seat.role}.`];
    if (seat.work?.did || seat.work?.doing || seat.work?.next) L.push(`Work line: just did: ${seat.work.did || '-'}; doing: ${seat.work.doing || '-'}; next: ${seat.work.next || '-'}.`);
    const mine = m.actions.map((a, i) => ({ a, n: i + 1 })).filter(({ a }) => !a.done && (a.owner === seat.id || a.by === seat.id));
    for (const t of undelivered(m).filter((x) => x.seatId === seat.id)) L.push(`Work the chair assigned you that has not arrived yet, in full:\n${t.text}`);
    if (mine.length) L.push(`Open actions you own or raised: ${mine.map(({ a, n }) => `action ${n}: ${a.text}`).join('; ')}.`);
    const files = [...new Set(m.transcript.filter((x) => x.from === seat.id && x.changed?.length && !x.reverted).flatMap((x) => x.changed.map((f) => f.path)))];
    if (files.length) L.push(`Files you changed: ${files.slice(0, 20).join(', ')}.`);
    const said = m.transcript.filter((x) => x.from === seat.id && x.kind === 'msg').slice(-3);
    if (said.length) L.push('Your last words in the meeting:', ...said.map((x) => `- ${String(x.text).replace(/\s+/g, ' ').slice(0, 400)}`));
    if (seat.pickup) L.push(`Your pickup note from the last session: ${seat.pickup.slice(0, 800)}`);
    if (L.length === 1) L.push('You have not spoken yet in this meeting.');
    return L.join('\n');
  }

  /** Dismiss a seat: it leaves the meeting with an official notice. Muting, by contrast, keeps it in the room. */
  dismiss(id, seatId) {
    const m = this.need(id);
    const seat = this.seatOrThrow(m, seatId);
    if (seat.removed) return m;
    this.live.get(this.key(m, seat))?.abort();
    seat.removed = { at: Date.now(), by: 'chair' };
    m.hands = m.hands.filter((h) => h !== seat.id);
    const wasFacil = seat.facilitator;
    seat.facilitator = false;
    // its open actions go back to the room, for the facilitator to place
    const handed = m.actions.filter((a) => !a.done && a.owner === seat.id);
    for (const a of handed) { a.owner = null; a.from = seat.id; }
    const pick = wasFacil ? m.seats.filter((s) => !cannotWork(m, s)).find((s) => FACIL_ROLE.test(s.role)) : null;
    this.note(m, `📜 Notice: ${m.chair.name} has dismissed ${seat.name} (${seat.role}) from the meeting. ${seat.name} takes no further part.${handed.length ? ` ${handed.length === 1 ? 'The open action they owned has' : `The ${handed.length} open actions they owned have`} no owner now${wasFacil ? '' : ': the facilitator will place them'}.` : ''}${wasFacil ? ` The room has no facilitator until the chair names one${pick ? `: ${pick.name} could take it (Role… on their seat)` : ''}.` : ''}`, { event: 'dismissed', seatId: seat.id });
    return m;
  }

  readmit(id, seatId) {
    const m = this.need(id);
    const seat = this.seatOrThrow(m, seatId);
    if (!seat.removed) return m;
    seat.removed = null; seat.fails = 0; seat.benched = null; seat.lastError = null;
    if (seat.status === 'error') seat.status = 'idle';
    this.note(m, `📜 Notice: ${m.chair.name} has readmitted ${seat.name} (${seat.role}) to the meeting.`, { event: 'readmitted', seatId: seat.id });
    return m;
  }

  /**
   * Change a seat's part in the room without rebriefing: the same app and memory, a new role, stance
   * or the facilitator's chair. Or swap roles with another seat, to try the other side of an argument.
   */
  changeRole(id, seatId, { role, stance, facilitator, swapWith, restore } = {}) {
    const m = this.need(id);
    const seat = this.seatOrThrow(m, seatId);
    if (seat.removed) throw Object.assign(new Error(`${seat.name} has been dismissed. Readmit them first.`), { status: 409 });
    const keep = (s) => { if (!s.usualRole) s.usualRole = s.role; };
    const settle = (s) => { if (s.usualRole === s.role) s.usualRole = null; };
    if (swapWith) {
      const other = this.seatOrThrow(m, swapWith);
      if (other.id === seat.id || other.removed) throw Object.assign(new Error('Choose another seat in the room to swap with'), { status: 400 });
      keep(seat); keep(other);
      for (const k of ['role', 'stance', 'facilitator']) [seat[k], other[k]] = [other[k], seat[k]];
      settle(seat); settle(other);
      this.note(m, `📜 Notice: ${seat.name} and ${other.name} swap roles. ${seat.name} is now ${seat.role}${seat.facilitator ? ' and facilitator' : ''}${seat.stance ? ` (stance: ${seat.stance})` : ''}; ${other.name} is now ${other.role}${other.facilitator ? ' and facilitator' : ''}${other.stance ? ` (stance: ${other.stance})` : ''}.`, { event: 'role' });
      return m;
    }
    const before = { role: seat.role, stance: seat.stance || '', facilitator: !!seat.facilitator };
    if (restore && seat.usualRole) { role = seat.usualRole; stance = ''; }
    if (typeof role === 'string' && role.trim() && role.trim() !== seat.role) { keep(seat); seat.role = role.trim().slice(0, 80); }
    if (typeof stance === 'string') seat.stance = stance.trim().slice(0, 200) || null;
    const bits = [];
    if (facilitator === true && !seat.facilitator) {
      const prev = m.seats.find((s) => s.facilitator && s.id !== seat.id);
      for (const s of m.seats) s.facilitator = false;
      seat.facilitator = true;
      bits.push(`${seat.name} steps in as facilitator${prev ? `, taking over from ${prev.name}` : ''}`);
    } else if (facilitator === false && seat.facilitator) { seat.facilitator = false; bits.push(`${seat.name} steps out of the facilitator's role`); }
    settle(seat);
    if (seat.role !== before.role) bits.push(`${seat.name} changes role from ${before.role} to ${seat.role}`);
    if ((seat.stance || '') !== before.stance) bits.push(seat.stance ? `${seat.name} takes the stance: ${seat.stance}` : `${seat.name} drops the stance “${before.stance}”`);
    if (bits.length) this.note(m, `📜 Notice: ${bits.join('. ')}. Same seat, same memory.`, { event: 'role' });
    this.changed(m);
    return m;
  }

  async vote(id, spec) {
    const m = this.need(id);
    const options = (spec.options || []).map((o) => String(o).trim()).filter(Boolean);
    if (!String(spec.question || '').trim() || options.length < 2) throw Object.assign(new Error('A vote needs a question and at least two options'), { status: 400 });
    // the room offers "two-thirds" as 0.667; exactly two-thirds of the ballots must carry it
    const raw = Number(spec.threshold ?? m.settings.voteThreshold ?? 0) || 0;
    const threshold = raw > 0.6 && raw < 0.7 ? 2 / 3 : raw;
    const vote = { id: uid('v'), question: String(spec.question).trim(), options, method: spec.method || 'single', visibility: spec.visibility || 'open', threshold, round: m.votes.filter((v) => v.question === String(spec.question).trim()).length + 1, ballots: [], status: 'open', ts: Date.now(),
      covers: m.assets.filter((a) => !a.retired).map((a) => ({ assetId: a.id, title: a.title, version: a.versions?.length || 1 })), // what was on the table when the vote opened
      roll: this.available(m).map((s) => ({ seatId: s.id, state: 'waiting' })) }; // where each seat's ballot stands, while the vote is open
    if (spec.motionId) { const mo = m.motions.find((x) => x.id === spec.motionId); if (mo) mo.status = 'put'; vote.motionId = spec.motionId; }
    m.votes.push(vote);
    this.checkUse(m, this.available(m));
    return this.track(m, async () => {
      const ep = this.ep(m);
      this.note(m, `🗳 Ballot opened (${vote.visibility}, ${vote.method}): ${vote.question} — ${options.map((o, i) => `${i + 1}. ${o}`).join('  ')}`);
      const ctl = { m, vote, closed: false, live: new Map() };
      ctl.over = new Promise((res) => { ctl.end = res; });
      this.ballots.set(vote.id, ctl);
      try { await this.collect(ctl, ep); } finally {
        for (const ac of ctl.live.values()) ac.abort();
        this.ballots.delete(vote.id);
        delete vote.roll;
        ctl.end();
      }
      if (ep !== this.ep(m)) {
        vote.status = 'cancelled';
        if (vote.motionId) { const mo = m.motions.find((x) => x.id === vote.motionId); if (mo) mo.status = 'tabled'; }
        this.note(m, `Ballot on “${vote.question}” cancelled.`);
        return;
      }
      if (vote.visibility === 'open') {
        for (const b of vote.ballots) if (!b.absent) this.post(m, { from: b.seatId, kind: 'ballot', text: `${b.reason}\n\n**Votes:** ${b.choice ? b.choice.map((i) => options[i]).join(' > ') : b.abstained ? 'abstained' : 'spoiled (no choice could be read)'}` });
      }
      vote.result = tally(vote);
      vote.status = 'closed';
      const r = vote.result;
      vote.carried = r.leaders.length === 1 && r.cast > 0 && (!threshold || (vote.method === 'ranked' ? true : r.scores[r.leaders[0]] / r.cast >= threshold - 1e-9));
      vote.winner = vote.carried ? options[r.leaders[0]] : null;
      vote.absent = vote.ballots.filter((b) => b.absent).map((b) => b.seatId); // who took part is no secret, even when the votes are
      if (vote.visibility === 'secret') vote.ballots = vote.ballots.map((b) => ({ choice: b.choice ? [] : null, ...(b.absent ? { absent: true } : {}), ...(b.abstained ? { abstained: true } : {}) }));
      if (vote.motionId) { const mo = m.motions.find((x) => x.id === vote.motionId); if (mo) mo.status = vote.carried && r.leaders[0] === 0 ? 'carried' : 'defeated'; }
      let text = resultText(vote);
      if (threshold) {
        const need = threshold > 0.6 ? 'two-thirds' : 'a majority';
        text = vote.carried ? `${text.replace(/ (Carried|Tie)[^]*$/, '')} Carried with ${need}: "${vote.winner}".` : `${text.replace(/ (Carried|Tie)[^]*$/, '')} No option reached ${need}: no decision.`;
      }
      if (m.styleId === 'papal-conclave') text += vote.carried ? ' ⚪ White smoke. Habemus papam.' : ' ⚫ Black smoke.';
      vote.text = text;
      m.lastDecision = { text, carried: vote.carried, ts: Date.now() };
      this.post(m, { from: 'system', kind: 'system', vote: vote.id, text });
    });
  }

  /** The votes being taken in a meeting right now. */
  votesIn(m) { return [...this.ballots.values()].filter((c) => c.m === m); }

  /**
   * Collect the ballots of one vote: one seat at a time for a roll call, a few together otherwise. A seat in the
   * middle of other work never holds the others up: it votes when it is free, and if it is still busy long
   * after everyone else has voted it is recorded as absent. The chair can put a seat off, or close the vote.
   */
  async collect(ctl, ep) {
    const { m, vote } = ctl;
    const row = new Map(vote.roll.map((r) => [r.seatId, r]));
    const most = vote.visibility === 'roll' ? 1 : AT_ONCE;
    const patience = (this.config.get().timeoutSec || 240) * 1000;
    const absent = (seat, reason) => { row.get(seat.id).state = 'absent'; vote.ballots.push({ seatId: seat.id, choice: null, absent: true, reason }); this.changed(m); };
    ctl.absent = absent;
    const ask = async (seat) => {
      const r = Object.assign(row.get(seat.id), { state: 'asking', since: Date.now() });
      this.changed(m);
      const res = await this.call(m, seat, () => ballotPrompt(m, seat, vote), { ep, purpose: 'ballot', gate: () => !ctl.closed && r.state === 'asking', onStart: (ac) => ctl.live.set(seat.id, ac) });
      ctl.live.delete(seat.id);
      if (ctl.closed || res.stopped || r.state !== 'asking') return; // closed, stopped, or put off by the chair
      if (!res.ok) return absent(seat, res.kind === 'cancelled' ? 'its ballot was cancelled by the chair' : res.error);
      const { tags, clean } = parseTags(res.text);
      const v = tags.find((t) => t.type === 'VOTE');
      const b = { seatId: seat.id, choice: v ? parseBallot(v.value, vote) : null, reason: clean };
      if (!b.choice && /\babstain|\bin reserve\b|\bwithhold/i.test(`${v?.value || ''} ${clean}`)) b.abstained = true;
      vote.ballots.push(b);
      Object.assign(r, { state: 'in', ms: Date.now() - r.since });
      if (vote.visibility === 'roll') this.post(m, { from: seat.id, kind: 'ballot', text: `${clean}\n\n**Votes:** ${b.choice ? b.choice.map((i) => vote.options[i]).join(' > ') : b.abstained ? 'abstained' : 'spoiled (no choice could be read)'}` });
      else this.changed(m);
    };
    const running = new Set();
    let stuckSince = null;
    while (!ctl.closed && ep === this.ep(m) && !m.deleted) {
      const open = [];
      let moved = false;
      for (const [id, r] of row) {
        if (!['waiting', 'busy', 'later'].includes(r.state)) continue;
        const seat = this.seatOf(m, id);
        if (!seat || seat.removed || seat.muted) { absent(seat || { id }, 'it left the vote'); continue; }
        const state = r.state === 'later' ? 'later' : seat.status === 'thinking' ? 'busy' : 'waiting';
        if (state !== r.state) { r.state = state; moved = true; }
        open.push(seat);
      }
      if (!open.length && !running.size) break;
      if (moved) this.changed(m);
      const free = open.filter((s) => s.status !== 'thinking');
      const now = free.filter((s) => row.get(s.id).state !== 'later');
      // seats the chair put off come last, but not behind one that is in the middle of a long piece of work
      const next = now.length ? now : running.size ? [] : free;
      for (const seat of next.slice(0, Math.max(0, most - running.size))) {
        const p = ask(seat).finally(() => running.delete(p));
        running.add(p);
      }
      if (running.size) stuckSince = null;
      else {
        stuckSince ??= Date.now();
        if (Date.now() - stuckSince > patience) { for (const s of open) absent(s, 'it was still busy with other work when the vote closed'); break; }
      }
      await Promise.race([...running, sleep(150)]);
    }
    if (ctl.closed) for (const [id, r] of row) if (r.state !== 'in' && r.state !== 'absent') absent({ id }, 'it had not voted when the chair closed the vote');
  }

  /** The chair's controls while a vote is open: 'skip' a seat (it votes last; twice leaves it out), 'now', or 'close'. */
  voteControl(id, { voteId, op, seatId } = {}) {
    const m = this.need(id);
    const ctl = this.ballots.get(voteId) || (!voteId && this.votesIn(m)[0]);
    if (!ctl || ctl.m !== m) throw Object.assign(new Error('That vote is already over'), { status: 409 });
    if (op === 'close') {
      ctl.closed = true;
      for (const ac of ctl.live.values()) ac.abort();
      return m;
    }
    const seat = this.seatOrThrow(m, seatId);
    const r = ctl.vote.roll?.find((x) => x.seatId === seat.id);
    if (!r || r.state === 'in' || r.state === 'absent') throw Object.assign(new Error(`${seat.name}'s ballot is already settled`), { status: 409 });
    if (op === 'skip') {
      r.puts = (r.puts || 0) + 1;
      r.state = 'later';
      if (r.puts > 1) ctl.absent(seat, 'the chair left it out of this vote');
      ctl.live.get(seat.id)?.abort();
    } else if (op === 'now') {
      // stop what the seat is doing, so its ballot can be taken
      if (!ctl.live.has(seat.id)) {
        r.state = 'waiting';
        if (seat.status === 'thinking') this.live.get(this.key(m, seat))?.abort();
      }
    } else throw Object.assign(new Error('Unknown vote action'), { status: 400 });
    this.changed(m);
    return m;
  }

  /**
   * End the meeting. Queued turns and further rounds stand down at once, and an open vote is cancelled. A turn
   * that is already running may finish: its reply is kept and labelled. After that, seats only write pickup notes.
   */
  async adjourn(id) {
    const m = this.need(id);
    if (m.adjourning) return;
    const missing = undelivered(m).filter((t) => t.status === 'missing');
    m.adjourning = Date.now();
    return this.track(m, async () => {
      this.epochs.set(m.id, this.ep(m) + 1);
      const ep = this.ep(m);
      for (const c of this.votesIn(m)) for (const ac of c.live.values()) ac.abort();
      const mid = [...this.turning].filter((t) => t.m === m && t.seat.status === 'thinking');
      m.paused = null;
      this.note(m, `${m.chair.name} is adjourning the meeting. Collecting pickup notes…${mid.length ? ` ${mid.map((t) => t.seat.name).join(', ')} ${mid.length === 1 ? 'is' : 'are'} in the middle of a turn: what ${mid.length === 1 ? 'it says' : 'they say'} is kept and marked as finished after adjourning. Press Cancel on a seat to skip that.` : ''}`, { event: 'adjourning' });
      try {
        const seats = this.available(m);
        let got = 0;
        const line = this.line(m);
        await Promise.all(seats.map(async (s) => {
          await Promise.allSettled([...this.turning].filter((t) => t.m === m && t.seat === s).map((t) => t.done));
          const r = await line(s, () => this.call(m, s, () => `${context(m, s)}\n\n${buildPickupPrompt(m, s)}`, { ep, purpose: 'pickup' }));
          if (r.ok) for (const t of parseTags(r.text).tags) if (t.type === 'DONE' && !/\b(list|item)\b/i.test(t.value) && m.actions[parseInt((t.value.match(/\d+/) || [])[0], 10) - 1]?.owner === s.id) this.closeItem(m, s, t.value);
          if (r.ok) { s.pickup = parseTags(r.text).clean; s.handoff = null; got++; }
        }));
        await Promise.allSettled([...this.turning].filter((t) => t.m === m).map((t) => t.done));
        await this.sync(m);
        m.status = 'adjourned';
        m.adjournedAt = Date.now();
        let where, files = '';
        try { where = `Minutes written to ${this.store.writeMinutes(m, minutesMarkdown(m))}.`; } catch (e) { where = `The minutes could not be written (${e.message}). Use Minutes → Save to try again.`; }
        try { const x = this.filesDir(m) && await this.exportFiles(id); if (x) files = ` The full record (minutes, decisions, actions, pickup notes${x.deliveries ? ` and ${x.deliveries} deliver${x.deliveries === 1 ? 'y' : 'ies'}` : ''}) is in ${x.dir}.`; } catch (e) { files = ` The full record could not be saved: ${e.message}. Use Export files to try again.`; }
        if (missing.length) this.note(m, `Adjourned with assigned work that never arrived: ${missing.map((t) => `${this.nameOf(m, t.seatId)}, “${short(t.text, 100)}” (${t.why || 'not delivered'})`).join('; ')}. It is listed in manifest.md.`, { event: 'missing' });
        this.note(m, `Meeting adjourned${m.settings.testRun ? ' (a test run: its decisions are hypothetical)' : ''}. Pickup notes saved for ${got} of ${seats.length}. ${where}${files}`);
      } finally { m.adjourning = null; }
    });
  }

  saveMinutes(id) {
    const m = this.need(id);
    return this.store.writeMinutes(m, minutesMarkdown(m));
  }

  /** Time-box reminders: called every half minute by the server. */
  tick(now = Date.now()) {
    for (const m of this.meetings.values()) {
      if (!m.deadline || m.status !== 'open' || m.deleted) continue;
      const left = m.deadline - now, total = (m.settings.timeBoxMin || 0) * 60000;
      m.timeNotes = m.timeNotes || {};
      const say = (key, text) => { if (!m.timeNotes[key]) { m.timeNotes[key] = true; this.note(m, text, { event: 'timebox' }); } };
      if (left <= 0) say('up', '⏱ Time is up. Seats are now told to wrap up and ship what works.');
      else if (left <= 10 * 60000 && total >= 30 * 60000) say('10', '⏱ Ten minutes left in the time box.');
      else if (left <= 60 * 60000 && total >= 3 * 60 * 60000) say('60', '⏱ One hour left in the time box.');
    }
  }

  remove(id) {
    const m = this.get(id);
    if (m) {
      m.deleted = true;
      this.epochs.set(id, this.ep(m) + 1);
      for (const [k, ac] of this.live) if (k.startsWith(`${id}:`)) ac.abort();
      // the working copy goes too, once anything not yet copied back has been; files it replaced are kept
      if (m.workCopy) {
        const { base, dir } = this.copyPlace(m);
        this.sync(m).then((r) => { if (r && !r.errors.length) for (const p of [dir, path.join(base, 'sync.json')]) fs.rm(p, { recursive: true, force: true }, () => {}); });
      }
    }
    this.meetings.delete(id);
    this.store.remove(id);
  }

  /** Cancel every running turn in every meeting (used when the bridge shuts down). */
  abortAll() {
    for (const ac of this.live.values()) ac.abort();
  }
}
