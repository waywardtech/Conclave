import { STYLES, getStyle, FLOOR_MODES, TEMPLATES } from './lib/styles.js';
import { SEAT_COLORS } from './lib/sites.js';
import { listAiTabs, ensureAdapter } from './lib/tabs.js';
import * as store from './lib/store.js';
import { escapeHtml as e } from './lib/markdown.js';
import { readyPersonas, getPersona } from './lib/personas.js';
import { voiceProvider, defaultVoiceFor } from './lib/voice/index.js';
import { agentOf } from './lib/agents/index.js';
import { parseMinutes, meetingFromMinutes, transcriptMarkdown } from './lib/minutes.js';
import { listBackups, downloadFile } from './lib/drive.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const state = {
  styleId: 'roundtable',
  tabs: [],              // detected AI tabs
  seats: new Map(),      // tabId -> seat config
  order: [],             // tabIds in seat order
  docs: [],
  templateSeats: null,   // pending template roles to apply to seats
  voices: [],            // browser voices for read-aloud
};

function toast(msg, bad) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

/* ---------- Styles ---------- */
function renderStyleSelect() {
  $('#style').innerHTML = STYLES.map((s) => `<option value="${s.id}">${s.icon}  ${e(s.name)} · ${e(s.tagline)}</option>`).join('');
  $('#style').value = state.styleId;
  $('#floor').innerHTML = Object.entries(FLOOR_MODES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
}

function renderStyleCard() {
  const s = getStyle(state.styleId);
  $('#styleCard').innerHTML = `
    <div class="sc-head"><div class="sc-ic">${s.icon}</div><div><h3>${e(s.name)}</h3><div class="tag">${e(s.tagline)}</div></div></div>
    <p>${e(s.description)}</p>
    <div class="sc-meta">
      <div><small>You preside as</small>${e(s.chairTitle)}</div>
      <div><small>Default floor</small>${FLOOR_MODES[s.floor].label}</div>
      <div><small>Best for</small>${e(s.bestFor)}</div>
    </div>
    <details class="sc-more"><summary>Rules of engagement and suggested roles</summary>
      <ul class="sc-rules">${s.rules.map((r) => `<li>${e(r)}</li>`).join('')}</ul>
      <div class="sc-roles">${s.roles.map((r) => `<span class="badge">${e(r)}</span>`).join('')}</div>
    </details>`;
}

function applyStyle(id, { keepFields } = {}) {
  const prev = getStyle(state.styleId);
  state.styleId = id;
  const s = getStyle(id);
  $('#style').value = id;
  if (!keepFields || !$('#chairTitle').value || $('#chairTitle').value === prev.chairTitle) $('#chairTitle').value = s.chairTitle;
  $('#floor').value = s.floor;
  updateFloorHint();
  renderStyleCard();
  renderSeats();
  renderDocket();
}

function updateFloorHint() { $('#floorHint').textContent = FLOOR_MODES[$('#floor').value].hint; }

/* ---------- Templates ---------- */
function renderTemplates() {
  const desc = { 'book-club': 'Critics and characters discuss a book', decision: 'Debate the options, then vote', campaign: 'Cross-channel launch team', 'writers-room': 'Notes on a draft, divide the rewrite', 'final-draft': 'Structure, line, continuity and beta-reader passes', 'print-market': 'Print specs, channels and a synced launch' };
  $('#templates').innerHTML = TEMPLATES.map((t) => `<button class="chip" data-tpl="${t.id}"><b>${e(t.name)}</b><span>${e(desc[t.id] || getStyle(t.styleId).name)}</span></button>`).join('');
  $('#templates').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-tpl]'); if (!b) return;
    const t = TEMPLATES.find((x) => x.id === b.dataset.tpl);
    applyStyle(t.styleId);
    $('#title').value = t.title;
    $('#agenda').value = t.agenda;
    // apply roles to included seats in order (or remember until tabs appear)
    state.templateSeats = t.seats;
    applyTemplateSeats();
    toast(`Template applied: ${t.name}. Edit anything you like.`);
  });
}

