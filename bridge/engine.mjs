// The meeting engine. Runs in the bridge (Node), so there are no browser tabs to throttle and no
// pages to scrape: every turn is one call to an AI app's command-line program that carries the
// briefing, the meeting so far and what is asked now, and returns one answer or one clear error.
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildBriefing, formatDigestLines, LEADS, wordBudget, countWords, parseTags, parseBallot, tally, resultText, buildSummaryPrompt, buildPickupPrompt, SUMMARY_THRESHOLD } from '../lib/protocol.js';
import { getStyle, STYLES } from '../lib/styles.js';
import { getPersona } from '../lib/personas.js';
import { ask, PROVIDERS } from './providers.mjs';
import { minutesMarkdown } from './minutes.mjs';

const TEXT_EXT = /\.(txt|md|markdown|csv|json|html?|xml|ya?ml|js|mjs|ts|tsx|jsx|py|cs|cpp|c|h|java|go|rs|gd|lua|ini|toml|log|rtf|tex|fountain)$/i;
const fmtDur = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };

const SUMMARY_WORDS = Math.max(SUMMARY_THRESHOLD, 150); // replies longer than this get key points from the facilitator
const uid = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const norm = (s = '') => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EXTRA_LEADS = {
  rollcall: () => 'The chair has called the meeting to order. Confirm you are present in ONE short line, in character, plus at most one sentence of opening stance. Nothing else.',
};

// ---------------------------------------------------------------- prompts

function context(m, seat) {
  const L = [buildBriefing(m, seat, { stateless: true, workspace: m.workspace || null }), ''];
  if (m.deadline) L.push(`⏱ Time box: ${m.deadline > Date.now() ? `${fmtDur(m.deadline - Date.now())} left of ${fmtDur(m.settings.timeBoxMin * 60000)}` : 'the deadline has passed: wrap up and ship what works'}.`, '');
  L.push('## The meeting so far');
  if (m.board) { L.push('Whiteboard (from the facilitator):', String(m.board).slice(0, 2000), ''); }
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
    const cap = reason === 'assign' ? 'as long as the work needs' : `~${wordBudget(m, seat)} words`;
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
  if (/summary request/.test(prompt)) return `- Point one\n- Point two\nAsks the group: agree next steps.`;
  if (/called the meeting to order/.test(prompt)) return `${name}, present. Ready to work.`;
  const board = /Facilitator: end your reply/.test(prompt) ? `\n[[BOARD: Item 1 open. ${name} has summarised the positions.]]` : '';
  return `${name} here: one thought on "${last.slice(0, 80)}" — let's make it concrete and pick a first step.${board}`;
}

// ---------------------------------------------------------------- engine

