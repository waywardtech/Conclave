// The meeting engine. Runs in the bridge (Node), so there are no browser tabs to throttle and no
// pages to scrape: every turn is one call to an AI app's command-line program that carries the
// briefing, the meeting so far and what is asked now, and returns one answer or one clear error.
import path from 'node:path';
import fs from 'node:fs';
import { buildBriefing, formatDigestLines, LEADS, wordBudget, countWords, parseTags, parseBallot, tally, resultText, buildSummaryPrompt, buildPickupPrompt, buildHandoffPrompt, SUMMARY_THRESHOLD, cannotWork, LIST_CAP } from '../lib/protocol.js';
import { getStyle, STYLES } from '../lib/styles.js';
import { getPersona } from '../lib/personas.js';
import { ask, canBuild, PROVIDERS } from './providers.mjs';
import { resolveBin, runCli } from './spawn.mjs';
import { minutesMarkdown } from './minutes.mjs';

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
const SKIP_DIRS = /^(\.git|node_modules|\.venv|venv|__pycache__|\.next|dist|build|\.cache)$/i;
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

/** Fill in fields added after a meeting was saved, so older meetings open with every feature. */
export function ensureMeeting(m) {
  if (!Array.isArray(m.pages)) {
    m.pages = m.board ? [{ id: uid('p'), title: m.agenda?.find((a) => !a.done)?.text || 'Whiteboard', text: String(m.board), ts: m.updatedAt || Date.now(), by: null }] : [];
    m.page = m.pages[0]?.id || null;
  }
  if (!Array.isArray(m.asks)) m.asks = [];
  if (!m.fileNotes || typeof m.fileNotes !== 'object') m.fileNotes = {};
  if (m.settings && m.settings.autoRounds === undefined) m.settings.autoRounds = 1;
  agendaNow(m);
  return m;
}

/** Seat messages that count towards time spent on one agenda item before the room is asked to move on. */
export const driftLimit = (m) => Math.max(12, 4 * (m.seats || []).filter((s) => !cannotWork(m, s)).length);

/** The agenda item the room is on, and how long it has been on it (seat messages and minutes). */
/** Seat messages since the agenda was finished (and since the chair last spoke), or null while items remain. */
export function afterAgenda(m) {
  if (!m.agenda?.length || m.agenda.some((a) => !a.done)) return null;
  let i = m.transcript.length - 1;
  while (i >= 0 && m.transcript[i].event !== 'agenda-done' && m.transcript[i].from !== 'chair') i--;
  if (i < 0) return null;
  i = Math.max(i, (m.wrapFrom || 0) - 1); // Keep going after the room wound down gives it a fresh allowance
  return { msgs: m.transcript.slice(i + 1).filter((x) => x.kind === 'msg' && x.from !== 'system' && x.from !== 'chair').length, limit: Math.max(6, Math.round(driftLimit(m) / 2)) };
}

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
  if (list.length) { L.push(`Working list (${list.length} open):`); for (const { it, n } of list.slice(0, 40)) L.push(`  list ${n}. ${it.text}`); }
  if (list.length >= LIST_CAP * 0.6) L.push(`The working list is ${list.length >= LIST_CAP ? `full (${list.length} open); other seats cannot add to it until you make room` : `getting long (${list.length} open)`}. Merge items that say the same thing with [[MERGE: list 4, 9, 12]] (kept as the first), close settled ones with [[DONE: list n]], and turn real work into actions.`);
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