function applyTemplateSeats() {
  if (!state.templateSeats) return;
  const ids = state.order.filter((id) => state.seats.get(id)?.include);
  if (!ids.length) return;
  state.templateSeats.forEach((ts, i) => {
    const seat = state.seats.get(ids[i]); if (!seat) return;
    Object.assign(seat, { role: ts.role, specialization: ts.specialization, persona: ts.persona || getPersona(ts.personaId)?.persona || '', personaId: ts.personaId || null, facilitator: !!ts.facilitator });
  });
  state.templateSeats = null;
  renderSeats(); renderDocket();
}

/* ---------- Seats ---------- */
function defaultName(site) {
  const used = new Set([...state.seats.values()].map((s) => s.name));
  let n = site.name, i = 2;
  while (used.has(n)) n = `${site.name} ${i++}`;
  return n;
}

async function scanTabs() {
  const tabs = await listAiTabs();
  const before = state.order.join(',');
  state.tabs = tabs;
  for (const t of tabs) {
    if (!state.seats.has(t.tabId)) {
      const role = getStyle(state.styleId).roles[state.order.length % getStyle(state.styleId).roles.length];
      state.seats.set(t.tabId, { include: true, name: defaultName(t.site), role, specialization: '', persona: '', personaId: null, facilitator: false, voiceId: null, instructions: '', freshChat: false, status: 'checking' });
      state.order.push(t.tabId);
    }
  }
  // drop closed tabs
  const live = new Set(tabs.map((t) => t.tabId));
  state.order = state.order.filter((id) => live.has(id));
  for (const id of [...state.seats.keys()]) if (!live.has(id)) state.seats.delete(id);
  if (state.order.join(',') !== before || !$('#seats').children.length) { renderSeats(); renderDocket(); }
  applyTemplateSeats();
  // check each tab's adapter in the background
  await Promise.all(tabs.map(async (t) => {
    const seat = state.seats.get(t.tabId);
    try {
      const r = await ensureAdapter(t.tabId);
      seat.status = r?.ready ? 'ready' : 'nocomposer';
    } catch (err) {
      seat.status = /discarded|cannot be scripted|No tab/i.test(err.message) ? 'reload' : 'error';
      seat.error = err.message;
    }
    renderSeatStatus(t.tabId);
  }));
}

const STATUS = {
  checking: ['Checking…', 'warn'],
  ready: ['Ready', 'ok'],
  nocomposer: ['Not signed in?', 'warn'],
  reload: ['Reload tab', 'bad'],
  error: ['Unreachable', 'bad'],
};

function renderSeatStatus(tabId) {
  const el = $(`.seat[data-tab="${tabId}"] .seat-status`);
  const seat = state.seats.get(tabId);
  if (!el || !seat) return;
  const [label, cls] = STATUS[seat.status] || STATUS.checking;
  el.className = `seat-status ${cls}`;
  el.textContent = label;
  el.title = seat.status === 'nocomposer' ? 'The chat input was not found. Sign in or open a chat in this tab, then rescan.' : seat.error || '';
}

