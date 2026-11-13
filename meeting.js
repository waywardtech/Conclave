import { getStyle, FLOOR_MODES } from './lib/styles.js';
import { siteForUrl } from './lib/sites.js';
import { agentOf } from './lib/agents/index.js';
import { voiceProvider, stripMarkdown, tokenize } from './lib/voice/index.js';
import { thumbPath } from './lib/personas.js';
import { ensureMeetingFolder, uploadText, connectDrive, driveStatus, saveBackup } from './lib/drive.js';
import * as store from './lib/store.js';
import { buildBriefing, buildDigest, buildBallot, buildSummaryPrompt, buildPickupPrompt, countWords, SUMMARY_THRESHOLD, parseTags, parseBallot, tally, resultText, seatLabel } from './lib/protocol.js';
import { renderMarkdown, escapeHtml as e } from './lib/markdown.js';
import { listAiTabs, ensureAdapter, tabMsg, waitForTabComplete, focusTab, tabHealth, nudgeTab } from './lib/tabs.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// Timers run in a worker so polling keeps pace even when this page is in a background tab.
const timerWorker = new Worker('lib/timer-worker.js');
const timerWaits = new Map(); let timerSeq = 0;
timerWorker.onmessage = (ev) => { const r = timerWaits.get(ev.data); timerWaits.delete(ev.data); r?.(); };
const sleep = (ms) => new Promise((r) => { const id = ++timerSeq; timerWaits.set(id, r); timerWorker.postMessage({ id, ms }); });
let myTabId = null;
chrome.tabs.getCurrent((t) => { myTabId = t?.id ?? null; });
const params = new URLSearchParams(location.search);

let M = await store.getMeeting(params.get('id'));
const rt = {};          // seatId -> { status, partial, chain, error, hand, handTopic }
let epoch = 0;          // bumped by Pause: cancels queued and in-flight waits
let crossCount = 0;     // AI-to-AI exchanges since the chair last spoke
let pendingFiles = [];  // attachments in the composer
let saveTimer = null;
// Read-aloud state: one utterance at a time, with an optional auto-read queue.
let tilesOn = false; // tiled stage view, toggled from the header
const reader = { auto: false, msgId: null, tokens: null, now: -1, handle: null, queue: [] };

/* ================= Persistence & helpers ================= */
function save(now) {
  clearTimeout(saveTimer);
  if (now) { store.saveMeeting(M); scheduleBackup(); return; }
  saveTimer = setTimeout(() => store.saveMeeting(M), 300);
  scheduleBackup();
}

/* ---- Google Drive backup: the full record, saved to the meeting's folder, at most every 30 seconds ---- */
let driveOn = false, backupTimer = null, lastBackup = 0;
function scheduleBackup(force = false) {
  if (!driveOn || backupTimer) return;
  const wait = force ? 0 : Math.max(0, lastBackup + 30000 - Date.now());
  backupTimer = setTimeout(runBackup, wait);
}
async function runBackup() {
  backupTimer = null;
  lastBackup = Date.now();
  try {
    const folder = await ensureMeetingFolder(M);
    const f = await saveBackup(folder.folderId, M, M.drive?.backupFileId || null);
    M.drive = { ...M.drive, backupFileId: f.id, backedUpAt: Date.now() };
    store.saveMeeting(M); // not save(): saving would schedule another backup
  } catch (err) {
    // the backup file was deleted on Drive: create a new one next time
    if (/Drive 404/.test(err.message) && M.drive?.backupFileId) { M.drive = { ...M.drive, backupFileId: null }; store.saveMeeting(M); }
    dlog(null, 'drive-backup-error', { message: err.message.slice(0, 200) });
  }
}
/** Diagnostics log: a capped, per-meeting record of what happened, exported for troubleshooting. */
function dlog(seat, event, data = {}) {
  M.diag = M.diag || [];
  M.diag.push({ t: new Date().toISOString(), seat: seat ? seat.name : null, event, ...data });
  if (M.diag.length > 400) M.diag.splice(0, M.diag.length - 400);
  save();
}
window.addEventListener('error', (ev) => { try { dlog(null, 'page-error', { message: String(ev.message).slice(0, 300) }); } catch { /* ignore */ } });
window.addEventListener('unhandledrejection', (ev) => { try { dlog(null, 'promise-rejection', { message: String(ev.reason?.message || ev.reason).slice(0, 300) }); } catch { /* ignore */ } });

const style = () => getStyle(M.styleId);
const seatById = (id) => M.seats.find((s) => s.id === id);
const activeSeats = () => M.seats.filter((s) => !s.removed && !s.muted && rt[s.id]?.status !== 'offline');
const nameOf = (from) => (from === 'chair' ? M.chair.name : from === 'system' ? 'Clerk' : seatById(from)?.name || '?');
const allNames = () => [M.chair.name, ...M.seats.map((s) => s.name)];

function toast(msg, bad) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 3600);
}

function mentionsIn(text = '') {
  const low = text.toLowerCase();
  if (/@(all|everyone)\b/.test(low)) return { all: true, ids: [] };
  const ids = M.seats.filter((s) => !s.removed && low.includes('@' + s.name.toLowerCase())).map((s) => s.id)
    // order by first appearance
    .sort((a, b) => low.indexOf('@' + seatById(a).name.toLowerCase()) - low.indexOf('@' + seatById(b).name.toLowerCase()));
  return { all: false, ids };
}

function addMessage(m) {
  const msg = { id: store.uid('x'), ts: Date.now(), attachments: [], ...m };
  M.transcript.push(msg);
  save();
  appendMessage(msg);
  if (reader.auto && msg.kind === 'msg' && msg.from !== 'chair' && msg.from !== 'system') enqueueRead(msg);
  return msg;
}
const system = (text, extra = {}) => addMessage({ from: 'system', kind: 'system', text, ...extra });

/* ================= Turn engine ================= */
function setStatus(seat, status, extra = {}) {
  const prev = rt[seat.id]?.status;
  if (status !== prev) queueMicrotask(() => { if (tilesOn) renderTiles(); });
  rt[seat.id] = { ...rt[seat.id], status, ...extra };
  if (prev !== status) dlog(seat, 'status', { from: prev, to: status, why: extra.stallWhy || extra.error || null });
  renderSeat(seat);
  renderLive(seat);
  renderActivity();
}

function enqueue(seat, job) {
  const r = rt[seat.id];
  const p = (r.chain || Promise.resolve()).then(job, job);
  r.chain = p.catch(() => {});
  return p;
}

/* ---- Turn control --------------------------------------------------------
 * Every prompt to a seat is a "turn" with its own controller (rt[id].turn). A turn never fails
 * silently: if a send or reply stalls, the seat goes to 'stalled' and keeps polling (so a late
 * reply is still captured) until it completes or the chair picks a recovery action:
 *   refresh  re-inject the adapter, wake the tab, check right now (auto-captures a finished reply)
 *   accept   use whatever the tab has written so far
 *   retry    send the same prompt again
 *   reload   reload the tab (same conversation), then send again
 *   skip     abandon this turn; the meeting moves on
 * -------------------------------------------------------------------------- */
const STALL_MS = () => (M.settings.stallSec || 75) * 1000;
// Guardrails. Defaults are the production values; prefs.tuning can override them (the tests use this).
const TUNING = {};
const tune = (k, d) => (TUNING[k] ?? d);
const MAX_SEND_ATTEMPTS = 3;       // a send that fails this many times is abandoned, the meeting moves on
const FORCE_MS = 20000; // reply text unchanged this long => accept it even if the page still says generating

function seatCommand(seat, cmd) {
  const turn = rt[seat.id]?.turn;
  if (turn) { turn.cmd = cmd; turn.wake?.(); return true; }
  return false;
}

/** Sleep that wakes early when the chair issues a command for this turn. */
function turnSleep(turn, ms) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; turn.wake = null; resolve(); } };
    turn.wake = finish;
    sleep(ms).then(finish);
  });
}

function stall(seat, turn, why) {
  if (rt[seat.id].status !== 'stalled' || rt[seat.id].stallWhy !== why) {
    dlog(seat, 'stall', { why, snapshot: rt[seat.id].snap || null });
    turn.stalledAt = turn.stalledAt || Date.now();
    setStatus(seat, 'stalled', { stallWhy: why });
  }
}

async function diagnose(seat) {
  const h = await tabHealth(seat.tabId);
  if (!h.exists) return 'The tab was closed. Use ⋯ → Reconnect.';
  if (h.discarded) return 'Chrome unloaded this tab to save memory. Use Reload.';
  if (h.frozen) return 'Chrome froze this background tab. Refresh will wake it.';
  if (h.loading) return 'The tab is still loading.';
  if (!siteForUrl(h.url)) return 'The tab navigated away from the AI site.';
  return null;
}

async function wake(seat, turn) {
  const why = await diagnose(seat);
  if (why && /closed/.test(why)) throw new Error(why);
  if (!(await tabHealth(seat.tabId)).discarded) await nudgeTab(seat.tabId, myTabId).catch(() => {});
  try { await ensureAdapter(seat.tabId); } catch { /* still waking */ }
  if (turn) turn.nudged = Date.now();
}

async function reloadSeatTab(seat) {
  setStatus(seat, 'sending', { stallWhy: 'Reloading tab…' });
  await chrome.tabs.reload(seat.tabId);
  await waitForTabComplete(seat.tabId);
  for (let i = 0; i < 12; i++) {
    await sleep(1000);
    try { const r = await ensureAdapter(seat.tabId); if (r?.ready) return; } catch { /* keep waiting */ }
  }
  throw new Error('After reload the chat input did not appear (signed out?)');
}

/** Type, attach and send one prompt using short, timer-free steps in the tab. Returns the reply baseline. */
async function submitTo(seat, payload, turn) {
  const tab = seat.tabId;
  const step = (msg, ms = 8000) => tabMsg(tab, msg, ms);
  await ensureAdapter(tab);
  // wait for any in-progress generation to finish (up to the stall window)
  let snap = await step({ type: 'snapshot' });
  const t0 = Date.now();
  const busyLimit = tune('busyLimitMs', 60000);
  while (snap.generating) {
    if (turn.cmd) return null;
    if (Date.now() - t0 > STALL_MS()) stall(seat, turn, 'The chat is still writing an earlier reply.');
    if (Date.now() - t0 > busyLimit) {
      dlog(seat, 'send-abandoned', { reason: 'busy', waitedMs: Date.now() - t0 });
      throw new Error('The chat kept showing "generating" and never freed up, so this send was abandoned.');
    }
    await turnSleep(turn, 1000);
    snap = await step({ type: 'snapshot' });
  }
  if (!snap.ready) throw new Error('Chat input not found. Sign in to this tab or open a chat, then Retry.');
  if (payload.files?.length) {
    const a = await step({ type: 'attach', files: payload.files.map(fileOf) }, 60000);
    if (!a?.ok) system(`${seat.name}: files could not be attached (${a?.error || 'unknown'}). Sending text only.`, { private: true, kind: 'error' });
    await turnSleep(turn, 1500);
  }
  const typed = await step({ type: 'type', text: payload.text }, 20000);
  if (!typed?.ok) throw new Error(typed?.error || 'Could not type into the chat');
  // wait for the send button (uploads can keep it disabled for a while)
  const sendBy = Date.now() + (payload.files?.length ? 120000 : 12000);
  let sent = null;
  while (Date.now() < sendBy && !sent) {
    if (turn.cmd) return null;
    const r = await step({ type: 'send' });
    if (r?.ok) sent = r; else await turnSleep(turn, 400);
  }
  if (!sent) await step({ type: 'enter' });
  // confirm it went out: generation started, a reply appeared, or the composer emptied
  const confirmed = async (ms) => {
    const by = Date.now() + ms;
    while (Date.now() < by) {
      const s = await step({ type: 'snapshot' }).catch(() => null);
      if (s && (s.generating || s.count > typed.baseline.count || s.composerLen < 5)) return true;
      await turnSleep(turn, 300);
    }
    return false;
  };
  if (!(await confirmed(6000))) {
    await step({ type: 'enter' });
    if (!(await confirmed(5000))) throw new Error('The message was typed but never sent (send button not found or disabled).');
  }
  return typed.baseline;
}