export class Engine {
  constructor({ store, config, onChange, askFn }) {
    this.store = store;
    this.config = config;
    this.onChange = onChange || (() => {});
    this.ask = askFn || ask;
    this.meetings = new Map();
    this.live = new Map(); // seatKey -> AbortController
    this.chains = new Map(); // seatKey -> Promise (one turn at a time per seat)
    for (const m of store.loadAll()) {
      for (const s of m.seats) if (s.status === 'thinking') { s.status = 'idle'; s.since = null; }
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
        seats: m.seats.filter((s) => !s.removed).map((s) => ({ name: s.name, role: s.role, provider: s.provider, status: s.muted ? 'muted' : s.status, build: !!s.build })),
        assets: m.assets.slice(-5).reverse().map((a) => ({ title: a.title, from: m.seats.find((s) => s.id === a.from)?.name || '' })), assetCount: m.assets.length,
        lastDecision: m.lastDecision || null, actionsOpen: m.actions.filter((a) => !a.done).length, checkpoints: m.checkpoints || 0, workspace: m.workspace ? path.basename(m.workspace) : null,
      };
    });
  }
  get(id) { return this.meetings.get(id) || null; }
  need(id) { const m = this.get(id); if (!m) throw Object.assign(new Error('Meeting not found'), { status: 404 }); return m; }

  changed(m) {
    m.updatedAt = Date.now();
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

  // ---- create / import

  create(spec) {
    const style = getStyle(spec.styleId || 'roundtable') || STYLES[0];
    const seats = (spec.seats || []).filter((s) => s.provider).map((s, i) => {
      const persona = s.personaId ? getPersona(s.personaId) : null;
      return {
        id: uid('s'), provider: s.provider, model: s.model || '',
        name: (s.name || persona?.name || PROVIDERS[s.provider]?.name || `Seat ${i + 1}`).trim(),
        role: s.role || persona?.role || style.roles?.[i % (style.roles?.length || 1)] || 'Participant',
        specialization: s.specialization || persona?.specialization || '', persona: s.persona || persona?.persona || '',
        personaId: s.personaId || null, instructions: s.instructions || '', facilitator: !!s.facilitator,
        voice: s.voice || null, status: 'idle', turns: 0, repeats: 0, lastNorm: '', pickup: s.pickup || null,
        build: s.build === undefined ? !!style.build : !!s.build,
      };
    });
    // names must be unique for @mentions
    const seen = {};
    for (const s of seats) { const k = s.name.toLowerCase(); seen[k] = (seen[k] || 0) + 1; if (seen[k] > 1) s.name = `${s.name} ${seen[k]}`; }
    const m = {
      id: uid('m'), format: 'conclave2-meeting', createdAt: Date.now(), updatedAt: Date.now(), status: 'open',
      title: spec.title || 'Untitled meeting', objective: spec.objective || '', styleId: style.id,
      agenda: (Array.isArray(spec.agenda) ? spec.agenda : String(spec.agenda || '').split('\n')).map((t) => (typeof t === 'string' ? t.trim() : t.text)).filter(Boolean).map((text) => ({ id: uid('a'), text, done: false })),
      chair: { name: spec.chair?.name || 'Chair', title: spec.chair?.title || style.chairTitle || 'Chair' },
      seats, docs: [], workspace: spec.workspace ? path.resolve(String(spec.workspace)) : null,
      settings: { floor: spec.settings?.floor || style.floor || 'round', crossCap: Number(spec.settings?.crossCap ?? 3), maxWords: Number(spec.settings?.maxWords || 80), extraRules: spec.settings?.extraRules || '',
        timeBoxMin: Number(spec.settings?.timeBoxMin ?? style.timeBoxMin ?? 0) || 0, voteThreshold: Number(spec.settings?.voteThreshold ?? style.voteRule?.threshold ?? 0) || 0 },
      transcript: [], board: '', list: [], actions: [], motions: [], votes: [], assets: [], hands: [], statusLine: '', progress: null, checkpoints: 0,
    };
    if (m.workspace) fs.mkdirSync(m.workspace, { recursive: true });
    m.docs = (spec.docs || []).map((d) => this.material(m, d)).filter(Boolean);
    this.meetings.set(m.id, m);
    this.changed(m);
    return m;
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
      return { id: uid('d'), kind: 'text', name: `${path.basename(src)} (${shown})`, content: fs.readFileSync(src, 'utf8'), url: '', path: where };
    }
    return { id: uid('d'), kind: 'link', name: `${st.isDirectory() ? 'Folder' : 'File'} on this PC${m.workspace ? '' : ' (seats can only open it if it is inside the project folder)'}`, url: shown, content: '', path: where };
  }

  /** Save a git checkpoint of the project folder after a build turn (only if it is a git repository). */
  checkpoint(m, label) {
    if (!m.workspace || !fs.existsSync(path.join(m.workspace, '.git'))) return;
    const git = (...a) => spawnSync('git', ['-c', 'user.name=Conclave', '-c', 'user.email=conclave@localhost', ...a], { cwd: m.workspace, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    if (git('add', '-A').status !== 0) return;
    if (git('commit', '-q', '-m', label.slice(0, 200)).status === 0) m.checkpoints = (m.checkpoints || 0) + 1;
  }

  /** Import a Conclave 1 export (.conclave.json) or a Conclave 2 meeting file. */
  importMeeting(data) {
    if (!data || !Array.isArray(data.seats) || !Array.isArray(data.transcript)) throw Object.assign(new Error('This is not a Conclave meeting file'), { status: 400 });
    const site2provider = { chatgpt: 'codex', claude: 'claude', gemini: 'gemini' };
    const map = {};
    const seats = data.seats.filter((s) => !s.removed).map((s) => {
      const id = uid('s'); map[s.id] = id;
      return {
        id, provider: s.provider || site2provider[s.site] || 'claude', model: s.model || '', name: s.name, role: s.role || 'Participant',
        specialization: s.specialization || '', persona: s.persona || '', personaId: s.personaId || null, instructions: s.instructions || '',
        facilitator: !!s.facilitator, voice: s.voice || null, status: 'idle', turns: s.turns || 1, repeats: 0, lastNorm: '', pickup: s.pickup || null,
      };
    });
    const from = (f) => (f === 'chair' || f === 'system' ? f : map[f] || null);
    const transcript = data.transcript.map((x) => ({ ...x, from: from(x.from), history: undefined, kind: x.kind === 'msg' || x.kind === 'system' || x.kind === 'pass' ? x.kind : (x.from === 'system' ? 'system' : 'msg') }))
      .filter((x) => x.from && !x.private && (x.text || '').trim());
    const items = (data.list || data.lists?.flatMap((l) => l.items || []) || []).map((i) => ({ id: uid('i'), text: i.text, by: from(i.by) || 'chair', done: !!i.done }));
    const m = {
      id: uid('m'), format: 'conclave2-meeting', createdAt: Date.now(), updatedAt: Date.now(), status: 'adjourned',
      title: data.title || 'Imported meeting', objective: data.objective || '', styleId: getStyle(data.styleId) ? data.styleId : 'roundtable',
      agenda: (data.agenda || []).map((a) => ({ id: uid('a'), text: a.text || String(a), done: !!a.done })),
      chair: data.chair || { name: 'Chair', title: 'Chair' }, seats,
      docs: (data.docs || []).filter((d) => d.kind === 'text' || d.kind === 'link' || d.text).map((d) => ({ id: uid('d'), kind: d.kind === 'link' ? 'link' : 'text', name: d.name, content: d.content || d.text || '', url: d.url || '' })),
      settings: { floor: data.settings?.floor || 'round', crossCap: data.settings?.crossCap ?? 3, maxWords: data.settings?.maxWords || 80, extraRules: data.settings?.extraRules || '' },
      transcript, board: data.board || '', list: items, actions: data.actions || [], motions: data.motions || [], votes: (data.votes || []).filter((v) => v.result).map((v) => ({ ...v, ballots: [] })),
      assets: (data.assets || []).map((a) => ({ ...a, from: from(a.from) || 'chair' })), hands: [], importedFrom: data.id || null,
      workspace: data.workspace || null, statusLine: data.statusLine || '', progress: data.progress ?? null, checkpoints: 0,
    };
    this.meetings.set(m.id, m);
    this.note(m, `Imported from an earlier Conclave meeting with ${transcript.length} messages. Press Resume to continue where it left off.`);
    return m;
  }

  // ---- calling one seat

  key(m, seat) { return `${m.id}:${seat.id}`; }

  /** One call to a seat's AI app, one at a time per seat. Resolves {ok, text|error}. */
  call(m, seat, prompt, { build = false } = {}) {
    const k = this.key(m, seat);
    const prev = this.chains.get(k) || Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      const ac = new AbortController();
      this.live.set(k, ac);
      seat.status = 'thinking'; seat.since = Date.now(); seat.lastError = null;
      this.changed(m);
      const cfg = this.config.get();
      const timeoutMs = ((build ? cfg.buildTimeoutSec || 1200 : cfg.timeoutSec || 240)) * 1000;
      let r;
      try {
        r = await this.ask({
          provider: seat.provider, model: seat.model, prompt, timeoutMs, signal: ac.signal, config: cfg, build,
          cwd: m.workspace || path.join(this.store.workDir, seat.provider), demo: (p) => this.demo(p, ac.signal),
        });
      } catch (e) { r = { ok: false, kind: 'failed', error: String(e.message || e) }; }
      this.live.delete(k);
      seat.status = r.ok ? 'idle' : 'error'; seat.since = null; seat.lastError = r.ok ? null : r.error; seat.lastMs = r.ms;
      this.changed(m);
      return r;
    });
    this.chains.set(k, run);
    return run;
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

  active(m) { return m.seats.filter((s) => !s.muted && !s.removed); }

  mentioned(m, text, exceptId) {
    if (/@(all|everyone)\b/i.test(text)) return this.active(m).filter((s) => s.id !== exceptId);
    return this.active(m).filter((s) => s.id !== exceptId && new RegExp(`@${escRe(s.name)}(?![\\w])`, 'i').test(text));
  }

  // ---- turns

  async turn(m, seat, reason, ctx, budget) {
    const build = !!(seat.build && m.workspace && reason !== 'rollcall');
    const r = await this.call(m, seat, turnPrompt(m, seat, reason, ctx), { build });
    if (build && r.ok) this.checkpoint(m, `${seat.name}: ${parseTags(r.text).clean.split('\n')[0].slice(0, 120) || 'turn'}`);
    if (!r.ok) {
      if (r.kind !== 'cancelled') this.post(m, { from: 'system', kind: 'error', seatId: seat.id, text: `${seat.name}: ${r.error}`, retry: { seatId: seat.id, reason, ctx } });
      else this.note(m, `${seat.name}'s turn was cancelled.`);
      return null;
    }
    return this.reply(m, seat, r.text, budget, reason);
  }

  async reply(m, seat, text, budget, reason) {
    const { tags, clean, isPass } = parseTags(text);
    seat.turns = (seat.turns || 0) + 1;
    m.hands = m.hands.filter((h) => h !== seat.id);
    let msg;
    if (isPass) msg = this.post(m, { from: seat.id, kind: 'pass', text: `${seat.name} passes.` });
    else msg = this.post(m, { from: seat.id, text: clean, raw: text, tags, ms: seat.lastMs });
    this.applyTags(m, seat, tags, msg);

    const n = norm(clean);
    if (!isPass && n && n === seat.lastNorm) {
      seat.repeats = (seat.repeats || 0) + 1;
      this.note(m, `${seat.name} repeated its previous reply word for word; cross-talk was stopped. It will be asked for something new next time.`, { event: 'loop-breaker' });
      return msg;
    }
    if (!isPass) { seat.repeats = 0; seat.lastNorm = n; }
    this.changed(m);

    const facil = m.seats.find((s) => s.facilitator && !s.muted && !s.removed);
    if (!isPass && facil && facil.id !== seat.id && countWords(clean) > SUMMARY_WORDS) this.summarise(m, facil, msg, seat);

    if (budget && budget.left > 0 && !isPass && reason !== 'rollcall') {
      const targets = this.mentioned(m, clean, seat.id).filter((s) => s.status !== 'thinking');
      for (const t of targets) {
        if (budget.left <= 0) break;
        budget.left--;
        await this.turn(m, t, 'mention', { by: seat.name }, budget);
      }
    }
    return msg;
  }

  applyTags(m, seat, tags, msg) {
    for (const t of tags) {
      if (t.type === 'PROPOSE' && t.value) m.list.push({ id: uid('i'), text: t.value, by: seat.id, done: false });
      else if (t.type === 'ACTION' && t.value) m.actions.push({ id: uid('t'), text: t.value, by: seat.id, done: false });
      else if (t.type === 'MOTION' && t.value) m.motions.push({ id: uid('o'), text: t.value, by: seat.id, status: 'tabled' });
      else if (t.type === 'HAND' && !m.hands.includes(seat.id)) m.hands.push(seat.id);
      else if (t.type === 'BOARD' && t.value) m.board = t.value;
      else if (t.type === 'STATUS' && t.value) m.statusLine = t.value.slice(0, 300);
      else if (t.type === 'PROGRESS') { const n = parseFloat(t.value); if (Number.isFinite(n)) m.progress = Math.max(0, Math.min(100, Math.round(n))); }
      else if (t.type === 'NEXT') {
        const cur = m.agenda.find((a) => !a.done);
        if (cur) { cur.done = true; const nx = m.agenda.find((a) => !a.done); this.note(m, `Agenda: “${cur.text}” done.${nx ? ` Next: “${nx.text}”.` : ' All agenda items are done.'}`); }
      }
      else if (t.type === 'ASSET' && t.value) m.assets.push({ id: uid('f'), title: t.value, from: seat.id, msgId: msg.id, words: countWords(msg.text), ts: Date.now() });
    }
  }

  async summarise(m, facil, msg, speaker) {
    const r = await this.call(m, facil, buildSummaryPrompt(m, msg, speaker.name));
    if (r.ok) { msg.summary = parseTags(r.text).clean; this.changed(m); }
  }

  // ---- chair actions

  async convene(id) {
    const m = this.need(id);
    m.status = 'open';
    if (!m.convenedAt) m.convenedAt = Date.now();
    if (m.settings.timeBoxMin && !m.deadline) m.deadline = Date.now() + m.settings.timeBoxMin * 60000;
    const seats = this.active(m);
    this.note(m, `${m.chair.name} called the meeting to order.${m.deadline ? ` Time box: ${fmtDur(m.deadline - Date.now())}.` : ''} Roll call…`);
    const res = await Promise.all(seats.map((s) => this.turn(m, s, 'rollcall', {}, { left: 0 })));
    const present = res.filter(Boolean).length;
    this.note(m, `${present} of ${seats.length} present.${present < seats.length ? ' Press Retry on a missing seat, or carry on without it.' : ''}`);
  }

  async say(id, text) {
    const m = this.need(id);
    text = String(text || '').trim();
    if (!text) return;
    if (m.status !== 'open') { m.status = 'open'; this.note(m, 'Meeting resumed.'); }
    this.post(m, { from: 'chair', text, raw: text });
    const budget = { left: Number(m.settings.crossCap ?? 3) };
    const targets = this.mentioned(m, text);
    if (targets.length) { await Promise.all(targets.map((s) => this.turn(m, s, 'floor', {}, budget))); return; }
    await this.floor(m, budget);
  }

  async floor(m, budget) {
    const seats = this.active(m).sort((a, b) => Number(a.facilitator) - Number(b.facilitator)); // facilitator speaks last
    const mode = m.settings.floor;
    if (mode === 'open') { await Promise.all(seats.map((s) => this.turn(m, s, 'open', {}, budget))); return; }
    if (mode === 'round') {
      const order = seats.map((s) => s.name).join(' → ');
      for (const s of seats) await this.turn(m, s, 'round', { order }, budget);
      return;
    }
    this.note(m, 'Recognized-only floor: @mention a participant, or use Give floor, to let someone speak.');
  }

  async giveFloor(id, seatId, extra) {
    const m = this.need(id);
    const seat = m.seats.find((s) => s.id === seatId);
    if (!seat) return;
    await this.turn(m, seat, extra ? 'assign' : 'floor', extra ? { extra } : {}, { left: Number(m.settings.crossCap ?? 3) });
  }

  async retry(id, msgId) {
    const m = this.need(id);
    const msg = m.transcript.find((x) => x.id === msgId);
    if (!msg?.retry) return;
    const seat = m.seats.find((s) => s.id === msg.retry.seatId);
    if (!seat || seat.status === 'thinking') return;
    msg.retried = true;
    this.changed(m);
    await this.turn(m, seat, msg.retry.reason, msg.retry.ctx, { left: Number(m.settings.crossCap ?? 3) });
  }

  patchMeeting(id, patch) {
    const m = this.need(id);
    if (typeof patch.board === 'string') m.board = patch.board;
    if (typeof patch.title === 'string' && patch.title.trim()) m.title = patch.title.trim();
    if (patch.settings) Object.assign(m.settings, patch.settings);
    for (const key of ['list', 'actions', 'motions', 'agenda']) {
      if (patch[key]?.id) { const it = m[key].find((x) => x.id === patch[key].id); if (it) Object.assign(it, patch[key]); }
    }
    if (patch.addAgenda) m.agenda.push({ id: uid('a'), text: patch.addAgenda, done: false });
    if (patch.addDoc) { const d = this.material(m, patch.addDoc); if (d) { m.docs.push(d); this.note(m, `New material shared: ${d.name}.`); } }
    if (typeof patch.statusLine === 'string') m.statusLine = patch.statusLine;
    this.changed(m);
    return m;
  }

  patchSeat(id, seatId, patch) {
    const m = this.need(id);
    const seat = m.seats.find((s) => s.id === seatId);
    if (!seat) return m;
    for (const k of ['muted', 'model', 'provider', 'instructions', 'voice', 'build']) if (k in patch) seat[k] = patch[k];
    if (seat.status === 'error' && 'provider' in patch) seat.status = 'idle';
    this.changed(m);
    return m;
  }

  addSeat(id, spec) {
    const m = this.need(id);
    const tmp = this.create({ styleId: m.styleId, seats: [spec] });
    this.meetings.delete(tmp.id); this.store.remove(tmp.id);
    const seat = tmp.seats[0];
    if (m.seats.some((s) => s.name.toLowerCase() === seat.name.toLowerCase())) seat.name += ` ${m.seats.length + 1}`;
    m.seats.push(seat);
    this.note(m, `${seat.name} (${seat.role}) joined the meeting.`);
    return seat;
  }

  async vote(id, spec) {
    const m = this.need(id);
    const options = (spec.options || []).map((o) => String(o).trim()).filter(Boolean);
    if (!spec.question || options.length < 2) throw Object.assign(new Error('A vote needs a question and at least two options'), { status: 400 });
    const threshold = Number(spec.threshold ?? m.settings.voteThreshold ?? 0) || 0;
    const vote = { id: uid('v'), question: spec.question, options, method: spec.method || 'single', visibility: spec.visibility || 'open', threshold, round: m.votes.filter((v) => v.question === spec.question).length + 1, ballots: [], status: 'open', ts: Date.now() };
    if (spec.motionId) { const mo = m.motions.find((x) => x.id === spec.motionId); if (mo) mo.status = 'put'; vote.motionId = spec.motionId; }
    m.votes.push(vote);
    this.note(m, `🗳 Ballot opened (${vote.visibility}, ${vote.method}): ${vote.question} — ${options.map((o, i) => `${i + 1}. ${o}`).join('  ')}`);
    const one = async (seat) => {
      const r = await this.call(m, seat, ballotPrompt(m, seat, vote));
      if (!r.ok) { vote.ballots.push({ seatId: seat.id, choice: null, reason: r.error }); return; }
      const { tags, clean } = parseTags(r.text);
      const v = tags.find((t) => t.type === 'VOTE');
      const b = { seatId: seat.id, choice: v ? parseBallot(v.value, vote) : null, reason: clean };
      vote.ballots.push(b);
      if (vote.visibility === 'roll') this.post(m, { from: seat.id, kind: 'ballot', text: `${clean}\n\n**Votes:** ${b.choice ? b.choice.map((i) => options[i]).join(' > ') : 'spoiled'}` });
    };
    const seats = this.active(m);
    if (vote.visibility === 'roll') for (const s of seats) await one(s);
    else await Promise.all(seats.map(one));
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
    m.lastDecision = { text, carried: vote.carried, ts: Date.now() };
    this.post(m, { from: 'system', kind: 'system', vote: vote.id, text });
  }

  async adjourn(id) {
    const m = this.need(id);
    const seats = this.active(m);
    this.note(m, `${m.chair.name} is adjourning the meeting. Collecting pickup notes…`);
    let got = 0;
    await Promise.all(seats.map(async (s) => {
      const r = await this.call(m, s, `${context(m, s)}\n\n${buildPickupPrompt(m, s)}`);
      if (r.ok) { s.pickup = parseTags(r.text).clean; got++; }
    }));
    m.status = 'adjourned';
    m.adjournedAt = Date.now();
    const file = this.store.writeMinutes(m, minutesMarkdown(m));
    this.note(m, `Meeting adjourned. Pickup notes saved for ${got} of ${seats.length}. Minutes written to ${file}.`);
  }

  saveMinutes(id) {
    const m = this.need(id);
    return this.store.writeMinutes(m, minutesMarkdown(m));
  }

  remove(id) {
    this.meetings.delete(id);
    this.store.remove(id);
  }
}