function renderSeats() {
  const style = getStyle(state.styleId);
  $('#noTabs').classList.toggle('hidden', state.order.length > 0);
  $('#seats').innerHTML = state.order.map((tabId, idx) => {
    const t = state.tabs.find((x) => x.tabId === tabId);
    const s = state.seats.get(tabId);
    if (!t || !s) return '';
    return `
    <div class="seat ${s.include ? 'on' : ''}" data-tab="${tabId}">
      <div class="seat-head">
        <input type="checkbox" data-k="include" ${s.include ? 'checked' : ''} aria-label="Include this tab">
        <span class="site-dot" style="background:${t.site.color}">${t.site.glyph}</span>
        <div class="t"><b>${e(s.name || t.site.name)} <span class="muted">· ${e(s.role || '')}</span></b><small>${e(t.site.name)} · ${e(t.title)}</small></div>
        <span class="seat-status warn">Checking…</span>
        <button class="btn ghost sm" data-act="focus" title="Show this tab">↗</button>
        <div class="seat-move"><button class="btn ghost sm" data-act="up" ${idx === 0 ? 'disabled' : ''} title="Move up">▲</button><button class="btn ghost sm" data-act="down" ${idx === state.order.length - 1 ? 'disabled' : ''} title="Move down">▼</button></div>
      </div>
      <div class="seat-body">
        <label class="field"><span>Name in the meeting</span><input type="text" data-k="name" value="${e(s.name)}"></label>
        <label class="field"><span>Role</span><input type="text" data-k="role" list="roles-${tabId}" value="${e(s.role)}"><datalist id="roles-${tabId}">${style.roles.map((r) => `<option value="${e(r)}">`).join('')}</datalist></label>
        <label class="field"><span>Specialization</span><input type="text" data-k="specialization" value="${e(s.specialization)}" placeholder="e.g. unit economics, print production, 19th-century novels"></label>
        <label class="field"><span>Persona / voice</span><input type="text" data-k="persona" value="${e(s.persona)}" placeholder="e.g. a famous critic, a character from the book, a blunt CFO"></label>
        <label class="field"><span>Persona from your library</span><select data-k="personaId"><option value="">None: enter your own</option>${readyPersonas().map((p) => `<option value="${p.id}" ${s.personaId === p.id ? 'selected' : ''}>${e(p.name)} · ${e(p.role)}</option>`).join('')}</select></label>
        <label class="toggle"><input type="radio" name="facilitator" data-k="facilitator" ${s.facilitator ? 'checked' : ''}> Facilitator: keeps the whiteboard and summaries</label>
        <label class="field"><span>Voice <small>(read-aloud)</small></span><div class="row"><select data-k="voiceId" class="grow"><option value="">Auto: suits the persona</option>${state.voices.map((v) => `<option value="${e(v.id)}" ${s.voiceId === v.id ? 'selected' : ''}>${e(v.name)} · ${e(v.lang)}</option>`).join('')}</select><button type="button" class="btn sm" data-preview="${tabId}" title="Hear this voice">▶</button></div></label>
        <label class="field full"><span>Special instructions</span><textarea data-k="instructions" rows="2" placeholder="Anything only this participant should know or do">${e(s.instructions)}</textarea></label>
        <label class="toggle full"><input type="checkbox" data-k="freshChat" ${s.freshChat ? 'checked' : ''}> Start a new conversation in this tab (otherwise the meeting continues the chat already open)</label>
      </div>
    </div>`;
  }).join('');
  state.order.forEach(renderSeatStatus);
}

function bindSeats() {
  $('#seats').addEventListener('input', (ev) => {
    const card = ev.target.closest('.seat'); const k = ev.target.dataset.k; if (!card || !k) return;
    const seat = state.seats.get(+card.dataset.tab);
    seat[k] = ['checkbox', 'radio'].includes(ev.target.type) ? ev.target.checked : ev.target.value;
    if (k === 'facilitator' && seat.facilitator) state.seats.forEach((x) => { if (x !== seat) x.facilitator = false; });
    if (k === 'voiceId') seat.voiceId = seat.voiceId || null;
    if (k === 'personaId') { seat.personaId = seat.personaId || null; seat.voiceId = null; const p = getPersona(seat.personaId); if (p) Object.assign(seat, { role: p.role, specialization: p.specialization, persona: p.persona }); }
    if (k === 'facilitator' || k === 'personaId') { renderSeats(); renderDocket(); return; }
    if (k === 'include') card.classList.toggle('on', seat.include);
    if (k === 'name' || k === 'role') card.querySelector('.t b').innerHTML = `${e(seat.name)} <span class="muted">· ${e(seat.role)}</span>`;
    renderDocket();
  });
  $('#seats').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const tabId = +b.closest('.seat').dataset.tab;
    const i = state.order.indexOf(tabId);
    if (b.dataset.act === 'focus') { const tab = await chrome.tabs.update(tabId, { active: true }); chrome.windows.update(tab.windowId, { focused: true }); }
    if (b.dataset.act === 'up' && i > 0) { [state.order[i - 1], state.order[i]] = [state.order[i], state.order[i - 1]]; renderSeats(); renderDocket(); }
    if (b.dataset.act === 'down' && i < state.order.length - 1) { [state.order[i + 1], state.order[i]] = [state.order[i], state.order[i + 1]]; renderSeats(); renderDocket(); }
  });
}