/** Poll until the reply is complete. Returns {done, st} or {cmd}. Never gives up on its own. */
async function awaitReply(seat, baseline, turn, myEpoch) {
  const sentAt = Date.now();
  let lastText = null, stableSince = 0, lastProgress = Date.now(), sawGenerating = false, misses = 0;
  let pollMs = 900;
  for (;;) {
    await turnSleep(turn, pollMs);
    if (myEpoch !== epoch) return { cmd: 'skip' };
    const cmd = turn.cmd;
    if (cmd && cmd !== 'refresh' && cmd !== 'accept') return { cmd };
    if (cmd === 'refresh') { turn.cmd = null; setStatus(seat, rt[seat.id].partial ? 'speaking' : 'thinking', { stallWhy: null }); try { await wake(seat, turn); } catch (err) { stall(seat, turn, err.message); } }
    let st;
    try { st = await tabMsg(seat.tabId, { type: 'status' }, 6000); misses = 0; }
    catch (err) {
      misses++;
      if (misses === 3 || misses % 10 === 0) {
        const why = await diagnose(seat);
        stall(seat, turn, why || 'The tab is not responding.');
        if (!turn.nudged && M.settings.autoNudge !== false) await wake(seat, turn).catch(() => {});
        else await ensureAdapter(seat.tabId).catch(() => {});
      }
      pollMs = Math.min(5000, pollMs + 500);
      continue;
    }
    rt[seat.id].snap = { count: st.count, baselineCount: baseline.count, textLen: (st.text || '').length, generating: st.generating, visibility: st.visibility, hasComposer: st.hasComposer, stopShown: st.stopShown, sendShown: st.sendShown, at: new Date().toISOString() };
    const isNew = st.count > baseline.count || (!!st.text && st.text !== baseline.text);
    if (cmd === 'accept') {
      turn.cmd = null;
      if (isNew && st.text) return { done: true, st };
      toast(`${seat.name} hasn't written anything new yet`, true);
    }
    // "generating" with no new text counts as progress only up to 3x the stall window
    // (thinking models can be silent for minutes; a stuck spinner should still be flagged)
    if (st.generating) { sawGenerating = true; if (Date.now() - Math.max(stableSince, sentAt) < STALL_MS() * 3) lastProgress = Date.now(); }
    if (isNew && st.text !== lastText) {
      lastText = st.text; stableSince = Date.now(); lastProgress = Date.now();
      setStatus(seat, 'speaking', { partial: st.text, stallWhy: null });
      turn.stalledAt = null;
      pollMs = 900;
      continue;
    }
    // complete: new text, not generating, and stable (longer if we never saw a generating signal)
    const stableFor = sawGenerating ? 2000 : 5000;
    if (isNew && lastText && !st.generating && Date.now() - stableSince >= stableFor) return { done: true, st };
    // Fallback: some chat pages keep showing "generating" (a stop button left on screen) after the reply is
    // finished. If the reply text has not changed for FORCE_MS, take it and say so in the diagnostics.
    if (isNew && lastText && st.generating && Date.now() - stableSince >= FORCE_MS) {
      dlog(seat, 'reply-forced', { reason: 'text settled while the page still showed generating', settledMs: Date.now() - stableSince, words: countWords(st.text) });
      return { done: true, st, forced: true };
    }
    // stall detection: no visible progress for the stall window
    const quiet = Date.now() - lastProgress;
    if (quiet > STALL_MS()) {
      const why = (await diagnose(seat)) || (st.generating ? 'Still "generating" but nothing new for a long time.' : isNew && st.text ? 'Reply stopped mid-way.' : 'No reply yet.');
      stall(seat, turn, why);
      if (!turn.nudged && M.settings.autoNudge !== false) { await wake(seat, turn).catch(() => {}); lastProgress = Date.now(); }
      pollMs = 3000;
    }
    // Hard limit: past the reply time limit AND nothing has changed for a full stall window => give up.
    // A reply that is still actively growing is never cut off.
    const replyLimit = tune('replyLimitMs', (M.settings.timeoutSec || 300) * 1000);
    if (Date.now() - sentAt > replyLimit && Date.now() - Math.max(stableSince, sentAt) > Math.min(STALL_MS(), replyLimit)) {
      return { abandon: true, why: lastText ? 'The reply stopped part-way and never finished.' : 'No reply arrived within the time limit.' };
    }
  }
}