function context(m, seat) {
  // a seat on an app that cannot build is briefed as read-only, whatever its Can build setting
  const L = [buildBriefing(m, canBuild(seat.provider) ? seat : { ...seat, build: false }, { stateless: true, workspace: m.workspace || null }), ''];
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
  if (seat.facilitator) L.push(...stewardLines(m));
  const mine = m.actions.map((a, i) => ({ a, n: i + 1 })).filter(({ a }) => !a.done && a.owner === seat.id);
  if (mine.length && !seat.facilitator) L.push('Your open actions:', ...mine.map(({ a, n }) => `  action ${n}. ${a.text}`), '');
  if (!seat.facilitator) {
    // everyone sees what is already on the list, so they don't propose it again
    const list = m.list.filter((it) => !it.done);
    if (list.length) {
      L.push(`Already on the working list (${list.length} open${list.length > 15 ? ', latest 15' : ''}): don't propose these again.`, ...list.slice(-15).map((it) => `  - ${it.text.slice(0, 140)}`));
      if (list.length >= LIST_CAP) L.push(`The working list is full. Don't [[PROPOSE]] anything until the facilitator makes room; raise it in your reply instead.`);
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
  if (reason !== 'rollcall') {
    if (seat.facilitator) L.push('Facilitator: end your reply with [[BOARD: …]] to update the whiteboard.');
    if (seat.repeats >= 1) L.push('Note: your last reply repeated your previous one word for word. Say something new, or reply [[PASS]].');
    if (ctx.deliver) L.push(seat.build && canBuild(seat.provider) && m.workspace
      ? 'The chair asked for written work. Write it as files in the project folder, then report briefly here: what you made and where.'
      : 'The chair asked for written work. You cannot write files from this seat, so deliver your part in full in this reply (headings and lists are fine), ready to use, and log it with [[ASSET: title]].');
    const cap = reason === 'assign' || ctx.deliver ? 'as long as the work needs' : `~${wordBudget(m, seat)} words`;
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
    'Reply with one or two sentences of reasoning, then the [[VOTE: …]] tag. Nothing else.'].join('\n');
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
  return {
    ...m,
    docs: (m.docs || []).map(({ content, ...d }) => ({ ...d, chars: content ? content.length : 0 })),
    transcript: m.transcript.map(({ raw, tags, ...x }) => x),
    seats: m.seats.map(({ lastNorm, ...s }) => s),
    ...extra,
  };
}

// ---------------------------------------------------------------- engine

export class Engine {
  constructor({ store, config, onChange, askFn, onCall }) {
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
    for (const m of store.loadAll()) {
      for (const s of m.seats) if (s.status === 'thinking') { s.status = 'idle'; s.since = null; }
      for (const v of m.votes || []) if (v.status === 'open') v.status = 'cancelled'; // interrupted by a restart
      ensureMeeting(m);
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
      facilIssue: facilitatorIssue(m),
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
        autoRounds: Math.max(1, Math.min(MAX_AUTO_ROUNDS, Number(spec.settings?.autoRounds ?? 1) || 1)) },
      transcript: [], board: '', pages: [], page: null, asks: [], fileNotes: {}, list: [], actions: [], motions: [], votes: [], assets: [], hands: [], statusLine: '', progress: null, checkpoints: 0,
    };
    // one page per agenda item to start, with the first one on top
    if (m.agenda.length) { m.pages = [{ id: uid('p'), title: m.agenda[0].text, text: '', ts: Date.now(), by: null }]; m.page = m.pages[0].id; }
    if (m.workspace) fs.mkdirSync(m.workspace, { recursive: true });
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

  /** Commit the project folder after a build turn (only if it is a git repository). Resolves {sha, files} or null. */
  async checkpoint(m, label) {
    if (!m.workspace || !fs.existsSync(path.join(m.workspace, '.git'))) return null;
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

  /** Undo one build turn's changes with `git revert`, leaving the history intact. */
  async revert(id, msgId) {
    const m = this.need(id);
    const msg = m.transcript.find((x) => x.id === msgId);
    if (!msg?.sha) throw Object.assign(new Error('That reply has no checkpoint to undo'), { status: 400 });
    if (msg.reverted) return;
    if (m.seats.some((s) => s.status === 'thinking' && s.build)) throw Object.assign(new Error('Wait until no seat is building, then undo'), { status: 409 });
    const r = await this.git(m, 'revert', '--no-edit', msg.sha);
    if (r.code !== 0) {
      await this.git(m, 'revert', '--abort');
      throw Object.assign(new Error(`Could not undo it cleanly: ${(r.stderr || r.stdout).trim().split('\n').slice(-1)[0] || 'git refused'}. The folder is unchanged.`), { status: 409 });
    }
    msg.reverted = true;
    m.checkpoints = (m.checkpoints || 0) + 1;
    this.note(m, `Undid ${this.nameOf(m, msg.from)}'s changes (${msg.changed?.length || 0} file${msg.changed?.length === 1 ? '' : 's'}, checkpoint ${msg.sha}).`);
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
    const items = (data.list || named((l) => l.name !== 'Action items')).map((i) => ({ id: uid('i'), text: i.text, by: from(i.by) || 'chair', done: !!i.done }));
    const actions = data.actions || named((l) => l.name === 'Action items').map((i) => ({ id: uid('t'), text: i.text, by: from(i.by) || 'chair', done: !!i.done }));
    const m = {
      id: uid('m'), format: 'conclave2-meeting', createdAt: Date.now(), updatedAt: Date.now(), status: 'adjourned',
      title: data.title || 'Imported meeting', objective: data.objective || '', styleId: getStyle(data.styleId)?.id === data.styleId ? data.styleId : 'roundtable',
      agenda: (data.agenda || []).map((a) => ({ id: uid('a'), text: a.text || String(a), done: !!a.done })),
      chair: data.chair || { name: 'Chair', title: 'Chair' }, seats,
      docs: (data.docs || []).filter((d) => d.kind === 'text' || d.kind === 'link' || d.text).map((d) => ({ id: uid('d'), kind: d.kind === 'link' ? 'link' : 'text', name: d.name, content: d.content || d.text || '', url: d.url || '' })),
      settings: { floor: data.settings?.floor || 'round', crossCap: data.settings?.crossCap ?? 3, maxWords: data.settings?.maxWords || 80, extraRules: data.settings?.extraRules || '', timeBoxMin: data.settings?.timeBoxMin || 0, voteThreshold: data.settings?.voteThreshold || 0 },
      transcript, board: data.board || '', list: items, actions, motions: data.motions || [], votes: (data.votes || []).filter((v) => v.result).map((v) => ({ ...v, ballots: [] })),
      assets: (data.assets || []).map((a) => ({ ...a, from: from(a.from) || 'chair' })), hands: [], importedFrom: data.id || null,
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

  /** One call to a seat's AI app, one at a time per seat. Resolves {ok, text|error}. */
  call(m, seat, prompt, { build = false, ep = this.ep(m), purpose = 'turn' } = {}) {
    const k = this.key(m, seat);
    const prev = this.chains.get(k) || Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      if (m.deleted || ep !== this.ep(m)) return { ok: false, kind: 'cancelled', stopped: true, error: 'Stopped by the chair' };
      const ac = new AbortController();
      this.live.set(k, ac);
      seat.status = 'thinking'; seat.since = Date.now(); seat.lastError = null; seat.working = build ? 'build' : purpose;
      this.changed(m);
      const cfg = this.config.get();
      const timeoutMs = ((build ? cfg.buildTimeoutSec || 1200 : cfg.timeoutSec || 240)) * 1000;
      const files = build ? 'write' : m.workspace ? 'read' : 'none';
      let r;
      try {
        r = await this.ask({
          provider: seat.provider, model: seat.model, prompt, timeoutMs, signal: ac.signal, config: cfg, files,
          cwd: m.workspace || path.join(this.store.workDir, seat.provider), demo: (p) => this.demo(p, ac.signal),
        });
      } catch (e) { r = { ok: false, kind: 'failed', error: String(e.message || e) }; }
      if (this.live.get(k) === ac) this.live.delete(k);
      if (!r.ok && r.kind === 'cancelled' && ep !== this.ep(m)) r.stopped = true;
      this.onCall({ meeting: m.title, meetingId: m.id, seat: seat.name, provider: seat.provider, purpose: build ? 'build' : purpose, files, ok: r.ok, kind: r.kind || null, ms: r.ms ?? null, error: r.ok ? null : r.error, args: r.args || null, promptChars: prompt.length });
      seat.status = r.ok || r.kind === 'cancelled' ? 'idle' : 'error'; seat.since = null; seat.working = null;
      seat.lastError = r.ok || r.kind === 'cancelled' ? null : r.error; seat.lastMs = r.ms;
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

  async turn(m, seat, reason, ctx, budget = {}) {
    if (budget.ep === undefined) budget.ep = this.ep(m); // the budget is shared by one chair message's whole exchange
    const ep = budget.ep;
    if (ep !== this.ep(m) || m.deleted) return null;
    const build = !!(seat.build && canBuild(seat.provider) && m.workspace && reason !== 'rollcall');
    if (budget.deliver && reason !== 'rollcall') ctx = { ...ctx, deliver: true };
    const r = await this.call(m, seat, turnPrompt(m, seat, reason, ctx), { build, ep, purpose: reason === 'rollcall' ? 'rollcall' : 'turn' });
    if (!r.ok) {
      if (r.stopped) return null;
      if (r.kind !== 'cancelled') this.post(m, { from: 'system', kind: 'error', seatId: seat.id, text: `${seat.name}: ${r.error}`, retry: { seatId: seat.id, reason, ctx } });
      else this.note(m, `${seat.name}'s turn was cancelled.`);
      if (r.benchedNow) this.benchNote(m, seat);
      return null;
    }
    const cp = build ? await this.checkpoint(m, `${seat.name}: ${parseTags(r.text).clean.split('\n')[0].slice(0, 120) || 'turn'}`) : null;
    return this.reply(m, seat, r.text, budget, reason, cp);
  }

  async reply(m, seat, text, budget, reason, cp = null) {
    const { tags, clean, isPass } = parseTags(text);
    seat.turns = (seat.turns || 0) + 1;
    m.hands = m.hands.filter((h) => h !== seat.id);
    const changed = cp?.files?.length ? { changed: cp.files.slice(0, 60), changedMore: Math.max(0, cp.files.length - 60), sha: cp.sha } : {};
    let msg;
    if (isPass) msg = this.post(m, { from: seat.id, kind: 'pass', text: `${seat.name} passes.`, ...changed });
    else msg = this.post(m, { from: seat.id, text: clean, raw: text, tags, ms: seat.lastMs, ...changed, ...(reason === 'rollcall' ? { rollcall: true } : {}) });
    this.applyTags(m, seat, tags, msg);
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

  applyTags(m, seat, tags, msg) {
    let advanced = false, proposed = 0;
    const refused = new Map(); // seat name → why it cannot take the action given to it
    // a [[PAGE]] flips first, so a [[BOARD]] in the same reply lands on the new page
    const ordered = [...tags.filter((t) => t.type === 'PAGE'), ...tags.filter((t) => t.type !== 'PAGE')];
    for (const t of ordered) {
      if (t.type === 'PROPOSE' && t.value) {
        // one new item per reply; a repeat backs the item already there; a full list takes items from the facilitator only
        const open = m.list.filter((it) => !it.done);
        const same = open.find((it) => sameItem(it.text, t.value));
        if (same) { if (same.by !== seat.id) same.also = [...new Set([...(same.also || []), seat.id])]; continue; }
        if ((proposed && !seat.facilitator) || (open.length >= LIST_CAP && !seat.facilitator)) continue;
        proposed++;
        m.list.push({ id: uid('i'), text: t.value, by: seat.id, done: false, ts: Date.now() });
        if (open.length + 1 === LIST_CAP && !m.transcript.slice(-40).some((x) => x.event === 'list-full')) this.note(m, `The working list is full at ${LIST_CAP} open items. New ideas stay in the messages until the facilitator merges or closes some.`, { event: 'list-full' });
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
        advanced = this.advance(m, seat.id, !tags.some((x) => x.type === 'PAGE' || x.type === 'BOARD'));
      }
      else if (t.type === 'ASSET' && t.value) m.assets.push({ id: uid('f'), title: t.value, from: seat.id, msgId: msg.id, words: countWords(msg.text), ts: Date.now() });
      else if (t.type === 'DID' && t.value) this.setWork(seat, { did: t.value });
      else if (t.type === 'DOING' && t.value) this.setWork(seat, { doing: t.value });
      else if (t.type === 'NEXTUP' && t.value) this.setWork(seat, { next: t.value });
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
  }

  /** Close the current agenda item and move to the next, with a fresh flipchart page for it. */
  advance(m, by, newPage = true) {
    const cur = m.agenda.find((a) => !a.done);
    if (!cur) return false;
    cur.done = true;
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

  async convene(id) {
    const m = this.need(id);
    return this.track(m, async () => {
      m.status = 'open';
      if (!m.convenedAt) m.convenedAt = Date.now();
      if (m.settings.timeBoxMin && !m.deadline) m.deadline = Date.now() + m.settings.timeBoxMin * 60000;
      const seats = this.active(m); // a roll call gives seats that sat out a fresh chance
      const ep = this.ep(m);
      this.note(m, `${m.chair.name} called the meeting to order.${m.deadline ? ` Time box: ${fmtDur(m.deadline - Date.now())}.` : ''} Roll call…`);
      const res = await Promise.all(seats.map((s) => this.turn(m, s, 'rollcall', {}, { left: 0, ep })));
      if (ep !== this.ep(m)) return;
      const present = res.filter(Boolean).length;
      this.note(m, `${present} of ${seats.length} present.${present < seats.length ? ' Press Retry on a missing seat, or carry on without it.' : ''}`);
    });
  }

  async say(id, text) {
    const m = this.need(id);
    text = String(text || '').trim();
    if (!text) return;
    return this.track(m, async () => {
      if (m.status !== 'open') { m.status = 'open'; this.note(m, 'Meeting resumed.'); }
      // the chair speaking answers whatever the room was waiting on
      for (const a of m.asks) if (a.open) { a.open = false; a.answeredAt = Date.now(); }
      this.stayOnItem(m);
      m.paused = null;
      this.post(m, { from: 'chair', text, raw: text });
      const before = m.transcript.length;
      const budget = { left: Number(m.settings.crossCap ?? 3), ep: this.ep(m) };
      if (DELIVER_RE.test(text)) { budget.deliver = true; this.cannotWrite(m); }
      const targets = this.mentioned(m, text);
      // a question put to named seats gets their answers and stops there; a message to the room keeps the room working
      if (targets.length) await Promise.all(targets.map((s) => this.turn(m, s, 'floor', {}, budget)));
      else await this.floor(m, budget);
      if (!targets.length || /@(all|everyone)\b/i.test(text)) {
        const said = m.transcript.slice(before).filter((x) => this.seatOf(m, x.from));
        if (budget.ep === this.ep(m) && said.length && said.every((x) => x.kind === 'pass') && !m.asks.some((a) => a.open)) this.pause(m, 'passed');
        else await this.carryOn(m, budget.ep, 1);
      }
      else if (m.asks.some((a) => a.open)) this.pause(m, 'ask');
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
      ? `Nobody in this meeting can write files right now: no seat has building turned on. Each seat will write its part in full here in the room and log it as an asset. To get real files in the project folder, press “Let it build” on a seat that runs ${apps2}.`
      : `Nobody in this meeting can write files: it has no project folder. Each seat will write its part in full here in the room and log it as an asset, which you can save with the minutes or an export.`, { event: 'nowrite' });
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
    if (mode === 'open') { await Promise.all(seats.map((s) => this.turn(m, s, reason('open'), ctx(), budget))); return; }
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

  async giveFloor(id, seatId, extra) {
    const m = this.need(id);
    const seat = m.seats.find((s) => s.id === seatId);
    if (!seat) return;
    return this.track(m, () => this.turn(m, seat, extra ? 'assign' : 'floor', extra ? { extra } : {}, { left: Number(m.settings.crossCap ?? 3), ep: this.ep(m) }));
  }

  async retry(id, msgId) {
    const m = this.need(id);
    const msg = m.transcript.find((x) => x.id === msgId);
    if (!msg?.retry) return;
    const seat = m.seats.find((s) => s.id === msg.retry.seatId);
    if (!seat || seat.status === 'thinking') return;
    msg.retried = true;
    seat.fails = 0;
    this.changed(m);
    return this.track(m, () => this.turn(m, seat, msg.retry.reason, msg.retry.ctx, { left: Number(m.settings.crossCap ?? 3), ep: this.ep(m) }));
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
    if (patch.nextItem) { this.advance(m, 'chair'); if (m.paused?.reason === 'drift') m.paused = null; }
    if (patch.stayItem && agendaNow(m)) {
      Object.assign(m.itemOn, { at: m.transcript.length, ts: Date.now(), warned: false });
      if (m.paused?.reason === 'drift') m.paused = null;
      this.note(m, `${m.chair.name} chose to stay on this agenda item.`);
    }
    if (typeof patch.title === 'string' && patch.title.trim()) m.title = patch.title.trim();
    if (typeof patch.objective === 'string') m.objective = patch.objective;
    if (patch.settings) {
      const s = patch.settings;
      for (const k of ['floor', 'crossCap', 'maxWords', 'extraRules', 'voteThreshold']) if (k in s) m.settings[k] = s[k];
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
    if (patch.addAgenda) m.agenda.push({ id: uid('a'), text: String(patch.addAgenda), done: false });
    if (patch.addDoc) { const d = this.material(m, patch.addDoc); if (d) { m.docs.push(d); this.note(m, `New material shared: ${d.name}.`); } }
    if (typeof patch.statusLine === 'string') m.statusLine = patch.statusLine;
    this.changed(m);
    return m;
  }

  patchSeat(id, seatId, patch) {
    const m = this.need(id);
    const seat = m.seats.find((s) => s.id === seatId);
    if (!seat) return m;
    for (const k of ['muted', 'model', 'provider', 'instructions', 'voice', 'build', 'role', 'specialization']) if (k in patch) seat[k] = patch[k];
    if ('provider' in patch || patch.benched === false) {
      // a new app, or the chair bringing it back: a fresh start
      if (seat.status === 'error') seat.status = 'idle';
      seat.fails = 0; seat.lastError = null;
      if (seat.benched) { seat.benched = null; this.note(m, `${seat.name} is back in the rotation${'provider' in patch ? ` on ${PROVIDERS[seat.provider]?.app || seat.provider}` : ''}.`); }
    }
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
  switchApp(id, seatId, provider, model) {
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
      if (provider !== from && (seat.turns || 0) > 0 && !seat.benched && seat.status !== 'error') {
        const r = await this.call(m, seat, `${context(m, seat)}\n\n${buildHandoffPrompt(m, seat, appName(provider))}`, { purpose: 'handoff' });
        if (r.ok) { text = parseTags(r.text).clean.slice(0, 4000); source = from; }
      }
      if (!text) text = this.recordHandoff(m, seat);
      seat.provider = provider;
      seat.model = model === undefined || provider !== from ? (model || '') : model;
      seat.handoff = { from, to: provider, text, source, ts: Date.now() };
      seat.fails = 0; seat.lastError = null; seat.lastNorm = ''; seat.benched = null;
      if (seat.status === 'error') seat.status = 'idle';
      this.note(m, provider === from
        ? `${seat.name} now uses ${appName(provider)} with ${seat.model ? `the model ${seat.model}` : 'its default model'}.`
        : `${seat.name} moved from ${appName(from)} to ${appName(provider)}: same seat, same role. ${source === 'record' ? 'Its handoff note was built from the meeting record.' : `${appName(from)} wrote the handoff note it carries over.`}`, { event: 'switch' });
      return true;
    });
  }

  /** A handoff note made from what the meeting record shows about a seat. */
  recordHandoff(m, seat) {
    const L = [`You are ${seat.name}, ${seat.role}.`];
    if (seat.work?.did || seat.work?.doing || seat.work?.next) L.push(`Work line: just did: ${seat.work.did || '-'}; doing: ${seat.work.doing || '-'}; next: ${seat.work.next || '-'}.`);
    const mine = m.actions.map((a, i) => ({ a, n: i + 1 })).filter(({ a }) => !a.done && (a.owner === seat.id || a.by === seat.id));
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
    const vote = { id: uid('v'), question: String(spec.question).trim(), options, method: spec.method || 'single', visibility: spec.visibility || 'open', threshold, round: m.votes.filter((v) => v.question === String(spec.question).trim()).length + 1, ballots: [], status: 'open', ts: Date.now() };
    if (spec.motionId) { const mo = m.motions.find((x) => x.id === spec.motionId); if (mo) mo.status = 'put'; vote.motionId = spec.motionId; }
    m.votes.push(vote);
    return this.track(m, async () => {
      const ep = this.ep(m);
      this.note(m, `🗳 Ballot opened (${vote.visibility}, ${vote.method}): ${vote.question} — ${options.map((o, i) => `${i + 1}. ${o}`).join('  ')}`);
      const one = async (seat) => {
        const r = await this.call(m, seat, ballotPrompt(m, seat, vote), { ep, purpose: 'ballot' });
        if (!r.ok) { if (!r.stopped) vote.ballots.push({ seatId: seat.id, choice: null, reason: r.error }); return; }
        const { tags, clean } = parseTags(r.text);
        const v = tags.find((t) => t.type === 'VOTE');
        const b = { seatId: seat.id, choice: v ? parseBallot(v.value, vote) : null, reason: clean };
        vote.ballots.push(b);
        if (vote.visibility === 'roll') this.post(m, { from: seat.id, kind: 'ballot', text: `${clean}\n\n**Votes:** ${b.choice ? b.choice.map((i) => options[i]).join(' > ') : 'spoiled'}` });
        else this.changed(m);
      };
      const seats = this.available(m);
      if (vote.visibility === 'roll') { for (const s of seats) { if (ep !== this.ep(m)) break; await one(s); } }
      else await Promise.all(seats.map(one));
      if (ep !== this.ep(m)) {
        vote.status = 'cancelled';
        if (vote.motionId) { const mo = m.motions.find((x) => x.id === vote.motionId); if (mo) mo.status = 'tabled'; }
        this.note(m, `Ballot on “${vote.question}” cancelled.`);
        return;
      }
      if (vote.visibility === 'open') {
        for (const b of vote.ballots) if (b.choice) this.post(m, { from: b.seatId, kind: 'ballot', text: `${b.reason}\n\n**Votes:** ${b.choice.map((i) => options[i]).join(' > ')}` });
      }
      vote.result = tally(vote);
      vote.status = 'closed';
      const r = vote.result;
      vote.carried = r.leaders.length === 1 && r.cast > 0 && (!threshold || (vote.method === 'ranked' ? true : r.scores[r.leaders[0]] / r.cast >= threshold - 1e-9));
      vote.winner = vote.carried ? options[r.leaders[0]] : null;
      if (vote.visibility === 'secret') vote.ballots = vote.ballots.map((b) => ({ choice: b.choice ? [] : null }));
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

  async adjourn(id) {
    const m = this.need(id);
    return this.track(m, async () => {
      const seats = this.available(m);
      const ep = this.ep(m);
      this.note(m, `${m.chair.name} is adjourning the meeting. Collecting pickup notes…`);
      let got = 0;
      await Promise.all(seats.map(async (s) => {
        const r = await this.call(m, s, `${context(m, s)}\n\n${buildPickupPrompt(m, s)}`, { ep, purpose: 'pickup' });
        if (r.ok) { s.pickup = parseTags(r.text).clean; s.handoff = null; got++; }
      }));
      m.status = 'adjourned';
      m.adjournedAt = Date.now();
      let where;
      try { where = `Minutes written to ${this.store.writeMinutes(m, minutesMarkdown(m))}.`; } catch (e) { where = `The minutes could not be written (${e.message}). Use Minutes → Save to try again.`; }
      this.note(m, `Meeting adjourned. Pickup notes saved for ${got} of ${seats.length}. ${where}`);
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
    }
    this.meetings.delete(id);
    this.store.remove(id);
  }

  /** Cancel every running turn in every meeting (used when the bridge shuts down). */
  abortAll() {
    for (const ac of this.live.values()) ac.abort();
  }
}