/* ---------- Materials ---------- */
const TEXTY = /^(text\/|application\/(json|xml|x-yaml|csv))|\.(md|markdown|txt|csv|json|ya?ml|html?|rtf|tex|srt|fountain)$/i;

async function addFiles(files) {
  for (const f of files) {
    if (f.size > 25 * 1024 * 1024) { toast(`${f.name} is over 25 MB; skipped`, true); continue; }
    const d = await store.readFileAsDataUrl(f);
    const doc = { id: store.uid('d'), kind: 'file', ...d };
    if ((TEXTY.test(f.type) || TEXTY.test(f.name)) && f.size <= 200 * 1024) doc.text = await f.text();
    state.docs.push(doc);
  }
  renderDocs(); renderDocket();
}

function fmtSize(n) { return n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB'; }

function renderDocs() {
  const ic = { text: '¶', file: '⎙', link: '🔗' };
  $('#docs').innerHTML = state.docs.map((d) => `
    <li data-id="${d.id}"><span class="kind">${ic[d.kind]}</span>
      <div class="grow"><b>${e(d.name)}</b><small>${d.kind === 'text' ? `${d.content.length.toLocaleString()} characters, sent inline` : d.kind === 'file' ? `${e(d.type)} · ${fmtSize(d.size)}${d.text ? ' · also inlined as text' : ''}` : e(d.url)}</small></div>
      <button class="btn ghost sm danger" data-del="${d.id}" aria-label="Remove">✕</button></li>`).join('');
}

function bindMaterials() {
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
    $$('.tabpane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== t.dataset.tab));
  }));
  $('#addText').addEventListener('click', () => {
    const content = $('#docText').value.trim();
    if (!content) return toast('Paste some text first', true);
    state.docs.push({ id: store.uid('d'), kind: 'text', name: $('#docName').value.trim() || `Document ${state.docs.length + 1}`, content });
    $('#docText').value = ''; $('#docName').value = '';
    renderDocs(); renderDocket();
  });
  $('#addLink').addEventListener('click', () => {
    const url = $('#linkUrl').value.trim();
    if (!/^https?:\/\//.test(url)) return toast('Enter a full http(s) link', true);
    state.docs.push({ id: store.uid('d'), kind: 'link', url, name: $('#linkName').value.trim() || url });
    $('#linkUrl').value = ''; $('#linkName').value = '';
    renderDocs(); renderDocket();
  });
  $('#fileInput').addEventListener('change', (ev) => { addFiles([...ev.target.files]); ev.target.value = ''; });
  const drop = $('#drop');
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); addFiles([...ev.dataTransfer.files]); });
  $('#docs').addEventListener('click', (ev) => {
    const id = ev.target.closest('[data-del]')?.dataset.del; if (!id) return;
    state.docs = state.docs.filter((d) => d.id !== id); renderDocs(); renderDocket();
  });
}

/* ---------- Docket & convene ---------- */
function includedSeats() { return state.order.map((id) => [id, state.seats.get(id)]).filter(([, s]) => s?.include); }

function renderDocket() {
  const s = getStyle(state.styleId);
  const seats = includedSeats();
  $('#docket').innerHTML = `
    <div class="dk-row"><span>Format</span><span>${s.icon} ${e(s.name)}</span></div>
    <div class="dk-row"><span>Chair</span><span>${e($('#chairName').value || 'You')}, ${e($('#chairTitle').value || s.chairTitle)}</span></div>
    <div class="dk-row"><span>Floor</span><span>${FLOOR_MODES[$('#floor').value]?.label || ''}</span></div>
    <div class="dk-row"><span>Materials</span><span>${state.docs.length || 'None'}</span></div>
    <div class="dk-seats">${seats.length ? seats.map(([id, x], i) => {
      const t = state.tabs.find((y) => y.tabId === id);
      return `<div class="dk-seat"><span class="site-dot" style="background:${SEAT_COLORS[i % SEAT_COLORS.length]}">${e((x.name || '?')[0].toUpperCase())}</span><div class="grow"><b>${e(x.name)}</b> <small>${e(x.role)} · ${t?.site.name}</small></div></div>`;
    }).join('') : '<span class="muted">No participants selected</span>'}</div>`;
  const ok = seats.length > 0;
  $('#convene').disabled = !ok;
  $('#conveneHint').textContent = ok ? `Each participant receives a briefing with its role, the rules and the materials. ${seats.some(([, x]) => x.freshChat) ? 'Tabs marked "new conversation" will be reset first.' : ''}` : 'Select at least one AI tab to convene.';
}