/** Send one prompt to one seat and return its raw reply ({text, images}) or null (skipped). */
async function exchange(seat, reason, ctx = {}) {
  const myEpoch = epoch;
  if (seat.removed) return null;
  let payload;
  if (reason === 'briefing') payload = { text: buildBriefing(M, seat), files: capFiles(M.docs.filter((d) => d.kind === 'file')) };
  else if (reason === 'summarize' || reason === 'pickup') payload = { text: ctx.prompt, files: [] };
  else if (reason === 'ballot') payload = buildBallot(M, seat, ctx.vote);
  else payload = buildDigest(M, seat, reason, ctx);
  const cursorAt = M.transcript.length;
  const turn = { id: store.uid('t'), cmd: null, reason, startedAt: Date.now() };
  rt[seat.id].turn = turn;
  rt[seat.id].lastTurn = { reason, ctx };
  setStatus(seat, reason === 'briefing' ? 'briefing' : 'sending', { partial: '', error: null, stallWhy: null });
  try {
    for (let attempt = 0; ; attempt++) {
      if (myEpoch !== epoch || turn.cmd === 'skip') return skipped(seat, turn);
      let baseline;
      try {
        if (turn.cmd === 'reload') { turn.cmd = null; await reloadSeatTab(seat); }
        if (turn.cmd === 'retry') turn.cmd = null;
        setStatus(seat, reason === 'briefing' ? 'briefing' : 'sending', { stallWhy: attempt ? `Resending (attempt ${attempt + 1})…` : null });
        baseline = await submitTo(seat, payload, turn);
        if (!baseline) continue; // a command arrived mid-send
      } catch (err) {
        // sending failed. Retry a few times with backoff; then give up and record why, so the meeting moves on
        // and the card offers Retry. (Previously this waited on the chair indefinitely.)
        turn.sendFailures = (turn.sendFailures || 0) + 1;
        stall(seat, turn, err.message);
        if (/closed/i.test(err.message)) setStatus(seat, 'stalled', { stallWhy: 'Tab closed. Use ⋯ → Reconnect, or Skip.' });
        if (turn.cmd === 'skip') return skipped(seat, turn);
        if (myEpoch !== epoch) return skipped(seat, turn);
        if (turn.sendFailures >= MAX_SEND_ATTEMPTS) {
          dlog(seat, 'turn-abandoned', { attempts: turn.sendFailures, reason: err.message.slice(0, 200) });
          setStatus(seat, 'error', { partial: '', stallWhy: null, error: `Gave up after ${turn.sendFailures} attempts: ${err.message}. Use Retry on this card.` });
          return null;
        }
        await turnSleep(turn, 3000 * turn.sendFailures);
        if (turn.cmd === 'refresh' || turn.cmd === 'accept') { turn.cmd = null; await wake(seat, turn).catch(() => {}); }
        continue;
      }
      if (!['summarize', 'pickup'].includes(reason)) seat.cursor = Math.max(seat.cursor || 0, cursorAt);
      save();
      setStatus(seat, reason === 'briefing' ? 'briefing' : 'thinking', { stallWhy: null });
      const res = await awaitReply(seat, baseline, turn, myEpoch);
      if (res.cmd === 'skip') return skipped(seat, turn);
      if (res.cmd === 'retry' || res.cmd === 'reload') continue;
      if (res.abandon) {
        dlog(seat, 'turn-abandoned', { reason: res.why, waitedMs: Date.now() - turn.startedAt });
        setStatus(seat, 'error', { partial: '', stallWhy: null, error: `${res.why} Use Retry, or Fetch latest reply if it finished late.` });
        return null;
      }
      const st = res.st;
      const images = [];
      for (const src of (st.images || []).slice(0, 2)) {
        const r = await tabMsg(seat.tabId, { type: 'fetchImage', src }, 20000).catch(() => null);
        if (r?.ok) images.push({ name: `${seat.name}-image-${images.length + 1}.${(r.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, type: r.type, size: r.size, dataUrl: r.dataUrl });
      }
      setStatus(seat, 'idle', { partial: '', stallWhy: null, error: null });
      if (reason === 'briefing') { seat.briefed = true; save(); } // briefed means it answered, not just that we sent
      dlog(seat, 'reply-complete', { words: countWords(st.text), images: images.length, reason });
      return { text: st.text, images };
    }
  } finally {
    if (rt[seat.id].turn === turn) rt[seat.id].turn = null;
    renderSeat(seat); renderLive(seat);
  }
}

function skipped(seat, turn) {
  setStatus(seat, 'idle', { partial: '', stallWhy: null });
  if (turn.cmd === 'skip' && !turn.quiet) system(`${seat.name}'s turn was skipped by the chair.`, { private: true });
  return null;
}

const fileOf = (f) => ({ name: f.name, type: f.type, dataUrl: f.dataUrl });

/** A seat takes a turn: prompt, post the reply, process its tools. Returns the posted message or null. */
function speak(seat, reason, ctx = {}) {
  const myEpoch = epoch;
  if (['idle', 'error'].includes(rt[seat.id].status)) setStatus(seat, 'queued');
  return enqueue(seat, async () => {
    if (myEpoch !== epoch) { if (rt[seat.id].status === 'queued') setStatus(seat, 'idle'); return null; }
    const r = await exchange(seat, reason, ctx);
    if (!r) return null;
    return postReply(seat, r, reason);
  });
}

function postReply(seat, r, reason) {
  const { tags, clean, isPass } = parseTags(r.text);
  rt[seat.id].hand = false;
  if (isPass && !r.images.length) {
    addMessage({ from: seat.id, kind: 'pass', text: '[[PASS]]', digestText: '(passes)', private: true });
    return null;
  }
  const msg = addMessage({ from: seat.id, kind: reason === 'briefing' ? 'ack' : 'msg', text: clean || r.text, raw: r.text, tags, attachments: r.images });
  if (reason !== 'briefing') seat.turns = (seat.turns || 0) + 1;
  // Circuit breaker: the same reply twice in a row means the seat is looping. Stop the chain it would start.
  if (reason !== 'briefing') {
    const sig = (msg.text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    seat.repeats = sig && sig === seat.lastReplySig ? (seat.repeats || 0) + 1 : 0;
    seat.lastReplySig = sig;
    if (seat.repeats >= 1) {
      msg.repeat = true;
      dlog(seat, 'loop-breaker', { repeats: seat.repeats + 1 });
      system(`${seat.name} repeated its previous reply, so the back-and-forth was stopped. The chair has the floor.`, { private: true, kind: 'error' });
    }
  }
  if (r.images?.length && reason !== 'briefing') { flashTool('board'); if (toolTab === 'board') renderTools(); }
  const words = countWords(msg.text);
  if (reason !== 'briefing' && words > SUMMARY_THRESHOLD) { msg.long = true; save(); queueSummary(msg); }
  let hasAsset = false;
  for (const t of tags) {
    if (t.type === 'BOARD' && seat.facilitator && t.value) {
      M.board = t.value.length > 4000 ? t.value.slice(0, 4000) + ' […trimmed]' : t.value; save(); // a runaway board would bloat every prompt
      if (toolTab === 'board') renderTools();
      flashTool('board');
    }
    if (t.type === 'ASSET' && t.value) { hasAsset = true; logAsset(seat, msg, t.value); }
    if (t.type === 'PROPOSE' && t.value) addListItem(collectingList(), t.value, seat.id);
    if (t.type === 'ACTION' && t.value) {
      const who = mentionsIn(t.value).ids[0] || null;
      addListItem(actionList(), t.value.replace(/^@\S+\s*[—–-]\s*/, '').trim() || t.value, seat.id, who);
    }
    if (t.type === 'HAND') { rt[seat.id].hand = true; rt[seat.id].handTopic = clean.slice(0, 120); renderSeat(seat); }
  }
  // long reports are logged as assets even when the facilitator didn't tag them
  if (!hasAsset && reason !== 'briefing' && words > SUMMARY_THRESHOLD * 3) {
    logAsset(seat, msg, msg.text.split('\n').find((l) => l.trim())?.replace(/^[#>*\s-]+/, '').slice(0, 80) || 'Untitled');
  }
  save();
  return msg;
}

/* ---- Summaries for long replies ---- */
function excerpt(text, n = SUMMARY_THRESHOLD) {
  const w = (text || '').split(/\s+/).filter(Boolean);
  return w.slice(0, n).join(' ');
}

/** Local fallback when no facilitator is available: first three sentences as bullets. */
function localSummary(text) {
  const sentences = (text || '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+/g) || [excerpt(text)];
  return sentences.slice(0, 3).map((x) => `- ${x.trim()}`).join('\n');
}

function queueSummary(msg) {
  const author = nameOf(msg.from);
  const fac = M.seats.find((x) => x.facilitator && !x.removed && rt[x.id]?.status !== 'offline');
  const finish = (summary, by) => { msg.summary = summary; msg.summaryBy = by; save(); refreshMsg(msg); };
  if (!fac) return finish(localSummary(msg.text), 'auto');
  enqueue(fac, () => exchange(fac, 'summarize', { prompt: buildSummaryPrompt(M, msg, author) }))
    .then((r) => finish(r?.text ? parseTags(r.text).clean : localSummary(msg.text), r?.text ? fac.name : 'auto'))
    .catch(() => finish(localSummary(msg.text), 'auto'));
}

function refreshMsg(msg) {
  const el = document.querySelector(`#feed [data-id="${msg.id}"]`);
  if (!el) return;
  const idx = M.transcript.indexOf(msg);
  el.outerHTML = messageHtml(msg, M.transcript[idx - 1]);
}

/** Asset log: documents and long deliverables, kept with the meeting and exported in the minutes. */
function logAsset(seat, msg, title) {
  M.assets = M.assets || [];
  if (M.assets.some((a) => a.from === seat.id && a.title === title)) return;
  M.assets.push({ id: store.uid('f'), from: seat.id, title, words: countWords(msg.text), msgId: msg.id, ts: Date.now() });
  save();
  flashTool('materials');
}

async function runGroup(seats, reason, how, ctx = {}) {
  const order = seats.map((s) => s.name).join(' → ');
  const replies = [];
  if (how === 'seq') {
    for (const s of seats) { const m = await speak(s, reason, { ...ctx, order }); if (m) replies.push(m); }
  } else {
    replies.push(...(await Promise.all(seats.map((s) => speak(s, reason, ctx)))).filter(Boolean));
  }
  await followMentions(replies);
  return replies;
}

async function followMentions(msgs) {
  const myEpoch = epoch;
  const queue = [...msgs];
  while (queue.length && crossCount < (M.settings.crossCap ?? 3) && myEpoch === epoch) {
    const m = queue.shift();
    if (m.repeat) continue; // a looping reply does not get to call on anyone
    const { ids } = mentionsIn(m.text);
    const idx = M.transcript.indexOf(m);
    for (const id of ids) {
      if (id === m.from || crossCount >= M.settings.crossCap) continue;
      const target = seatById(id);
      if (!target || target.muted || target.removed) continue;
      // already answered since that message? skip
      if (M.transcript.slice(idx + 1).some((x) => x.from === id && x.kind === 'msg')) continue;
      crossCount++;
      const r = await speak(target, 'mention', { by: seatLabel(seatById(m.from)) });
      if (r) queue.push(r);
    }
  }
}

async function chairSays(text, files, target) {
  const msg = addMessage({ from: 'chair', kind: 'msg', text, attachments: files });
  crossCount = 0;
  const men = mentionsIn(text);
  let mode = target;
  if (target === 'auto') mode = men.ids.length ? 'mention' : men.all && M.settings.floor === 'chair' ? 'open' : M.settings.floor;
  msg.to = mode === 'mention' ? men.ids : null;
  save();
  if (mode === 'record') return;
  if (mode === 'chair') { toast('Recognized-only floor: @mention someone or press "Give floor" to call a speaker.'); return; }
  if (mode === 'mention') {
    const seats = men.ids.map(seatById).filter((s) => !s.removed);
    return runGroup(seats, 'floor', M.settings.floor === 'round' && seats.length > 1 ? 'seq' : 'par');
  }
  return runGroup(activeSeats(), mode === 'open' ? 'open' : 'round', mode === 'open' ? 'par' : 'seq');
}

function pauseAll() {
  epoch++;
  stopReading();
  M.seats.forEach((s) => {
    const t = rt[s.id].turn; if (t) { t.cmd = 'skip'; t.quiet = true; t.wake?.(); }
    if (!['offline'].includes(rt[s.id].status)) setStatus(s, 'idle', { partial: '', stallWhy: null });
    rt[s.id].chain = Promise.resolve();
  });
  toast('Paused. Replies still being written in the tabs will not be posted (use "Fetch latest reply" to pull one in).');
}

/** Manual refresh of one attendee. During a turn it wakes the tab and re-checks; otherwise it reconnects and resets state. */
async function refreshSeat(seat) {
  if (seatCommand(seat, 'refresh')) { toast(`Refreshing ${seat.name}…`); return; }
  setStatus(seat, 'sending', { stallWhy: 'Checking tab…', partial: '' });
  const why = await diagnose(seat);
  if (why && /closed|navigated/.test(why)) { setStatus(seat, 'offline', { error: why }); return toast(`${seat.name}: ${why}`, true); }
  try {
    await wake(seat);
    const r = await ensureAdapter(seat.tabId);
    if (!r?.ready) throw new Error('Chat input not found (signed out?)');
    rt[seat.id].chain = Promise.resolve();
    setStatus(seat, 'idle', { error: null, stallWhy: null });
    toast(`${seat.name} is connected and ready`);
  } catch (err) { setStatus(seat, 'error', { error: err.message, stallWhy: null }); }
}

function manualReload(seat) {
  reloadSeatTab(seat).then(() => setStatus(seat, 'idle', { stallWhy: null, error: null })).catch((err) => setStatus(seat, 'error', { error: err.message, stallWhy: null }));
}

/** Re-run this seat's last turn after an error (when no turn is open). */
function retryLast(seat) {
  if (seatCommand(seat, 'retry')) return;
  const last = rt[seat.id].lastTurn;
  if (!last || last.reason === 'ballot') return toast('Nothing to retry. Use Floor to give them a new turn.', true);
  rt[seat.id].chain = Promise.resolve();
  speak(seat, last.reason, last.ctx).then((m) => m && followMentions([m]));
}

async function fetchLatest(seat) {
  if (seatCommand(seat, 'accept')) return;
  try {
    await ensureAdapter(seat.tabId);
    const st = await tabMsg(seat.tabId, { type: 'status' }, 6000);
    if (!st.text) return toast('No reply found in that tab', true);
    postReply(seat, { text: st.text, images: [] }, 'floor');
    setStatus(seat, 'idle', { error: null });
  } catch (err) { toast(err.message, true); }
}

/* ================= Convening ================= */
async function prepareSeat(seat) {
  try {
    await chrome.tabs.get(seat.tabId);
  } catch {
    setStatus(seat, 'offline', { error: 'Tab closed' });
    return false;
  }
  chrome.tabs.update(seat.tabId, { autoDiscardable: false }).catch(() => {});
  if (seat.freshChat && !seat.briefed) {
    setStatus(seat, 'briefing', { partial: '' });
    await chrome.tabs.update(seat.tabId, { url: agentOf(seat.site).newChatUrl });
    await waitForTabComplete(seat.tabId);
    await sleep(2500);
  }
  for (let i = 0; i < 5; i++) {
    try { const r = await ensureAdapter(seat.tabId); if (r?.ready) return true; } catch { /* retry */ }
    await sleep(1500);
  }
  setStatus(seat, 'error', { error: 'Chat input not found. Sign in to this tab, then Re-brief.' });
  return false;
}

async function convene() {
  M.status = 'in-session';
  M.convenedAt = M.convenedAt || Date.now();
  history.replaceState(null, '', `meeting.html?id=${M.id}`);
  system(`${style().name} convened by ${M.chair.name}, ${M.chair.title}. Briefing ${M.seats.length} participant${M.seats.length === 1 ? '' : 's'}…`, { private: true });
  save(true);
  for (let i = 0; i < M.seats.length; i++) {
    const seat = M.seats[i];
    if (seat.removed) continue;
    $('#activity').textContent = `Briefing ${seat.name} (${i + 1} of ${M.seats.length})…`;
    await briefSeat(seat);
  }
  const present = M.seats.filter((s) => s.briefed).length;
  system(`The meeting is called to order. ${present} of ${M.seats.length} present. The chair has the floor.`);
  renderActivity();
}

/* ================= Lists ================= */
function collectingList() {
  let l = M.lists.find((x) => x.collecting);
  if (!l) { l = M.lists.find((x) => !x.isActions) || newList('Proposals'); l.collecting = true; }
  return l;
}
function actionList() { return M.lists.find((x) => x.isActions) || newList('Action items', { isActions: true }); }
function newList(name, extra = {}) {
  const l = { id: store.uid('l'), name, items: [], collecting: false, ...extra };
  M.lists.push(l); save(); renderTools();
  return l;
}
function addListItem(list, text, by = 'chair', assignee = null) {
  if (list.items.some((i) => i.text.toLowerCase() === text.toLowerCase())) return;
  list.items.push({ id: store.uid('i'), text, by, assignee, done: false });
  save(); renderTools(); flashTool('lists');
}
function shareList(list) {
  const lines = list.items.map((it, i) => `${i + 1}. ${it.done ? '✓ ' : ''}${it.text}${it.assignee ? ` (owner: ${nameOf(it.assignee)})` : ''}`).join('\n');
  system(`📋 ${list.name}\n${lines || '(empty)'}`, { kind: 'list' });
}
async function dispatchAssignments(list) {
  const by = {};
  list.items.filter((i) => i.assignee && !i.done && i.assignee !== 'chair').forEach((i) => (by[i.assignee] ||= []).push(i.text));
  const ids = Object.keys(by);
  if (!ids.length) return toast('Assign owners to items first', true);
  system(`The chair dispatched assignments from "${list.name}": ${ids.map((id) => `${nameOf(id)} (${by[id].length})`).join(', ')}.`);
  crossCount = 0;
  await Promise.all(ids.map((id) => speak(seatById(id), 'assign', { extra: `Your assignments:\n${by[id].map((t, i) => `${i + 1}. ${t}`).join('\n')}` })));
}

/* ================= Votes ================= */
async function runVote(vote) {
  M.votes.push(vote);
  vote.status = 'open';
  vote.received = [];
  vote.ballots = [];
  crossCount = 0;
  addMessage({ from: 'system', kind: 'vote', voteId: vote.id, text: `🗳 The chair opened a ${vote.visibility === 'secret' ? 'secret' : vote.visibility === 'roll' ? 'roll-call' : 'open'} vote: "${vote.question}". Options: ${vote.options.map((o, i) => `${i + 1}. ${o}`).join('; ')}.` });
  renderTools();
  const voters = activeSeats();
  vote.expected = voters.length + (vote.chairVotes ? 1 : 0);
  const cast = async (seat) => {
    const r = await enqueue(seat, () => exchange(seat, 'ballot', { vote }));
    if (vote.status !== 'open') return;
    const { tags, clean } = parseTags(r?.text || '');
    const vt = tags.find((t) => t.type === 'VOTE');
    const choice = vt ? parseBallot(vt.value, vote) : null;
    vote.received.push(seat.id);
    if (vote.visibility === 'secret') vote.ballots.push({ choice });
    else vote.ballots.push({ seatId: seat.id, choice, reason: clean });
    if (vote.visibility === 'roll') addMessage({ from: seat.id, kind: 'ballot', voteId: vote.id, text: `${clean}\n\n**Votes:** ${choiceText(vote, choice)}` });
    save(); refreshVote(vote);
  };
  if (vote.visibility === 'roll') { for (const s of voters) await cast(s); }
  else await Promise.all(voters.map(cast));
  maybeClose(vote);
}

function choiceText(vote, choice) {
  if (!choice) return 'spoiled / abstained';
  if (vote.method === 'ranked') return choice.map((i) => vote.options[i]).join(' > ');
  return choice.map((i) => vote.options[i]).join(', ');
}

function chairBallot(vote, choice) {
  if (vote.status !== 'open' || vote.received.includes('chair')) return;
  vote.received.push('chair');
  if (vote.visibility === 'secret') vote.ballots.push({ choice });
  else vote.ballots.push({ seatId: 'chair', choice, reason: '' });
  if (vote.visibility === 'roll') addMessage({ from: 'chair', kind: 'ballot', voteId: vote.id, text: `**Votes:** ${choiceText(vote, choice)}` });
  save(); refreshVote(vote); maybeClose(vote);
}

function maybeClose(vote) { if (vote.status === 'open' && vote.received.length >= vote.expected) closeVote(vote); }

function closeVote(vote) {
  if (vote.status !== 'open') return;
  vote.status = 'closed';
  if (vote.visibility === 'secret') vote.ballots.sort(() => Math.random() - 0.5);
  vote.result = tally(vote);
  if (vote.visibility === 'open') {
    vote.ballots.filter((b) => b.seatId && b.seatId !== 'chair').forEach((b) => addMessage({ from: b.seatId, kind: 'ballot', voteId: vote.id, text: `${b.reason}\n\n**Votes:** ${choiceText(vote, b.choice)}` }));
  }
  addMessage({ from: 'system', kind: 'vote-result', voteId: vote.id, text: resultText(vote) });
  save(); refreshVote(vote); renderTools();
}

function castingVote(vote, idx) {
  vote.casting = idx;
  vote.result.leaders = [idx];
  vote.result.tie = false;
  system(`The chair casts the deciding vote: "${vote.options[idx]}" carries.`, { kind: 'vote-result', voteId: vote.id });
  save(); refreshVote(vote);
}

/* ================= Rendering: header & roster ================= */
const BUSY = ['sending', 'thinking', 'speaking', 'briefing', 'queued', 'stalled'];
const STATUS_LABEL = { stalled: 'Stalled', idle: 'Listening', queued: 'Waiting to speak', sending: 'Receiving digest…', thinking: 'Thinking…', speaking: 'Speaking…', briefing: 'Being briefed…', error: 'Needs attention', offline: 'Tab closed' };

function renderHeader() {
  const s = style();
  $('#mTitle').textContent = M.title;
  $('#mStyle').innerHTML = `${s.icon} ${e(s.name)} <span class="muted">· ${e(M.chair.name)}, ${e(M.chair.title)}</span>`;
  document.title = `${M.title} · Conclave`;
  $$('#floorSeg button').forEach((b) => b.classList.toggle('on', b.dataset.floor === M.settings.floor));
  $('#crossCap').value = M.settings.crossCap;
}

function seatAvatar(seat, size = '') {
  const site = agentOf(seat.site);
  return `<span class="av ${size}" style="--c:${seat.color}">${e(seat.name[0]?.toUpperCase() || '?')}${thumbHtml(seat)}<i class="site-mini" style="background:${site?.color}" title="${site?.name}">${site?.glyph}</i></span>`;
}

function renderRoster() {
  $('#chairCard').innerHTML = `<span class="av chair-av">${e(M.chair.name[0]?.toUpperCase() || 'C')}</span><div class="grow"><b>${e(M.chair.name)}</b><small>${e(M.chair.title)} · you</small></div><span class="gavel" title="You chair this meeting">⚖</span>`;
  $('#roster').innerHTML = M.seats.filter((s) => !s.removed).map((s) => `<div class="seat" data-seat="${s.id}"></div>`).join('');
  M.seats.forEach(renderSeat);
}

function elapsed(seat) {
  const t = rt[seat.id]?.turn; if (!t) return '';
  const sec = Math.floor((Date.now() - t.startedAt) / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function recoveryButtons(seat, compact) {
  const r = rt[seat.id] || {};
  const inTurn = !!r.turn;
  return `<div class="recover ${compact ? 'compact' : ''}" data-seat="${seat.id}">
    <button class="btn sm" data-rc="refresh" title="Wake the tab, reconnect, and check for a finished reply">↻ Refresh</button>
    ${inTurn && r.partial ? '<button class="btn sm" data-rc="accept" title="Post what it has written so far">✓ Use reply so far</button>' : ''}
    ${inTurn || r.lastTurn ? '<button class="btn sm" data-rc="retry" title="Send the same prompt again">⟲ Retry</button>' : ''}
    ${inTurn ? '<button class="btn sm" data-rc="reload" title="Reload the tab (same conversation) and resend">⟳ Reload tab</button>' : ''}
    ${inTurn ? '<button class="btn sm" data-rc="skip" title="Abandon this turn and move on">⏭ Skip</button>' : ''}
  </div>`;
}

function renderSeat(seat) {
  const el = $(`.seat[data-seat="${seat.id}"]`);
  if (!el) return;
  const r = rt[seat.id] || {};
  const busy = BUSY.includes(r.status);
  const trouble = r.status === 'stalled' || r.status === 'error';
  el.className = `seat st-${r.status} ${seat.muted ? 'muted-seat' : ''}`;
  const label = r.status === 'error' ? (r.error || STATUS_LABEL.error) : r.status === 'stalled' ? `Stalled: ${r.stallWhy || 'no progress'}` : r.stallWhy && busy ? r.stallWhy : STATUS_LABEL[r.status] || '';
  el.innerHTML = `
    <div class="seat-row">
      ${seatAvatar(seat)}
      <div class="grow">
        <div class="nm"><b>${e(seat.name)}</b>${r.hand ? '<span class="hand" title="Requests the floor">✋</span>' : ''}${seat.muted ? '<span class="badge">muted</span>' : ''}${r.turn ? `<span class="el" title="Time on this turn">${elapsed(seat)}</span>` : ''}</div>
        <small class="rl">${e(seat.role)}</small>
        <small class="stl">${busy && r.status !== 'stalled' ? '<span class="dots"><i></i><i></i><i></i></span>' : '<span class="dot"></span>'}<span class="stx">${e(label.slice(0, 140))}</span></small>
      </div>
      <div class="seat-acts">
        <button class="btn ghost sm" data-act="refresh" title="Refresh ${e(seat.name)}: wake the tab, reconnect, re-check">↻</button>
        <button class="btn sm" data-act="floor" ${busy || r.status === 'offline' ? 'disabled' : ''} title="Give ${e(seat.name)} the floor">Floor</button>
        <button class="btn ghost sm" data-act="menu" title="More" aria-haspopup="true">⋯</button>
      </div>
    </div>
    ${trouble ? recoveryButtons(seat) : ''}`;
  el.title = r.hand && r.handTopic ? `✋ ${r.handTopic}` : `${seat.name}, ${seat.role}${seat.specialization ? `: ${seat.specialization}` : ''}`;
}

function renderActivity() {
  const busy = M.seats.filter((s) => ['sending', 'thinking', 'speaking', 'briefing'].includes(rt[s.id]?.status));
  const stalled = M.seats.filter((s) => rt[s.id]?.status === 'stalled');
  $('#activity').innerHTML = busy.length ? `<span class="dots"><i></i><i></i><i></i></span> ${busy.map((s) => e(s.name)).join(', ')} ${busy.length === 1 ? 'is' : 'are'} ${busy.some((s) => rt[s.id].status === 'speaking') ? 'speaking' : 'thinking'}…` : '';
  if (stalled.length) $('#activity').innerHTML += `<span class="stall-note">⚠ ${stalled.map((s) => e(s.name)).join(', ')} stalled: use ↻ Refresh, Retry or Skip on their card</span>`;
  $('#pauseBtn').disabled = !M.seats.some((s) => BUSY.includes(rt[s.id]?.status));
}

/* ================= Rendering: feed ================= */
function attachmentsHtml(atts = []) {
  if (!atts.length) return '';
  return `<div class="atts">${atts.map((a) => a.type?.startsWith('image/') && a.dataUrl
    ? `<a class="att-img" href="${a.dataUrl}" download="${e(a.name)}" title="${e(a.name)}"><img src="${a.dataUrl}" alt="${e(a.name)}"></a>`
    : `<a class="att" ${a.dataUrl ? `href="${a.dataUrl}" download="${e(a.name)}"` : ''}><span>⎙</span>${e(a.name)}</a>`).join('')}</div>`;
}

function tagChips(tags = []) {
  const chips = tags.filter((t) => ['PROPOSE', 'ACTION', 'MOTION', 'HAND', 'ASSET'].includes(t.type)).map((t) => {
    if (t.type === 'ASSET') return `<span class="tchip asset">📎 Asset: ${e(t.value.slice(0, 80))}</span>`;
    if (t.type === 'PROPOSE') return `<span class="tchip prop">＋ Added to list: ${e(t.value.slice(0, 80))}</span>`;
    if (t.type === 'ACTION') return `<span class="tchip act">☐ Action: ${e(t.value.slice(0, 80))}</span>`;
    if (t.type === 'MOTION') return `<span class="tchip mot">⚑ Motion: ${e(t.value.slice(0, 100))} <button class="link" data-motion="${e(t.value)}">Put to vote</button></span>`;
    return `<span class="tchip hand">✋ Requests the floor</span>`;
  });
  return chips.length ? `<div class="tchips">${chips.join('')}</div>` : '';
}

function messageHtml(m, prev) {
  const time = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (m.kind === 'pass') {
    const s = seatById(m.from);
    return `<div class="sys pass" data-id="${m.id}">${e(s?.name || '?')} passes</div>`;
  }
  if (m.from === 'system') {
    if (m.kind === 'vote') return `<div class="vote-wrap" data-id="${m.id}" data-vote="${m.voteId}">${voteCardHtml(M.votes.find((v) => v.id === m.voteId))}</div>`;
    if (m.kind === 'list') return `<div class="sys list-sys" data-id="${m.id}"><div class="md">${renderMarkdown(m.text)}</div>${attachmentsHtml(m.attachments)}</div>`;
    return `<div class="sys ${m.kind === 'error' ? 'err' : ''} ${m.kind === 'vote-result' ? 'res' : ''}" data-id="${m.id}">${m.kind === 'vote-result' ? '🗳 ' : ''}${e(m.text)}${attachmentsHtml(m.attachments)}</div>`;
  }
  const isChair = m.from === 'chair';
  const seat = !isChair && seatById(m.from);
  const cont = prev && prev.from === m.from && prev.kind !== 'system' && m.ts - prev.ts < 4 * 60000 && m.kind === prev.kind;
  const av = isChair ? `<span class="av chair-av">${e(M.chair.name[0]?.toUpperCase() || 'C')}</span>` : seatAvatar(seat || { name: '?', color: '#888' });
  const to = m.to?.length ? `<span class="to">→ ${m.to.map((id) => '@' + e(nameOf(id))).join(' ')}</span>` : '';
  const kindBadge = m.kind === 'ack' ? '<span class="badge">roll call</span>' : m.kind === 'ballot' ? '<span class="badge">ballot</span>' : '';
  return `<div class="msg ${isChair ? 'chair' : ''} ${cont ? 'cont' : ''} k-${m.kind}" data-id="${m.id}" style="--c:${seat?.color || 'var(--accent)'}">
    <div class="gutter">${cont ? `<span class="t2">${time}</span>` : av}</div>
    <div class="mbody">
      ${cont ? '' : `<div class="mhead"><b>${e(nameOf(m.from))}</b><span class="role">${e(isChair ? M.chair.title : seat?.role || '')}</span>${kindBadge}${to}<span class="time">${time}</span></div>`}
      ${bodyHtml(m)}
      ${tagChips(m.tags)}
      ${attachmentsHtml(m.attachments)}
    </div>
    <div class="mact">
      ${!isChair ? `<button class="btn ghost sm" data-reply="${m.from}" title="Reply to ${e(nameOf(m.from))}">↩ Reply</button>` : ''}
      <button class="btn ghost sm" data-additem="${m.id}" title="Add this message to a list">＋ List</button>
      <button class="btn ghost sm" data-read="${m.id}" title="Read aloud">🔊</button>
      <button class="btn ghost sm" data-copy="${m.id}" title="Copy text">⧉</button>
    </div>
  </div>`;
}

function bodyHtml(m) {
  if (reader.msgId === m.id && reader.tokens) return wordsHtml(reader.tokens);
  const full = renderMarkdown(m.text, allNames());
  if (!m.long) return `<div class="md">${full}</div>`;
  const words = countWords(m.text);
  const summary = m.summary
    ? `<div class="kp">Key points <span class="muted">${m.summaryBy && m.summaryBy !== 'auto' ? `by ${e(m.summaryBy)}` : 'auto'}</span></div><div class="md summary">${renderMarkdown(m.summary, allNames())}</div>`
    : `<div class="md summary muted">${e(excerpt(m.text))}… <span class="muted">(summarising)</span></div>`;
  return `${m.expanded ? `<div class="md">${full}</div>` : summary}
    <button class="link more" data-more="${m.id}">${m.expanded ? 'Hide full reply' : `More · full reply, ${words} words`}</button>`;
}

function renderFeed() {
  const feed = $('#feed');
  feed.innerHTML = `<div class="feed-intro">${introHtml()}</div>` + M.transcript.map((m, i) => messageHtml(m, M.transcript[i - 1])).join('');
  M.seats.forEach(renderLive);
  scrollFeed(true);
}

function introHtml() {
  const s = style();
  return `<div class="intro-ic">${s.icon}</div><h2>${e(M.title)}</h2><p>${e(s.name)}: ${e(s.tagline)}</p>
    ${M.objective ? `<p class="muted">Objective: ${e(M.objective)}</p>` : ''}
    <div class="intro-seats">${M.seats.map((x) => `<span class="intro-seat">${seatAvatar(x, 'sm')}${e(x.name)} <small>${e(x.role)}</small></span>`).join('')}</div>`;
}

function appendMessage(m) {
  if (tilesOn) queueMicrotask(renderTiles);
  const feed = $('#feed');
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 160;
  const prev = M.transcript[M.transcript.indexOf(m) - 1];
  const live = $('#feed .live');
  const html = messageHtml(m, prev);
  if (live) live.insertAdjacentHTML('beforebegin', html); else feed.insertAdjacentHTML('beforeend', html);
  if (nearBottom || m.from === 'chair') scrollFeed();
}

function renderLive(seat) {
  updateSpeakerCard();
  const r = rt[seat.id] || {};
  let el = $(`#feed .live[data-seat="${seat.id}"]`);
  const show = ['thinking', 'speaking', 'briefing', 'sending', 'stalled'].includes(r.status);
  if (!show) { el?.remove(); return; }
  const feed = $('#feed');
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 160;
  if (!el) {
    el = document.createElement('div');
    el.className = 'msg live';
    el.dataset.seat = seat.id;
    el.style.setProperty('--c', seat.color);
    feed.appendChild(el);
  }
  const label = r.status === 'stalled' ? 'has stalled' : r.status === 'briefing' ? 'reading the briefing' : r.status === 'sending' ? 'receiving the digest' : r.status === 'thinking' ? 'is thinking' : 'is speaking';
  el.classList.toggle('stalled', r.status === 'stalled');
  el.innerHTML = `<div class="gutter">${seatAvatar(seat)}</div><div class="mbody"><div class="mhead"><b>${e(seat.name)}</b><span class="role">${e(seat.role)}</span><span class="time live-l">${r.status === 'stalled' ? '⚠' : '<span class="dots"><i></i><i></i><i></i></span>'} ${label} · <span class="el">${elapsed(seat)}</span></span></div>
    ${r.partial ? `<div class="md streaming">${renderMarkdown(parseTags(r.partial).clean || r.partial, allNames())}${r.status === 'stalled' ? '' : '<span class="caret"></span>'}</div>` : ''}
    ${r.status === 'stalled' ? `<div class="stall-bar"><span>${e(r.stallWhy || 'No progress.')}</span>${recoveryButtons(seat, true)}</div>` : ''}</div>`;
  if (nearBottom) scrollFeed();
}

function scrollFeed(instant) { const f = $('#feed'); f.scrollTo({ top: f.scrollHeight, behavior: instant ? 'auto' : 'smooth' }); }

/* ================= Votes UI ================= */
function voteCardHtml(v) {
  if (!v) return '';
  const visLabel = { secret: 'Secret ballot', roll: 'Roll call', open: 'Open vote' }[v.visibility];
  const methodLabel = { single: 'One choice', approval: 'Approval (any number)', ranked: 'Ranked (Borda)' }[v.method];
  const res = v.result;
  const max = res ? Math.max(1, ...res.scores) : 1;
  const chairDone = v.received?.includes('chair');
  const opts = v.options.map((o, i) => {
    const pct = res ? Math.round((res.scores[i] / max) * 100) : 0;
    const win = res && res.leaders.includes(i);
    const voters = res && v.visibility !== 'secret' ? v.ballots.filter((b) => b.choice?.includes(i) && (v.method !== 'ranked' || b.choice[0] === i)).map((b) => nameOf(b.seatId)) : [];
    return `<div class="vopt ${win ? 'win' : ''}">
      ${res ? `<div class="vbar" style="width:${pct}%"></div>` : ''}
      <span class="vnum">${i + 1}</span><span class="vtxt">${e(o)}</span>
      ${res ? `<span class="vscore">${res.scores[i]}${v.method === 'ranked' ? ' pts' : ''}</span>` : ''}
      ${voters.length ? `<span class="vwho">${voters.map(e).join(', ')}</span>` : ''}
      ${v.status === 'open' && v.chairVotes && !chairDone && v.method !== 'ranked' ? `<button class="btn sm" data-cvote="${v.id}" data-opt="${i}">${v.method === 'approval' ? 'Approve' : 'Vote'}</button>` : ''}
      ${res && res.tie && res.leaders.includes(i) && v.casting == null ? `<button class="btn sm primary" data-cast="${v.id}" data-opt="${i}">Casting vote</button>` : ''}
    </div>`;
  }).join('');
  const rankUI = v.status === 'open' && v.chairVotes && !chairDone && v.method === 'ranked'
    ? `<div class="row vrank"><input type="text" placeholder="Your ranking, e.g. 2 > 1 > 3" data-rankin="${v.id}"><button class="btn sm" data-rank="${v.id}">Cast</button></div>` : '';
  const approveUI = v.status === 'open' && v.chairVotes && !chairDone && v.method === 'approval' && (v.chairPicks || []).length
    ? `<div class="row"><span class="muted">Approving: ${(v.chairPicks || []).map((i) => i + 1).join(', ')}</span><button class="btn sm primary" data-approve="${v.id}">Submit approvals</button></div>` : '';
  return `<div class="vote-card ${v.status}">
    <div class="vhead"><span class="vic">🗳</span><div class="grow"><b>${e(v.question)}</b><small>${visLabel} · ${methodLabel}</small></div>
      <span class="badge ${v.status === 'open' ? 'live-b' : ''}">${v.status === 'open' ? `${v.received?.length || 0}/${v.expected} voted` : 'Closed'}</span></div>
    <div class="vopts">${opts}</div>${rankUI}${approveUI}
    ${v.status === 'open' ? `<div class="row end"><button class="btn sm" data-close="${v.id}">Close vote now</button></div>` : ''}
  </div>`;
}

function refreshVote(v) {
  $$(`[data-vote="${v.id}"]`).forEach((el) => { el.innerHTML = voteCardHtml(v); });
  renderTools();
}

/* ================= Tools panel ================= */
let toolTab = 'agenda';
function flashTool(id) { const b = $(`.ttab[data-t="${id}"]`); if (b && toolTab !== id) { b.classList.add('ping'); setTimeout(() => b.classList.remove('ping'), 1500); } }

function renderTools() {
  $$('.ttab').forEach((b) => b.classList.toggle('active', b.dataset.t === toolTab));
  $('.ttab[data-t="lists"] .cnt').textContent = M.lists.reduce((n, l) => n + l.items.length, 0) || '';
  $('.ttab[data-t="votes"] .cnt').textContent = M.votes.filter((v) => v.status === 'open').length || '';
  const p = $('#toolPane');
  if (toolTab === 'agenda') p.innerHTML = agendaHtml();
  if (toolTab === 'lists') p.innerHTML = listsHtml();
  if (toolTab === 'votes') p.innerHTML = votesHtml();
  if (toolTab === 'materials') p.innerHTML = materialsHtml();
  if (toolTab === 'board') p.innerHTML = boardHtml();
}

function agendaHtml() {
  const cur = M.agenda.find((a) => !a.done);
  return `<div class="tsec"><div class="tsec-h"><b>Agenda</b><button class="btn sm primary" id="nextItem" ${M.agenda.length ? '' : 'disabled'}>${cur ? (M.agenda.some((a) => a.current) ? 'Next item →' : 'Open item 1 →') : 'Done'}</button></div>
    <ol class="agenda">${M.agenda.map((a) => `<li class="${a.done ? 'done' : ''} ${a.current ? 'cur' : ''}"><label><input type="checkbox" data-ag="${a.id}" ${a.done ? 'checked' : ''}> ${e(a.text)}</label></li>`).join('') || '<li class="muted">No agenda items</li>'}</ol>
    <div class="row"><input type="text" id="agIn" placeholder="Add agenda item"><button class="btn sm" id="agAdd">Add</button></div></div>
    <div class="tsec"><div class="tsec-h"><b>Moderation</b></div>
      <div class="mod-grid">
        <button class="btn sm" id="callHands" title="Ask everyone whether they wish to speak">✋ Call for hands</button>
        <button class="btn sm" id="debateBtn" title="Let the AIs debate each other for a few turns">⚔ Open debate</button>
        <button class="btn sm" id="summaryBtn" title="Ask one participant for a summary">✎ Request summary</button>
        <button class="btn sm" id="rebriefAll" title="Resend each participant its briefing">↻ Re-brief all</button>
      </div>
      <label class="field" style="margin-top:8px"><span>Debate turns</span><input type="number" id="debateN" min="1" max="20" value="${M.settings.debateTurns || M.seats.length * 2}"></label>
    </div>`;
}

function assigneeSelect(it) {
  return `<select class="assn" data-assign="${it.id}" title="Owner"><option value="">Owner…</option><option value="chair" ${it.assignee === 'chair' ? 'selected' : ''}>${e(M.chair.name)} (you)</option>${M.seats.filter((s) => !s.removed).map((s) => `<option value="${s.id}" ${it.assignee === s.id ? 'selected' : ''}>${e(s.name)}</option>`).join('')}</select>`;
}

function listsHtml() {
  return `${M.lists.map((l) => `<div class="tsec list" data-list="${l.id}">
    <div class="tsec-h"><b>${e(l.name)}</b>${l.collecting ? '<span class="badge live-b" title="[[PROPOSE]] items from participants land here">collecting</span>' : `<button class="btn ghost sm" data-collect="${l.id}" title="Collect [[PROPOSE]] items here">collect here</button>`}
      <span class="grow"></span><button class="btn ghost sm danger" data-dellist="${l.id}" title="Delete list">✕</button></div>
    <ul class="items">${l.items.map((it) => `<li class="${it.done ? 'done' : ''}">
      <input type="checkbox" data-done="${it.id}" ${it.done ? 'checked' : ''}>
      <div class="grow"><span class="itx" data-edit="${it.id}" title="Double-click to edit">${e(it.text)}</span><small>${it.by === 'chair' ? 'you' : e(nameOf(it.by))}</small></div>
      ${assigneeSelect(it)}<button class="btn ghost sm" data-delitem="${it.id}" aria-label="Remove">✕</button></li>`).join('') || '<li class="muted">Empty. Add items below or ask participants to [[PROPOSE]].</li>'}</ul>
    <div class="row"><input type="text" placeholder="Add item" data-addin="${l.id}"><button class="btn sm" data-add="${l.id}">Add</button></div>
    <div class="row wrap"><button class="btn sm" data-share="${l.id}">Share with panel</button><button class="btn sm" data-tovote="${l.id}" ${l.items.length > 1 ? '' : 'disabled'}>Put to vote</button><button class="btn sm" data-dispatch="${l.id}">Dispatch assignments</button></div>
  </div>`).join('')}
  <div class="tsec"><div class="row"><input type="text" id="newListName" placeholder="New list name (e.g. Candidate projects)"><button class="btn sm primary" id="newList">Create list</button></div></div>`;
}

function votesHtml() {
  const lists = M.lists.filter((l) => l.items.length > 1);
  return `<div class="tsec"><div class="tsec-h"><b>New vote</b></div>
    <label class="field"><span>Question</span><input type="text" id="vQ" placeholder="e.g. Which project do we focus on next?" value="${e(M._draftVote?.question || '')}"></label>
    <label class="field"><span>Options <small>(one per line)</small></span><textarea id="vOpts" rows="4" placeholder="Option A&#10;Option B">${e((M._draftVote?.options || []).join('\n'))}</textarea></label>
    ${lists.length ? `<div class="row wrap"><span class="muted">Fill from list:</span>${lists.map((l) => `<button class="btn ghost sm" data-fill="${l.id}">${e(l.name)}</button>`).join('')}</div>` : ''}
    <div class="grid2">
      <label class="field"><span>Method</span><select id="vMethod"><option value="single">One choice</option><option value="approval">Approval (any number)</option><option value="ranked">Ranked choice (Borda)</option></select></label>
      <label class="field"><span>Visibility</span><select id="vVis"><option value="secret">Anonymous (secret ballot)</option><option value="open">Open (revealed together)</option><option value="roll">Roll call (public, in order)</option></select></label>
    </div>
    <label class="toggle"><input type="checkbox" id="vChair" checked> I vote too</label>
    <button class="btn primary" id="startVote" style="margin-top:8px;width:100%;justify-content:center">Open the vote</button>
  </div>
  ${[...M.votes].reverse().map((v) => `<div class="tsec" data-vote="${v.id}">${voteCardHtml(v)}</div>`).join('')}`;
}

/* ---------- Dashboard: where the meeting stands, at a glance ---------- */
const firstSentence = (t = '', max = 170) => {
  const one = (t.replace(/\s+/g, ' ').match(/^.*?[.!?](?=\s|$)/) || [t])[0].trim();
  return one.length > max ? one.slice(0, max - 1) + '…' : one;
};

/** A seat's stance: the first sentence of its latest contribution. */
function stanceOf(seat) {
  const last = [...M.transcript].reverse().find((m) => m.from === seat.id && m.kind === 'msg');
  return last ? { text: firstSentence(last.text), msgId: last.id, at: last.ts } : null;
}

function docCards() {
  const cards = [];
  (M.assets || []).forEach((a) => cards.push({ kind: 'asset', title: a.title, by: nameOf(a.from), words: a.words, msgId: a.msgId, ts: a.ts }));
  M.docs.filter((d) => d.kind === 'link' || d.kind === 'file' || d.kind === 'text').forEach((d) => cards.push({ kind: d.kind, title: d.name, by: 'you', url: d.url || null, thumb: d.kind === 'file' && d.type?.startsWith('image/') ? d.dataUrl : null, id: d.id, ts: d.ts || 0 }));
  (M.drive?.files || []).forEach((f) => cards.push({ kind: 'drive', title: f.name, by: 'Drive', url: f.url, ts: f.at || 0 }));
  return cards.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

function dashboardHtml() {
  const cur = M.agenda.find((a) => a.current);
  const next = M.agenda.find((a) => !a.done && !a.current);
  const openActions = M.lists.filter((l) => l.isActions).flatMap((l) => l.items.filter((i) => !i.done));
  const votes = M.votes.filter((v) => v.result).slice(-3).reverse();
  const cards = docCards();
  const drive = M.drive?.url ? `<a href="${e(M.drive.url)}" target="_blank" rel="noopener" class="link">Open the meeting folder in Drive</a>` : '';
  const seatCards = M.seats.filter((x) => !x.removed).map((x) => {
    const st = stanceOf(x);
    const r = rt[x.id] || {};
    return `<div class="stance" style="--c:${x.color}">
      <div class="stance-h">${seatAvatar(x, 'sm')}<div class="grow"><b>${e(x.name)}</b> <small class="muted">${e(x.role)}</small></div><span class="dot-s st-${r.status || 'idle'}" title="${e(STATUS_LABEL[r.status] || '')}"></span></div>
      ${st ? `<p>${e(st.text)}</p><button class="link" data-goto="${st.msgId}">Read the full contribution</button>` : '<p class="muted small">No position yet.</p>'}
    </div>`;
  }).join('');
  const docHtml = cards.length ? cards.map((c) => `<div class="doc">
      ${c.thumb ? `<img src="${c.thumb}" alt="">` : `<div class="doc-ic">${{ asset: '📎', link: '🔗', text: '¶', file: '⎙', drive: '▲' }[c.kind]}</div>`}
      <div class="grow"><b>${e(c.title)}</b><small class="muted">${e(c.by)}${c.words ? ` · ${c.words} words` : ''}</small></div>
      ${c.url ? `<a class="btn ghost sm" href="${e(c.url)}" target="_blank" rel="noopener">Open</a>` : ''}
      ${c.msgId ? `<button class="btn ghost sm" data-goto="${c.msgId}">Show</button>` : ''}
    </div>`).join('') : '<p class="muted small">No documents yet. Participants log them with [[ASSET]], long reports are logged automatically, and you can add a link below.</p>';
  return `
  <div class="dash">
    <section class="dash-now">
      <div class="kicker">Now</div>
      <h3>${cur ? e(cur.text) : !M.agenda.length ? 'No agenda set' : M.agenda.every((a) => a.done) ? 'Agenda complete' : 'Not started: open the first agenda item'}</h3>
      ${next ? `<p class="muted small">Next: ${e(next.text)}</p>` : ''}
      ${votes.length ? `<p class="small"><b>Latest decision:</b> ${e(votes[0].result ? resultText(votes[0]).slice(0, 220) : '')}</p>` : ''}
    </section>

    <section><div class="kicker">Where each participant stands</div><div class="stances">${seatCards || '<p class="muted small">No participants.</p>'}</div></section>

    <section><div class="kicker">Documents</div>
      <div class="docs-list">${docHtml}</div>
      <div class="row wrap add-doc"><input type="url" id="docUrl" placeholder="Paste a link (Google Doc, Drive, web)"><input type="text" id="docTitle" placeholder="Title" style="max-width:180px"><button class="btn sm" id="docAdd">Add</button></div>
      ${drive ? `<p class="small">${drive}</p>` : ''}
    </section>

    <section><div class="kicker">Images from the room</div>${galleryHtml()}</section>

    <section><div class="kicker">Open actions</div>
      ${openActions.length ? `<ul class="actions">${openActions.map((i) => `<li>${e(i.text)} <small class="muted">${i.assignee ? e(nameOf(i.assignee)) : 'unassigned'}</small></li>`).join('')}</ul>` : '<p class="muted small">No open actions.</p>'}
    </section>

    <details class="whiteboard"><summary class="kicker">Whiteboard (the facilitator's running summary)</summary>
      <p class="muted small">Rewritten after each round and sent to everyone at the top of their next digest. You can edit it.</p>
      <textarea id="boardText" rows="10" placeholder="Agenda item, decisions, open questions, positions">${e(M.board || '')}</textarea>
      <div class="row end"><button class="btn sm primary" id="boardSave">Save whiteboard</button></div>
    </details>
  </div>`;
}

function boardHtml() { return dashboardHtml(); }

/** Save the minutes to the meeting's Drive folder as a Google Doc (folder is created on first save). */
async function saveToDrive() {
  try {
    const folder = await ensureMeetingFolder(M);
    const doc = await uploadText(folder.folderId, `${M.title} · minutes`, minutesMarkdown(), { asDoc: true });
    M.drive.files = [...(M.drive.files || []), { id: doc.id, name: doc.name, url: doc.webViewLink, at: Date.now() }];
    save(true);
    system(`Minutes saved to Google Drive: ${M.drive.name}`, { private: true });
    renderTools();
  } catch (err) {
    dlog(null, 'drive-error', { message: err.message });
    toast(`Drive: ${err.message}`, true);
  }
}

function materialsHtml() {
  return `<div class="tsec"><div class="tsec-h"><b>Google Drive</b><span class="muted small">${M.drive?.url ? 'Folder ready' : 'Not saved yet'}</span></div>
    <p class="muted small">Sign in with your browser's Google account. Conclave only sees files it creates.</p>
    <div class="row wrap"><button class="btn sm" id="driveConnect">Connect Google Drive</button><button class="btn sm primary" id="saveDrive">▲ Save minutes to Drive</button>${M.drive?.url ? `<a class="btn ghost sm" href="${e(M.drive.url)}" target="_blank" rel="noopener">Open folder</a>` : ''}</div></div>
  <div class="tsec"><div class="tsec-h"><b>Asset log</b><span class="muted small">${(M.assets || []).length} logged</span></div>
    <ul class="mats">${(M.assets || []).map((a) => `<li><span class="kind">📎</span><div class="grow"><b>${e(a.title)}</b><small>${e(nameOf(a.from))} · ${a.words} words</small></div><button class="btn ghost sm" data-showmsg="${a.msgId}">Show</button></li>`).join('') || '<li class="muted">Nothing logged yet. The facilitator logs assets with [[ASSET]], and long reports are logged automatically.</li>'}</ul></div>
  <div class="tsec"><div class="tsec-h"><b>Meeting materials</b></div>
    <ul class="mats">${M.docs.map((d) => `<li><span class="kind">${{ text: '¶', file: '⎙', link: '🔗' }[d.kind]}</span><div class="grow"><b>${e(d.name)}</b><small>${d.kind === 'link' ? e(d.url) : d.kind === 'file' ? e(d.type) : `${d.content.length.toLocaleString()} chars`}</small></div>${d.kind === 'file' ? `<a class="btn ghost sm" href="${d.dataUrl}" download="${e(d.name)}">↓</a>` : ''}</li>`).join('') || '<li class="muted">No materials</li>'}</ul></div>
  <div class="tsec"><div class="tsec-h"><b>Share something new</b></div>
    <p class="muted small">Shared items reach each participant with their next turn.</p>
    <input type="text" id="matName" placeholder="Name (optional)">
    <textarea id="matText" rows="4" placeholder="Paste text or a link"></textarea>
    <div class="row"><button class="btn sm" id="matFileBtn">⎙ Attach files…</button><input type="file" id="matFile" multiple hidden><span class="grow"></span><button class="btn sm primary" id="matShare">Share with panel</button></div>
  </div>
  <div class="tsec"><div class="tsec-h"><b>Minutes</b></div><button class="btn sm" id="exportMd">↓ Export minutes (Markdown)</button> <button class="btn sm" id="exportJson" title="Everything about this meeting. Import it on another machine or profile from Recent meetings.">↓ Export meeting file</button> <button class="btn sm" id="exportDiag" title="What happened, seat by seat, for troubleshooting">↓ Export diagnostics (JSON)</button></div>`;
}

/* ================= Event wiring ================= */
function findItem(id) { for (const l of M.lists) { const it = l.items.find((i) => i.id === id); if (it) return [l, it]; } return []; }

function bindTools() {
  $('.ttabs').addEventListener('click', (ev) => { const b = ev.target.closest('.ttab'); if (!b) return; toolTab = b.dataset.t; renderTools(); });
  const pane = $('#toolPane');
  pane.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset.ag) { const a = M.agenda.find((x) => x.id === t.dataset.ag); a.done = t.checked; save(); renderTools(); }
    if (t.dataset.done) { const [, it] = findItem(t.dataset.done); it.done = t.checked; save(); renderTools(); }
    if (t.dataset.assign) { const [, it] = findItem(t.dataset.assign); it.assignee = t.value || null; save(); }
    if (t.id === 'debateN') { M.settings.debateTurns = +t.value; save(); }
    if (t.id === 'matFile') { readFiles([...t.files]).then((fs) => { M._matFiles = [...(M._matFiles || []), ...fs]; $('#matFileBtn').textContent = `⎙ ${M._matFiles.length} file(s) ready`; }); }
  });
  pane.addEventListener('dblclick', (ev) => {
    const id = ev.target.dataset.edit; if (!id) return;
    const [, it] = findItem(id);
    const v = prompt('Edit item', it.text); if (v && v.trim()) { it.text = v.trim(); save(); renderTools(); }
  });
  pane.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    if (ev.target.id === 'agIn') $('#agAdd').click();
    if (ev.target.dataset.addin) pane.querySelector(`[data-add="${ev.target.dataset.addin}"]`).click();
    if (ev.target.id === 'newListName') $('#newList').click();
  });
  pane.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (b.id === 'nextItem') return nextAgendaItem();
    if (b.id === 'boardSave') { M.board = $('#boardText').value; save(); toast('Whiteboard saved'); return; }
    if (d.goto) { document.querySelector(`#feed [data-id="${d.goto}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (b.id === 'docAdd') {
      const url = $('#docUrl').value.trim();
      if (!/^https?:\/\//.test(url)) return toast('Paste a full link (starting with https://)', true);
      M.docs.push({ id: store.uid('d'), kind: 'link', url, name: $('#docTitle').value.trim() || url, ts: Date.now() });
      save(); renderTools(); toast('Document added');
      return;
    }
    if (b.id === 'driveConnect') {
      try {
        const st = await connectDrive();
        if (st.connected) { driveOn = true; await store.setPrefs({ driveConnected: true }); scheduleBackup(true); }
        toast(st.connected ? `Google Drive connected${st.email ? ' as ' + st.email : ''}. Meetings now save to Drive.` : `Drive: ${st.error || 'not connected'}`, !st.connected);
      }
      catch (err) { toast(`Drive: ${err.message}`, true); }
      renderTools();
      return;
    }
    if (b.id === 'saveDrive') return saveToDrive();
    if (d.showmsg) { document.querySelector(`#feed [data-id="${d.showmsg}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (b.id === 'agAdd') { const v = $('#agIn').value.trim(); if (v) { M.agenda.push({ id: store.uid('a'), text: v, done: false }); save(); renderTools(); } return; }
    if (b.id === 'callHands') { crossCount = M.settings.crossCap; system('The chair calls for hands.'); await runGroup(activeSeats(), 'hands', 'par'); crossCount = 0; return; }
    if (b.id === 'debateBtn') return openDebate(+$('#debateN').value || M.seats.length * 2);
    if (b.id === 'summaryBtn') return requestSummary();
    if (b.id === 'rebriefAll') { if (confirm('Resend every participant its full briefing, one at a time?')) (async () => { for (const s of M.seats) if (!s.removed) await rebrief(s); })(); return; }
    if (b.id === 'newList') { const n = $('#newListName').value.trim(); if (n) newList(n); return; }
    if (d.collect) { M.lists.forEach((l) => { l.collecting = l.id === d.collect; }); save(); renderTools(); return; }
    if (d.dellist) { if (confirm('Delete this list?')) { M.lists = M.lists.filter((l) => l.id !== d.dellist); save(); renderTools(); } return; }
    if (d.delitem) { const [l] = findItem(d.delitem); l.items = l.items.filter((i) => i.id !== d.delitem); save(); renderTools(); return; }
    if (d.add) { const inp = pane.querySelector(`[data-addin="${d.add}"]`); const v = inp.value.trim(); if (v) addListItem(M.lists.find((l) => l.id === d.add), v); return; }
    if (d.share) return shareList(M.lists.find((l) => l.id === d.share));
    if (d.dispatch) return dispatchAssignments(M.lists.find((l) => l.id === d.dispatch));
    if (d.tovote) { const l = M.lists.find((x) => x.id === d.tovote); M._draftVote = { question: `${l.name}: which should we choose?`, options: l.items.filter((i) => !i.done).map((i) => i.text) }; toolTab = 'votes'; renderTools(); return; }
    if (d.fill) { const l = M.lists.find((x) => x.id === d.fill); $('#vOpts').value = l.items.filter((i) => !i.done).map((i) => i.text).join('\n'); if (!$('#vQ').value) $('#vQ').value = `${l.name}: which should we choose?`; return; }
    if (b.id === 'startVote') {
      const options = $('#vOpts').value.split('\n').map((x) => x.trim()).filter(Boolean);
      const question = $('#vQ').value.trim();
      if (!question || options.length < 2) return toast('A vote needs a question and at least two options', true);
      delete M._draftVote;
      runVote({ id: store.uid('v'), question, options, method: $('#vMethod').value, visibility: $('#vVis').value, chairVotes: $('#vChair').checked, createdAt: Date.now() });
      return;
    }
    if (b.id === 'matFileBtn') return $('#matFile').click();
    if (b.id === 'matShare') return shareMaterial();
    if (b.id === 'exportMd') return download(`${slug(M.title)}-minutes.md`, minutesMarkdown(), 'text/markdown');
    if (b.id === 'exportJson') return download(`${slug(M.title)}.conclave.json`, JSON.stringify({ format: 'conclave-meeting', formatVersion: 1, exportedAt: new Date().toISOString(), ...M }, null, 2), 'application/json');
    if (b.id === 'exportDiag') return download(`${slug(M.title)}-diagnostics.json`, JSON.stringify(diagnosticsBundle(), null, 2), 'application/json');
    voteButtons(b);
  });
}

function voteButtons(b) {
  const d = b.dataset;
  const v = M.votes.find((x) => x.id === (d.cvote || d.cast || d.close || d.rank || d.approve));
  if (!v) return false;
  if (d.cvote) {
    const i = +d.opt;
    if (v.method === 'single') chairBallot(v, [i]);
    else { v.chairPicks = v.chairPicks || []; v.chairPicks = v.chairPicks.includes(i) ? v.chairPicks.filter((x) => x !== i) : [...v.chairPicks, i]; refreshVote(v); }
  }
  if (d.approve) chairBallot(v, v.chairPicks);
  if (d.rank) { const inp = document.querySelector(`[data-rankin="${v.id}"]`); const c = parseBallot(inp.value, v); if (!c) return toast('Enter a ranking like 2 > 1 > 3', true); chairBallot(v, c); }
  if (d.cast) castingVote(v, +d.opt);
  if (d.close) { if (confirm('Close the vote now? Missing ballots are not counted.')) closeVote(v); }
  return true;
}

function bindFeed() {
  $('#feed').addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    if (voteButtons(b)) return;
    const d = b.dataset;
    if (d.more) { const m = M.transcript.find((x) => x.id === d.more); m.expanded = !m.expanded; save(); refreshMsg(m); return; }
    if (d.read) { const m = M.transcript.find((x) => x.id === d.read); stopReading(); readAloud(m); return; }
    if (d.reply) { const ta = $('#input'); ta.value = `@${nameOf(d.reply)} ` + ta.value; ta.focus(); autosize(); updateHint(); }
    if (d.copy) { const m = M.transcript.find((x) => x.id === d.copy); navigator.clipboard.writeText(m.raw || m.text); toast('Copied'); }
    if (d.additem) {
      const m = M.transcript.find((x) => x.id === d.additem);
      const text = prompt('Add to list as:', m.text.split('\n').find((l) => l.trim())?.slice(0, 200) || m.text.slice(0, 200));
      if (text) { addListItem(M.lists.find((l) => l.collecting) || collectingList(), text.trim(), m.from); toast('Added to list'); }
    }
    if (d.motion) { M._draftVote = { question: d.motion, options: ['Aye', 'No'] }; toolTab = 'votes'; renderTools(); $('#tools').classList.add('open'); }
  });
}

function bindRoster() {
  $('#roster').addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    const seat = seatById(b.closest('.seat').dataset.seat);
    if (b.dataset.act === 'floor') { crossCount = 0; system(`The chair recognizes ${seat.name}.`, { private: true }); runGroup([seat], 'floor', 'seq'); }
    if (b.dataset.act === 'menu') openSeatMenu(seat, b);
    if (b.dataset.act === 'refresh') refreshSeat(seat);
  });
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-rc]'); if (!b) return;
    const seat = seatById(b.closest('.recover').dataset.seat);
    const cmd = b.dataset.rc;
    if (cmd === 'refresh') return refreshSeat(seat);
    if (cmd === 'retry') return retryLast(seat);
    if (cmd === 'skip' && !seatCommand(seat, 'skip')) return;
    if (cmd === 'accept') seatCommand(seat, 'accept');
    if (cmd === 'reload' && !seatCommand(seat, 'reload')) manualReload(seat);
    toast(`${seat.name}: ${{ skip: 'skipping turn', accept: 'using reply so far', reload: 'reloading tab' }[cmd] || cmd}`);
  });
  // tick the per-seat elapsed timers without re-rendering buttons (keeps clicks reliable)
  setInterval(() => M.seats.forEach((s) => { if (rt[s.id]?.turn) $$(`[data-seat="${s.id}"] .el`).forEach((el) => { el.textContent = elapsed(s); }); }), 1000);
}

function openSeatMenu(seat, anchor) {
  const menu = $('#seatMenu');
  const rect = anchor.getBoundingClientRect();
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.left = `${Math.min(rect.left, innerWidth - 240)}px`;
  menu.innerHTML = `
    <button data-m="show">↗ Show tab</button>
    <button data-m="refresh">↻ Refresh (wake, reconnect, re-check)</button>
    <button data-m="fetch">⤓ ${rt[seat.id].turn ? 'Use reply so far' : 'Fetch latest reply'}</button>
    ${rt[seat.id].turn ? '<button data-m="retry">⟲ Retry this turn</button><button data-m="skip">⏭ Skip this turn</button>' : ''}
    <button data-m="reloadtab">⟳ Reload tab</button>
    <button data-m="rebrief">↻ Re-brief</button>
    <button data-m="mute">${seat.muted ? '🔊 Unmute (include in rounds)' : '🔇 Mute (skip in rounds)'}</button>
    <button data-m="reconnect">⇄ Reconnect to another tab…</button>
    <button data-m="edit">✎ Edit role & instructions…</button>
    <button data-m="remove" class="danger">✕ Dismiss from meeting</button>`;
  menu.classList.remove('hidden');
  menu.onclick = async (ev) => {
    const m = ev.target.closest('button')?.dataset.m; if (!m) return;
    menu.classList.add('hidden');
    if (m === 'show') focusTab(seat.tabId).catch((err) => toast(err.message, true));
    if (m === 'fetch') fetchLatest(seat);
    if (m === 'refresh') refreshSeat(seat);
    if (m === 'retry') retryLast(seat);
    if (m === 'skip') seatCommand(seat, 'skip');
    if (m === 'reloadtab' && !seatCommand(seat, 'reload')) manualReload(seat);
    if (m === 'rebrief') rebrief(seat);
    if (m === 'mute') { seat.muted = !seat.muted; save(); renderSeat(seat); }
    if (m === 'reconnect') reconnect(seat);
    if (m === 'edit') editSeat(seat);
    if (m === 'remove') { if (confirm(`Dismiss ${seat.name}?`)) { seat.removed = true; save(); system(`${seat.name} has left the meeting.`); renderRoster(); } }
  };
}

/** Large attachments are what overloaded the first convene. Keep each briefing's files under a byte budget. */
const BRIEF_FILE_BUDGET = 8 * 1024 * 1024;
function capFiles(files) {
  let total = 0; const keep = []; const skipped = [];
  for (const f of files) {
    if (total + (f.size || 0) <= BRIEF_FILE_BUDGET || !keep.length) { keep.push(f); total += f.size || 0; }
    else skipped.push(f.name);
  }
  if (skipped.length) system(`Too large to attach to every chat (kept under 8 MB per briefing): ${skipped.join(', ')}. Their text, if any, is still in the briefing; ask the chair for a link.`, { private: true, kind: 'error' });
  return keep;
}

/** Brief one seat, retrying a few times. Used one seat at a time so no two uploads compete. */
async function briefSeat(seat) {
  if (!(await prepareSeat(seat))) return false;
  for (let attempt = 0; attempt < 2; attempt++) { // each speak() already retries MAX_SEND_ATTEMPTS times
    if (await speak(seat, 'briefing')) return true;
    if (rt[seat.id]?.status === 'offline') return false;
    await sleep(4000);
  }
  return false;
}

async function rebrief(seat) {
  if (!(await prepareSeat(seat))) return;
  await speak(seat, 'briefing');
  // after a (re-)briefing the seat still needs everything said so far: its next digest starts from the top
  seat.cursor = 0; save();
}

async function reconnect(seat) {
  const tabs = await listAiTabs();
  const used = new Set(M.seats.filter((s) => s.id !== seat.id && !s.removed).map((s) => s.tabId));
  const free = tabs.filter((t) => !used.has(t.tabId));
  if (!free.length) return toast('No free AI tabs. Open a new ChatGPT, Claude or Gemini tab first.', true);
  const pick = prompt(`Reconnect ${seat.name} to which tab?\n\n${free.map((t, i) => `${i + 1}. ${t.site.name}: ${t.title}`).join('\n')}\n\nEnter a number:`);
  const t = free[(+pick || 0) - 1];
  if (!t) return;
  Object.assign(seat, { tabId: t.tabId, site: t.site.id, briefed: false, freshChat: false });
  setStatus(seat, 'idle', { error: null });
  save();
  rebrief(seat);
}

function editSeat(seat) {
  const role = prompt(`Role for ${seat.name}:`, seat.role); if (role === null) return;
  const instr = prompt(`Special instructions for ${seat.name}:`, seat.instructions || ''); if (instr === null) return;
  seat.role = role.trim() || seat.role; seat.instructions = instr.trim();
  save(); renderSeat(seat);
  system(`The chair updated ${seat.name}'s brief: role "${seat.role}"${seat.instructions ? `; instructions: ${seat.instructions}` : ''}.`, { private: true });
  speak(seat, 'rebrief', { extra: `The chair has updated your brief. Role: ${seat.role}.${seat.instructions ? ` Special instructions: ${seat.instructions}` : ''} Acknowledge in one line.` });
}

function nextAgendaItem() {
  const curIdx = M.agenda.findIndex((a) => a.current);
  if (curIdx >= 0) { M.agenda[curIdx].current = false; M.agenda[curIdx].done = true; }
  const next = M.agenda.find((a) => !a.done);
  if (next) { next.current = true; system(`Agenda item ${M.agenda.indexOf(next) + 1}: ${next.text}`, { kind: 'agenda' }); }
  else system('All agenda items have been covered.');
  save(); renderTools();
}

async function openDebate(n) {
  const seats = activeSeats();
  if (seats.length < 2) return toast('Debate needs at least two active participants', true);
  system(`The chair opens the floor to debate for ${n} turns.`);
  const myEpoch = epoch;
  for (let i = 0; i < n && myEpoch === epoch; i++) await speak(seats[i % seats.length], 'debate');
}

async function requestSummary() {
  const names = activeSeats().map((s, i) => `${i + 1}. ${s.name}`).join('\n');
  const pick = prompt(`Who should summarize the meeting so far?\n\n${names}\n\nEnter a number:`, '1');
  const seat = activeSeats()[(+pick || 0) - 1]; if (!seat) return;
  crossCount = M.settings.crossCap;
  system(`The chair asks ${seat.name} for a summary.`);
  await speak(seat, 'floor', { extra: 'Summarize the meeting so far for the minutes: key points by participant, decisions taken, open questions, and action items with owners. Use headings and bullets. Length limit does not apply.' });
  crossCount = 0;
}

async function shareMaterial() {
  const text = $('#matText').value.trim();
  const files = M._matFiles || [];
  if (!text && !files.length) return toast('Paste text or attach a file first', true);
  const name = $('#matName').value.trim() || (files[0]?.name) || 'Shared material';
  if (/^https?:\/\/\S+$/.test(text)) M.docs.push({ id: store.uid('d'), kind: 'link', url: text, name });
  else if (text) M.docs.push({ id: store.uid('d'), kind: 'text', name, content: text });
  files.forEach((f) => M.docs.push({ id: store.uid('d'), kind: 'file', ...f }));
  system(`📎 The chair shares: ${name}${text ? `\n\n${text.length > 4000 ? text.slice(0, 4000) + '…' : text}` : ''}`, { attachments: files, digestText: `The chair shares "${name}":\n${text}` });
  delete M._matFiles;
  save(); renderTools();
}

/* ================= Composer ================= */
function autosize() { const ta = $('#input'); ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 260) + 'px'; }