async function convene() {
  const seats = includedSeats();
  const names = seats.map(([, s]) => s.name.trim().toLowerCase());
  if (names.some((n) => !n)) return toast('Every participant needs a name', true);
  if (new Set(names).size !== names.length) return toast('Participant names must be unique (they are used for @mentions)', true);
  if (!seats.some(([, x]) => x.facilitator)) seats[0][1].facilitator = true;
  const s = getStyle(state.styleId);
  const chairName = $('#chairName').value.trim() || 'Chair';
  await store.setPrefs({ chairName });
  const meeting = {
    id: store.uid('m'),
    createdAt: Date.now(),
    status: 'convening',
    styleId: state.styleId,
    title: $('#title').value.trim() || `${s.name} meeting`,
    objective: $('#objective').value.trim(),
    agenda: $('#agenda').value.split('\n').map((x) => x.trim()).filter(Boolean).map((text) => ({ id: store.uid('a'), text, done: false })),
    chair: { name: chairName, title: $('#chairTitle').value.trim() || s.chairTitle },
    seats: seats.map(([tabId, x], i) => {
      const t = state.tabs.find((y) => y.tabId === tabId);
      return { id: store.uid('s'), tabId, site: t.site.id, name: x.name.trim(), role: x.role.trim(), specialization: x.specialization.trim(), persona: x.persona.trim(), instructions: x.instructions.trim(), freshChat: x.freshChat, personaId: x.personaId || null, facilitator: !!x.facilitator, turns: 0, voice: { ...defaultVoiceFor(i, getPersona(x.personaId), state.voices), ...(x.voiceId ? { voiceId: x.voiceId } : {}) }, color: SEAT_COLORS[i % SEAT_COLORS.length], cursor: 0, briefed: false };
    }),
    docs: state.docs,
    settings: {
      floor: $('#floor').value,
      crossCap: Math.max(0, +$('#crossCap').value || 0),
      maxWords: Math.max(30, +$('#maxWords').value || 200),
      timeoutSec: Math.max(30, +$('#timeout').value || 600),
      stallSec: Math.max(20, +$('#stallSec').value || 75),
      autoNudge: $('#autoNudge').checked,
      extraRules: $('#extraRules').value.trim(),
    },
    transcript: [],
    lists: [],
    votes: [],
  };
  await store.saveMeeting(meeting);
  location.href = `meeting.html?id=${meeting.id}&convene=1`;
}

/* ---------- Recent meetings ---------- */
async function renderRecent() {
  const list = await store.listMeetings();
  const restoreRow = `<div class="menu-item" data-restore><span style="font-size:18px">▲</span><div class="grow"><b>Restore from Google Drive</b><small>Bring back meetings saved to Drive that aren't on this machine</small></div></div>`;
  const importRow = `<div class="menu-item" data-import><span style="font-size:18px">⤒</span><div class="grow"><b>Import a meeting file…</b><small>A .conclave.json, or minutes .md (add the pickups .json to rebuild)</small></div></div>`;
  $('#recentMenu').innerHTML = (list.length ? list.map((m) => `
    <div class="menu-item" data-id="${m.id}" data-status="${m.status || ''}"><span style="font-size:18px">${getStyle(m.styleId).icon}</span>
      <div class="grow"><b>${e(m.title)}</b><small>${getStyle(m.styleId).name} · ${m.seats} participants · ${new Date(m.updatedAt).toLocaleString()}</small></div>
      <button class="btn ghost sm" data-export="${m.id}" title="Save this meeting as a file you can import elsewhere">⤓ Export</button><button class="btn ghost sm" data-resume="${m.id}" title="Resume with pickup notes">↻ Resume</button><button class="btn ghost sm danger" data-del="${m.id}" title="Delete">✕</button></div>`).join('') : '<div class="menu-empty">No meetings yet</div>') + importRow + restoreRow;
}

/** Import a meeting exported with "Export meeting file". Seats are reattached to open chats when resumed. */
async function importMeetingFiles(files) {
  const md = files.find((f) => /\.md$/i.test(f.name));
  if (md) {
    const parsed = parseMinutes(await md.text());
    if (!parsed) return toast('That is not a Conclave minutes file', true);
    let pickups = null;
    const pj = files.find((f) => /\.json$/i.test(f.name));
    if (pj) { try { pickups = JSON.parse(await pj.text()); } catch { /* ignore a bad pickups file */ } }
    const m = meetingFromMinutes(parsed, pickups, (p) => store.uid(p));
    await store.saveMeeting(m);
    await renderRecent();
    return toast(`Rebuilt "${m.title}" from the minutes${pickups ? ' and pickups' : ''}. Use ↻ Resume to continue it.`);
  }
  return importMeetingFile(files.find((f) => /\.json$/i.test(f.name)) || files[0]);
}

async function importMeetingFile(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast('That file is not valid JSON', true); }
  const isMeeting = data.format === 'conclave-meeting' || (Array.isArray(data.seats) && Array.isArray(data.transcript));
  if (!isMeeting) return toast(data.pickups ? 'That is the pickups file. Import the .conclave.json from Export instead.' : 'This is not a Conclave meeting file', true);
  const map = {};
  const seats = (data.seats || []).map((x) => { const nid = store.uid('s'); map[x.id] = nid; return { ...x, id: nid, tabId: null, cursor: 0, briefed: false, removed: false, muted: false, freshChat: false, turns: 0 }; });
  const remap = (id) => (id && map[id]) || (id === 'chair' ? 'chair' : null);
  const { format, formatVersion, exportedAt, ...rest } = data;
  const m = {
    ...rest, id: store.uid('m'), createdAt: Date.now(), convenedAt: null, status: 'adjourned',
    importedAt: Date.now(), importedFrom: data.id || null, seats,
    lists: (data.lists || []).map((l) => ({ ...l, items: (l.items || []).map((i) => ({ ...i, by: remap(i.by) || 'chair', assignee: remap(i.assignee) })) })),
  };
  await store.saveMeeting(m);
  await renderRecent();
  toast(`Imported "${m.title}". Use ↻ Resume to continue it.`);
}

function bindRecent() {
  const fi = document.createElement('input');
  fi.type = 'file'; fi.accept = '.json,.md,application/json,text/markdown'; fi.multiple = true; fi.hidden = true; fi.id = 'importFile';
  document.body.appendChild(fi);
  fi.addEventListener('change', () => { if (fi.files.length) importMeetingFiles([...fi.files]); fi.value = ''; });
  $('#recentBtn').addEventListener('click', async (ev) => { ev.stopPropagation(); await renderRecent(); $('#recentMenu').classList.toggle('hidden'); });
  document.addEventListener('click', () => $('#recentMenu').classList.add('hidden'));
  $('#recentMenu').addEventListener('click', async (ev) => {
    ev.stopPropagation();
    if (ev.target.closest('[data-import]')) { $('#importFile').click(); return; }
    if (ev.target.closest('[data-restore]')) { restoreFromDrive(); return; }
    const exp = ev.target.closest('[data-export]');
    if (exp) { await exportMeetingFile(exp.dataset.export); return; }
    const res = ev.target.closest('[data-resume]');
    if (res) { await resumeMeeting(res.dataset.resume); return; }
    const del = ev.target.closest('[data-del]');
    if (del) { if (confirm('Delete this meeting and its transcript?')) { await store.deleteMeeting(del.dataset.del); renderRecent(); } return; }
    const item = ev.target.closest('[data-id]');
    // A finished meeting's chats are gone from this browser session, so resume it into a live room instead.
    if (item && ['adjourned', 'adjourning'].includes(item.dataset.status)) return resumeMeeting(item.dataset.id);
    if (item) location.href = `meeting.html?id=${item.dataset.id}`;
  });
}