function updateHint() {
  const text = $('#input').value;
  const target = $('#target').value;
  const men = mentionsIn(text);
  let who;
  if (target === 'record') who = 'No one will be prompted (recorded in the transcript only)';
  else if (target === 'auto' && men.ids.length) who = `→ ${men.ids.map((id) => nameOf(id)).join(', ')}`;
  else {
    const mode = target === 'auto' ? (men.all && M.settings.floor === 'chair' ? 'open' : M.settings.floor) : target;
    who = mode === 'chair' ? 'Recognized only: @mention someone or press Floor' : mode === 'open' ? `→ Everyone at once (${activeSeats().length})` : `→ Around the table: ${activeSeats().map((s) => s.name).join(' → ')}`;
  }
  $('#hint').textContent = who;
}

async function readFiles(files) { return Promise.all(files.filter((f) => f.size <= 25 * 1024 * 1024).map(store.readFileAsDataUrl)); }

function renderPending() {
  $('#pending').innerHTML = pendingFiles.map((f, i) => `<span class="pfile">${f.type.startsWith('image/') ? `<img src="${f.dataUrl}" alt="">` : '⎙'} ${e(f.name)}<button data-rm="${i}" aria-label="Remove">✕</button></span>`).join('');
  $('#pending').classList.toggle('hidden', !pendingFiles.length);
}