/** Restore meetings whose backups are in Drive but aren't on this machine. Meetings already here are left alone. */
async function restoreFromDrive() {
  let files;
  try { files = await listBackups(); }
  catch (err) { return toast('Connect Google Drive first (a meeting\'s Materials tab), then restore', true); }
  const local = new Set((await store.listMeetings()).map((m) => m.id));
  let n = 0, failed = 0;
  for (const f of files) {
    const id = (f.name.match(/^conclave-meeting-(m[a-z0-9]+)\.conclave\.json$/) || [])[1];
    if (!id || local.has(id)) continue;
    try {
      const m = JSON.parse(await downloadFile(f.id));
      m.drive = { ...(m.drive || {}), backupFileId: f.id };
      await store.saveMeeting(m);
      n++;
    } catch { failed++; }
  }
  await renderRecent();
  toast(n ? `Restored ${n} meeting${n === 1 ? '' : 's'} from Google Drive${failed ? ` (${failed} could not be read)` : ''}` : (failed ? `${failed} backups could not be read` : 'Nothing new to restore from Google Drive'), !!failed && !n);
}

/** Save a meeting as a .conclave.json file (the importable format) without opening it. */
async function exportMeetingFile(id) {
  const m = await store.getMeeting(id);
  if (!m) return toast('Meeting not found', true);
  const body = JSON.stringify({ format: 'conclave-meeting', formatVersion: 1, exportedAt: new Date().toISOString(), ...m }, null, 2);
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${(m.title || 'meeting').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.conclave.json` });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('Meeting file saved. Import it on another machine from Recent meetings.');
}

/** The earlier discussion, kept on screen and kept out of the new digests (participants get it as a document). */
function earlierHistory(old) {
  const names = Object.fromEntries((old.seats || []).map((s) => [s.id, s.name]));
  const rows = (old.transcript || []).filter((m) => !m.private && m.kind !== 'pass').map((m) => ({ ...m, history: true }));
  if (rows.length) rows.push({ id: store.uid('x'), ts: Date.now(), from: 'system', kind: 'system', text: `Resumed. Earlier discussion (${rows.length} entries) is above, and every participant has it as a document.`, history: true, attachments: [] });
  return rows;
}

/** A transcript document for the briefing: the whole record as a file, and its most recent part inline. */
function withTranscriptDoc(old) {
  const names = Object.fromEntries((old.seats || []).map((s) => [s.id, s.name]));
  const md = transcriptMarkdown({ ...old, transcript: (old.transcript || []) }, (id) => names[id] || 'Unknown');
  const docs = (old.docs || []).filter((d) => !(d.kind === 'file' && /earlier transcript\.md$/.test(d.name)));
  const b64 = btoa(unescape(encodeURIComponent(md)));
  docs.push({ id: store.uid('d'), kind: 'file', name: `${old.title} · earlier transcript.md`, type: 'text/markdown', size: md.length, dataUrl: `data:text/markdown;base64,${b64}`, text: `[Only the most recent part is pasted here. The whole earlier transcript is the attached file.]\n\n${md.slice(-6000)}` });
  return docs;
}

/** Start a new meeting from an old one: same seats, board, lists and assets; each seat gets its pickup note. */
async function resumeMeeting(id) {
  const old = await store.getMeeting(id);
  if (!old) return toast('Meeting not found', true);
  const map = {};
  // Reattach seats to the AI chats open now: keep a seat's own tab if it is still open, otherwise take the
  // next open chat for the same service. Anything left over shows as "Tab closed" and can be reconnected.
  const open = await listAiTabs().catch(() => []);
  const used = new Set();
  const tabFor = new Array(old.seats.length).fill(null);
  old.seats.forEach((x, i) => { const t = open.find((o) => o.tabId === x.tabId && !used.has(o.tabId)); if (t) { tabFor[i] = t.tabId; used.add(t.tabId); } });
  old.seats.forEach((x, i) => { if (tabFor[i]) return; const t = open.find((o) => o.site.id === x.site && !used.has(o.tabId)); if (t) { tabFor[i] = t.tabId; used.add(t.tabId); } });
  const seats = old.seats.map((x, i) => { const nid = store.uid('s'); map[x.id] = nid; return { ...x, id: nid, tabId: tabFor[i], cursor: 0, briefed: false, removed: false, muted: false, freshChat: false, turns: 0 }; });
  const remap = (id) => (id && map[id]) || (id === 'chair' ? 'chair' : null);
  const m = {
    ...old, id: store.uid('m'), createdAt: Date.now(), convenedAt: null, status: 'convening',
    title: `${old.title} (resumed)`, resumedFrom: old.id, seats, transcript: earlierHistory(old), votes: [], chairPickup: null,
    docs: withTranscriptDoc(old),
    agenda: old.agenda.map((a) => ({ ...a, done: false, current: false })),
    lists: old.lists.map((l) => ({ ...l, collecting: false, items: l.items.map((i) => ({ ...i, by: remap(i.by) || 'chair', assignee: remap(i.assignee) })) })),
    assets: old.assets || [], board: old.board || '',
  };
  await store.saveMeeting(m);
  location.href = `meeting.html?id=${m.id}&convene=1`;
}

/* ---------- Init ---------- */
let previewHandle = null;
/** Speak a short sample in the seat's voice so you can choose by ear. */
function previewVoice(tabId) {
  const seat = state.seats.get(tabId);
  if (!seat) return;
  const v = seat.voiceId ? { voiceId: seat.voiceId } : defaultVoiceFor(state.order.indexOf(tabId), getPersona(seat.personaId), state.voices);
  const provider = voiceProvider('browser');
  if (!provider.available()) return toast('This browser has no speech synthesis', true);
  previewHandle?.cancel();
  previewHandle = provider.speak({
    text: `Hello, I'm ${seat.name || 'your participant'}. ${seat.role ? `I am the ${seat.role}.` : ''}`,
    voiceId: v.voiceId, rate: v.rate ?? 1, pitch: v.pitch ?? 1,
    onError: (err) => toast(`Voice error: ${err}`, true),
  });
}

async function loadVoices() {
  try { state.voices = await voiceProvider('browser').listVoices(); } catch { state.voices = []; }
  renderSeats();
}

async function init() {
  renderStyleSelect();
  loadVoices();
  $('#seats').addEventListener('click', (ev) => { const b = ev.target.closest('[data-preview]'); if (b) previewVoice(+b.dataset.preview); });
  renderTemplates();
  const prefs = await store.getPrefs();
  $('#chairName').value = prefs.chairName || '';
  applyStyle('roundtable');
  $('#style').addEventListener('change', (ev) => applyStyle(ev.target.value, { keepFields: true }));
  $('#floor').addEventListener('change', () => { updateFloorHint(); renderDocket(); });
  ['#chairName', '#chairTitle', '#title'].forEach((s) => $(s).addEventListener('input', renderDocket));
  $('#refreshTabs').addEventListener('click', scanTabs);
  $$('[data-open]').forEach((b) => b.addEventListener('click', async () => {
    await chrome.tabs.create({ url: agentOf(b.dataset.open).newChatUrl, active: false });
    toast(`Opened ${agentOf(b.dataset.open).name} in a background tab`);
    setTimeout(scanTabs, 2500);
  }));
  $('#convene').addEventListener('click', convene);
  bindSeats(); bindMaterials(); bindRecent();
  chrome.tabs.onRemoved.addListener(() => scanTabs());
  chrome.tabs.onUpdated.addListener((id, info, tab) => { if (info.status === 'complete' && /chatgpt\.com|openai\.com|claude\.ai|gemini\.google\.com/.test(tab.url || '')) scanTabs(); });
  await scanTabs();
}
init();