function bindComposer() {
  const ta = $('#input');
  const pop = $('#mentionPop');
  let popIdx = 0, popItems = [];
  const closePop = () => { pop.classList.add('hidden'); popItems = []; };
  const mentionQuery = () => { const pre = ta.value.slice(0, ta.selectionStart); const m = pre.match(/@([^\s@]{0,24})$/); return m ? m[1].toLowerCase() : null; };
  const showPop = () => {
    const q = mentionQuery();
    if (q === null) return closePop();
    popItems = [...M.seats.filter((s) => !s.removed).map((s) => ({ name: s.name, sub: s.role, seat: s })), { name: 'all', sub: 'Everyone' }].filter((x) => x.name.toLowerCase().startsWith(q) || x.name.toLowerCase().includes(q));
    if (!popItems.length) return closePop();
    popIdx = Math.min(popIdx, popItems.length - 1);
    pop.innerHTML = popItems.map((x, i) => `<div class="pi ${i === popIdx ? 'on' : ''}" data-i="${i}">${x.seat ? seatAvatar(x.seat, 'sm') : '<span class="av sm" style="--c:var(--accent)">∗</span>'}<b>${e(x.name)}</b><small>${e(x.sub)}</small></div>`).join('');
    pop.classList.remove('hidden');
  };
  const pickPop = (i) => {
    const x = popItems[i]; if (!x) return;
    const pre = ta.value.slice(0, ta.selectionStart).replace(/@([^\s@]{0,24})$/, `@${x.name} `);
    ta.value = pre + ta.value.slice(ta.selectionStart);
    ta.selectionStart = ta.selectionEnd = pre.length;
    closePop(); updateHint(); ta.focus();
  };
  ta.addEventListener('input', () => { autosize(); showPop(); updateHint(); });
  ta.addEventListener('keydown', (ev) => {
    if (popItems.length && !pop.classList.contains('hidden')) {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); popIdx = (popIdx + 1) % popItems.length; showPop(); return; }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); popIdx = (popIdx - 1 + popItems.length) % popItems.length; showPop(); return; }
      if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); pickPop(popIdx); return; }
      if (ev.key === 'Escape') { closePop(); return; }
    }
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); send(); }
  });
  pop.addEventListener('mousedown', (ev) => { const it = ev.target.closest('.pi'); if (it) { ev.preventDefault(); pickPop(+it.dataset.i); } });
  ta.addEventListener('paste', async (ev) => {
    const files = [...ev.clipboardData.files];
    if (files.length) { ev.preventDefault(); pendingFiles.push(...(await readFiles(files))); renderPending(); }
  });
  $('#attachBtn').addEventListener('click', () => $('#fileIn').click());
  $('#fileIn').addEventListener('change', async (ev) => { pendingFiles.push(...(await readFiles([...ev.target.files]))); ev.target.value = ''; renderPending(); });
  $('#pending').addEventListener('click', (ev) => { const i = ev.target.dataset.rm; if (i != null) { pendingFiles.splice(+i, 1); renderPending(); } });
  $('.chat').addEventListener('dragover', (ev) => { ev.preventDefault(); $('.chat').classList.add('drag'); });
  $('.chat').addEventListener('dragleave', (ev) => { if (!ev.relatedTarget || !$('.chat').contains(ev.relatedTarget)) $('.chat').classList.remove('drag'); });
  $('.chat').addEventListener('drop', async (ev) => { ev.preventDefault(); $('.chat').classList.remove('drag'); pendingFiles.push(...(await readFiles([...ev.dataTransfer.files]))); renderPending(); });
  $('#sendBtn').addEventListener('click', send);
  $('#target').addEventListener('change', updateHint);
  $$('[data-quick]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.quick;
    if (k === 'vote') { toolTab = 'votes'; renderTools(); $('#tools').classList.add('open'); }
    if (k === 'list') { toolTab = 'lists'; renderTools(); $('#tools').classList.add('open'); }
    if (k === 'propose') { ta.value = (ta.value ? ta.value + '\n' : '') + 'Please each [[PROPOSE: …]] your top candidates.'; autosize(); ta.focus(); }
  }));
}

function send() {
  const ta = $('#input');
  const text = ta.value.trim();
  if (!text && !pendingFiles.length) return;
  const files = pendingFiles; pendingFiles = []; renderPending();
  ta.value = ''; autosize();
  chairSays(text || '(shared files)', files, $('#target').value);
  $('#target').value = 'auto'; updateHint();
}

/* ================= Diagnostics ================= */
function diagnosticsBundle() {
  const v = chrome.runtime.getManifest().version;
  return {
    exportedAt: new Date().toISOString(), extensionVersion: v, meeting: { id: M.id, title: M.title, status: M.status, style: M.styleId, settings: M.settings },
    seats: M.seats.map((s) => ({ name: s.name, role: s.role, site: s.site, tabId: s.tabId, removed: !!s.removed, muted: !!s.muted, turns: s.turns || 0, voice: s.voice?.voiceId || null, status: rt[s.id]?.status, stallWhy: rt[s.id]?.stallWhy || null, error: rt[s.id]?.error || null, lastPageSnapshot: rt[s.id]?.snap || null })),
    log: M.diag || [],
  };
}

/* ================= Minutes ================= */
/** Adjourn: every seat writes its pickup note, the chair's pickup is built from the record, then the files are saved. */
async function adjourn() {
  stopReading();
  M.status = 'adjourning';
  save(true);
  system('The chair adjourns the meeting. Participants are writing their pickup notes…');
  const active = M.seats.filter((x) => !x.removed && rt[x.id]?.status !== 'offline');
  await Promise.all(active.map((seat) => enqueue(seat, () => exchange(seat, 'pickup', { prompt: buildPickupPrompt(M, seat) }))
    .then((r) => { if (r?.text) seat.pickup = parseTags(r.text).clean; })
    .catch(() => {})));
  M.chairPickup = chairPickupText();
  M.status = 'adjourned';
  const saved = active.filter((x) => x.pickup).length;
  system(`Adjourned by ${M.chair.name}. Pickup notes saved for ${saved} of ${active.length} participants. Resume from Recent meetings.`);
  save(true);
  scheduleBackup(true);
  download(`${slug(M.title)}-minutes.md`, minutesMarkdown(), 'text/markdown');
  download(`${slug(M.title)}-pickups.json`, JSON.stringify({
    title: M.title, chair: M.chairPickup, board: M.board || '', assets: M.assets || [],
    pickups: Object.fromEntries(M.seats.map((x) => [x.name, x.pickup || null])),
  }, null, 2), 'application/json');
}

function chairPickupText() {
  const L = [];
  const done = M.agenda.filter((a) => a.done).map((a) => a.text);
  const open = M.agenda.filter((a) => !a.done).map((a) => a.text);
  if (done.length) L.push(`Covered: ${done.join('; ')}.`);
  if (open.length) L.push(`Still open on the agenda: ${open.join('; ')}.`);
  M.votes.filter((v) => v.result).forEach((v) => L.push(resultText(v)));
  const actions = M.lists.filter((l) => l.isActions).flatMap((l) => l.items.filter((i) => !i.done).map((i) => `${i.assignee ? nameOf(i.assignee) : 'Unassigned'}: ${i.text}`));
  if (actions.length) L.push(`Open action items: ${actions.join('; ')}.`);
  if (M.board) L.push(`Whiteboard at close: ${M.board}`);
  return L.join('\n\n');
}

function minutesMarkdown() {
  const s = style();
  const L = [`# ${M.title}`, '', `**${s.name}** · convened ${new Date(M.convenedAt || M.createdAt).toLocaleString()} · chaired by ${M.chair.name} (${M.chair.title})`, ''];
  if (M.objective) L.push(`**Objective:** ${M.objective}`, '');
  L.push('## Attendees', `- ${M.chair.name}: ${M.chair.title} (chair)`, ...M.seats.map((x) => `- ${x.name}: ${x.role}${x.specialization ? `, ${x.specialization}` : ''} (${agentOf(x.site)?.name})${x.removed ? ' (left)' : ''}`), '');
  if (M.agenda.length) L.push('## Agenda', ...M.agenda.map((a, i) => `${i + 1}. ${a.done ? '~~' + a.text + '~~ ✓' : a.text}`), '');
  if (M.votes.length) {
    L.push('## Decisions & votes');
    M.votes.forEach((v) => { L.push(`- ${v.result ? resultText(v) : `Open: ${v.question}`}${v.casting != null ? ` Chair's casting vote: ${v.options[v.casting]}.` : ''}`); });
    L.push('');
  }
  M.lists.forEach((l) => { L.push(`## ${l.name}`, ...l.items.map((it) => `- [${it.done ? 'x' : ' '}] ${it.text}${it.assignee ? ` (owner: ${nameOf(it.assignee)})` : ''}${it.by && it.by !== 'chair' ? ` (proposed by ${nameOf(it.by)})` : ''}`), ''); });
  if ((M.assets || []).length) {
    L.push('## Asset log', ...M.assets.map((a) => `- ${a.title} (${nameOf(a.from)}, ${a.words} words)`), '');
  }
  if (M.chairPickup) L.push("## Chair's pickup", M.chairPickup, '');
  if (M.seats.some((x) => x.pickup)) {
    L.push('## Participant pickup notes');
    M.seats.filter((x) => x.pickup).forEach((x) => L.push(`### ${x.name} (${x.role})`, x.pickup, ''));
  }
  L.push('## Transcript', '');
  M.transcript.filter((m) => !m.private && m.kind !== 'pass').forEach((m) => {
    const t = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (m.from === 'system') L.push(`*[${t}] ${m.text.replace(/\n/g, ' ')}*`, '');
    else L.push(`**${nameOf(m.from)}** (${m.from === 'chair' ? M.chair.title : seatById(m.from)?.role}) · ${t}`, '', m.text, ...(m.attachments?.length ? ['', `_Attachments: ${m.attachments.map((a) => a.name).join(', ')}_`] : []), '');
  });
  return L.join('\n');
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'meeting';
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ================= Header controls & timer ================= */
function bindHeader() {
  $('#floorSeg').addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    M.settings.floor = b.dataset.floor; save(); renderHeader(); updateHint();
    system(`Floor rule changed to "${FLOOR_MODES[M.settings.floor].label}".`, { private: true });
  });
  $('#crossCap').addEventListener('change', (ev) => { M.settings.crossCap = Math.max(0, +ev.target.value || 0); save(); });
  $('#pauseBtn').addEventListener('click', pauseAll);
  $('#viewBtn').addEventListener('click', toggleTiles);
  $('#readBtn').addEventListener('click', toggleAuto);
  $('#toolsBtn').addEventListener('click', () => $('#tools').classList.toggle('open'));
  $('#rosterBtn').addEventListener('click', () => $('.roster').classList.toggle('open'));
  $('#endBtn').addEventListener('click', () => {
    if (!confirm('Adjourn: each participant writes a pickup note for the next session, then the minutes download. Continue?')) return;
    adjourn();
  });
  $('#themeBtn').addEventListener('click', async () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    store.setPrefs({ theme: next });
  });
  document.addEventListener('click', (ev) => { if (!ev.target.closest('#seatMenu') && !ev.target.closest('[data-act="menu"]')) $('#seatMenu').classList.add('hidden'); });
  setInterval(() => {
    if (!M.convenedAt) return;
    const s = Math.floor((Date.now() - M.convenedAt) / 1000);
    $('#timer').textContent = `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }, 1000);
}

/* ================= Persona thumbnails and speaker card ================= */
function thumbHtml(seat) {
  const src = seat?.personaId ? thumbPath(seat.personaId) : null;
  return src ? `<img class="thumb" data-thumb src="${src}" alt="">` : '';
}

/** Pops up the persona that is speaking right now, with its thumbnail and the latest words. */
function updateSpeakerCard() {
  const card = $('#speakerCard');
  if (!card) return;
  const s = M.seats.find((x) => rt[x.id]?.status === 'speaking' && !x.removed);
  if (!s) { card.classList.add('hidden'); return; }
  const tail = parseTags(rt[s.id].partial || '').clean.split(/\s+/).filter(Boolean).slice(-30).join(' ');
  card.style.setProperty('--c', s.color);
  card.innerHTML = `<span class="av big" style="--c:${s.color}">${e(s.name[0]?.toUpperCase() || '?')}${thumbHtml(s)}</span>
    <div class="sc-body"><b>${e(s.name)}</b> <small>${e(s.role)}</small><p>${e(tail)}<span class="caret"></span></p></div>`;
  card.classList.remove('hidden');
}

/* ================= Tiled stage ================= */
function toggleTiles() {
  tilesOn = !tilesOn;
  document.querySelector('.chat').classList.toggle('tiles-on', tilesOn);
  $('#viewBtn').classList.toggle('on', tilesOn);
  $('#viewBtn').textContent = tilesOn ? '☰ Chat' : '▦ Tiles';
  if (tilesOn) renderTiles();
}

/** Who holds the floor: someone speaking or being read aloud, else whoever spoke last. */
function floorSeat() {
  if (reader.msgId) { const m = M.transcript.find((x) => x.id === reader.msgId); if (m && seatById(m.from)) return seatById(m.from); }
  const live = M.seats.find((x) => !x.removed && ['speaking', 'thinking', 'sending'].includes(rt[x.id]?.status));
  if (live) return live;
  const last = [...M.transcript].reverse().find((m) => m.kind === 'msg' && seatById(m.from));
  return last ? seatById(last.from) : null;
}

/** The words for the floor tile: the reading window while reading, else the live or latest reply. */
function floorTextHtml(seat) {
  if (reader.msgId && reader.tokens) {
    const from = Math.max(0, reader.now - 30), to = Math.min(reader.tokens.length, reader.now + 50);
    return `<div class="md read tile-read">${reader.tokens.slice(from, to).map((t, k) => { const i = from + k; return `<span class="w${i < reader.now ? ' said' : i === reader.now ? ' now' : ''}">${e(t.word)}</span>`; }).join(' ')}</div>`;
  }
  const r = rt[seat.id] || {};
  const text = r.status === 'speaking' && r.partial ? parseTags(r.partial).clean : (([...M.transcript].reverse().find((m) => m.from === seat.id && m.kind === 'msg') || {}).text || '');
  const words = text.split(/\s+/).filter(Boolean);
  const short = words.slice(-90).join(' ');
  const msg = [...M.transcript].reverse().find((m) => m.from === seat.id && m.kind === 'msg');
  return `<div class="md tile-text">${renderMarkdown(words.length > 90 ? '…' + short : short, allNames())}</div>
    ${msg ? `<button class="link" data-tile-more="${msg.id}">Open full reply</button>` : ''}`;
}

function renderTiles() {
  const box = $('#tiles');
  if (!box) return;
  const floor = floorSeat();
  const seats = M.seats.filter((x) => !x.removed);
  box.innerHTML = seats.map((x) => {
    const r = rt[x.id] || {};
    const isFloor = floor && floor.id === x.id;
    const st = stanceOf(x);
    const body = isFloor
      ? floorTextHtml(x)
      : `<p class="stance-line">${st ? e(st.text) : '<span class="muted">No position yet.</span>'}</p>${st ? `<button class="link" data-tile-more="${st.msgId}">Read more</button>` : ''}`;
    return `<article class="tile ${isFloor ? 'floor' : ''} st-${r.status || 'idle'}" style="--c:${x.color}" data-seat="${x.id}">
      <header>${thumbHtml(x) ? `<span class="av sm" style="--c:${x.color}">${e(x.name[0] || '?')}${thumbHtml(x)}</span>` : seatAvatar(x, 'sm')}
        <div class="grow"><b>${e(x.name)}</b><small class="muted">${e(x.role)}</small></div>
        <span class="tile-status">${isFloor ? '● has the floor' : e(STATUS_LABEL[r.status] || '')}</span></header>
      <div class="tile-body">${body}</div>
    </article>`;
  }).join('') || '<p class="muted">No participants.</p>';
}

/* ================= Read aloud ================= */
function wordsHtml(tokens) {
  return `<div class="md read">${tokens.map((t, i) => `<span class="w${i < reader.now ? ' said' : i === reader.now ? ' now' : ''}" data-w="${i}">${e(t.word)}</span>`).join(' ')}</div>`;
}

function enqueueRead(m) { if (reader.msgId) reader.queue.push(m); else readAloud(m); }

/** Speak one message in its persona's voice, highlighting each word as it is spoken. */
function readAloud(m) {
  if (!m) return;
  const text = stripMarkdown(m.text);
  if (!text) return finishReading(m);
  const seat = seatById(m.from);
  const v = seat?.voice || {};
  reader.msgId = m.id;
  reader.tokens = tokenize(text);
  reader.now = -1;
  refreshMsg(m);
  reader.handle = voiceProvider(v.providerId).speak({
    text, voiceId: v.voiceId, rate: v.rate ?? 1, pitch: v.pitch ?? 1,
    onWord: (i) => markWord(m.id, i),
    onEnd: () => finishReading(m),
    onError: (err) => { toast(`${seat?.name || 'Voice'}: speech error (${err})`, true); finishReading(m); },
  });
}

function markWord(id, i) {
  reader.now = i;
  if (tilesOn) renderTiles();
  const el = document.querySelector(`#feed [data-id="${id}"]`);
  if (!el) return;
  el.querySelectorAll('[data-w]').forEach((s) => { const k = +s.dataset.w; s.classList.toggle('said', k < i); s.classList.toggle('now', k === i); });
  const cur = el.querySelector('.w.now');
  if (cur) {
    const f = $('#feed');
    const r = cur.getBoundingClientRect();
    const fr = f.getBoundingClientRect();
    if (r.bottom > fr.bottom - 80 || r.top < fr.top + 40) cur.scrollIntoView({ block: 'center' });
  }
}

function finishReading(m) {
  reader.msgId = null; reader.tokens = null; reader.handle = null;
  if (m) refreshMsg(m);
  const next = reader.queue.shift();
  if (next && reader.auto) readAloud(next);
}

function stopReading() {
  reader.queue = [];
  const id = reader.msgId;
  reader.handle?.cancel();
  reader.msgId = null; reader.tokens = null; reader.handle = null;
  if (id) refreshMsg(M.transcript.find((x) => x.id === id));
}

function toggleAuto() {
  reader.auto = !reader.auto;
  if (!reader.auto) stopReading();
  const b = $('#readBtn');
  b.classList.toggle('on', reader.auto);
  b.title = reader.auto ? 'Read aloud is on: each persona reads its reply aloud. Click to turn off.' : 'Read aloud is off. Click to have personas read their replies aloud.';
  toast(reader.auto ? 'Read aloud on: replies are read as they arrive' : 'Read aloud off');
}

/* ================= Gallery ================= */
function galleryHtml() {
  const groups = new Map();
  M.transcript.forEach((m) => {
    (m.attachments || []).filter((a) => a.type?.startsWith('image/') && a.dataUrl).forEach((a) => {
      if (!groups.has(m.from)) groups.set(m.from, []);
      groups.get(m.from).push(a);
    });
  });
  const total = [...groups.values()].reduce((n, g) => n + g.length, 0);
  const body = [...groups.entries()].map(([from, imgs]) => {
    const seat = seatById(from);
    return `<div class="gal-h"><span class="gal-dot" style="background:${seat?.color || 'var(--accent)'}"></span><b>${e(nameOf(from))}</b><span class="muted small">${seat ? e(seat.role) : 'you'} · ${imgs.length}</span></div>
      <div class="gal">${imgs.map((a) => `<img src="${a.dataUrl}" alt="${e(a.name)}" title="${e(a.name)}" data-zoom="1" loading="lazy">`).join('')}</div>`;
  }).join('');
  return `<div class="tsec"><div class="tsec-h"><b>Gallery</b><span class="muted small">${total} image${total === 1 ? '' : 's'}, by persona</span></div>
    ${body || '<p class="muted small">No images yet. A persona adds an image by including it in its reply, and it gathers here under that persona.</p>'}</div>`;
}

function openLightbox(src, alt) {
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = `<img src="${src}" alt="${e(alt || '')}">`;
  box.addEventListener('click', () => box.remove());
  document.body.appendChild(box);
}

/* ================= Boot ================= */
async function boot() {
  if (!M) { document.body.innerHTML = '<div class="fatal"><h2>Meeting not found</h2><p><a href="setup.html">Set up a new meeting</a></p></div>'; return; }
  const prefs = await store.getPrefs();
  driveOn = !!prefs.driveConnected;
  Object.assign(TUNING, prefs.tuning || {});
  if (prefs.theme) document.documentElement.dataset.theme = prefs.theme;
  M.seats.forEach((s) => { rt[s.id] = { status: 'idle', partial: '', chain: Promise.resolve() }; });
  renderHeader(); renderRoster(); renderFeed(); renderTools(); renderActivity();
  bindHeader(); bindRoster(); bindFeed(); bindTools(); bindComposer(); updateHint();
  document.addEventListener('click', (ev) => { const img = ev.target.closest('img[data-zoom]'); if (img) openLightbox(img.src, img.alt); });
  $('#tiles').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-tile-more]'); if (!b) return;
    const id = b.dataset.tileMore;
    toggleTiles();
    const m = M.transcript.find((x) => x.id === id);
    if (m) { m.expanded = true; save(); refreshMsg(m); }
    setTimeout(() => document.querySelector(`#feed [data-id="${id}"]`)?.scrollIntoView({ block: 'center' }), 60);
  });
  // a missing thumbnail hides itself, so the initials show through
  document.addEventListener('error', (ev) => { if (ev.target.matches?.('img[data-thumb]')) ev.target.classList.add('broken'); }, true);
  // check tabs still exist
  await Promise.all(M.seats.map(async (s) => {
    try { const t = await chrome.tabs.get(s.tabId); if (!siteForUrl(t.url)) throw new Error('navigated away'); }
    catch { setStatus(s, 'offline', { error: 'Tab closed' }); }
  }));
  chrome.tabs.onRemoved.addListener((tabId) => M.seats.filter((s) => s.tabId === tabId).forEach((s) => { setStatus(s, 'offline', { error: 'Tab closed' }); toast(`${s.name}'s tab was closed. Use ⋯ → Reconnect.`, true); }));
  if (params.get('convene') && M.status === 'convening') convene();
  $('#input').focus();
}
boot();
