// Conclave 2 room. A thin page: the bridge runs the meeting and streams its state here.
import { renderMarkdown, escapeHtml as esc } from '/lib/markdown.js';
import { STYLES, TEMPLATES, FLOOR_MODES, getStyle } from '/lib/styles.js';
import { readyPersonas, getPersona } from '/lib/personas.js';
import { voiceProvider, stripMarkdown, defaultVoiceFor } from '/lib/voice/index.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const topExtra = $('#topExtra');
let STATE = null; // /api/state
let es = null;

async function api(path, opts = {}) {
  const r = await fetch(`/api/${path}`, { ...opts, headers: { 'content-type': 'application/json', 'x-conclave': '1', ...(opts.headers || {}) }, body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body });
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data?.error || `Request failed (${r.status})`);
  return data;
}
const post = (p, body = {}) => api(p, { method: 'POST', body });

function toast(text, err = false) {
  const t = $('#toast');
  t.textContent = text; t.className = `toast${err ? ' err' : ''}`;
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), err ? 6000 : 3000);
}

const provColor = (id) => STATE?.providers.find((p) => p.id === id)?.color || '#888';
const provName = (id) => { const p = STATE?.providers.find((x) => x.id === id); return p ? (p.id === 'codex' ? 'ChatGPT · Codex' : p.app) : id; };
function avatar(seat) {
  const pr = seat?.personaId ? getPersona(seat.personaId) : null;
  const img = pr ? `background-image:url('/personas/${pr.id}.jpg'),none;` : '';
  return `<span class="ava" style="background-color:${provColor(seat?.provider)};${img}" data-ava>${esc((seat?.name || '?')[0].toUpperCase())}</span>`;
}
// hide initials when a persona thumbnail loads; drop the thumbnail when it is missing
function fixAvatars(root) {
  for (const el of $$('[data-ava]', root)) {
    const m = /url\('([^']+)'\)/.exec(el.getAttribute('style') || '');
    if (!m || el.dataset.checked) continue;
    el.dataset.checked = '1';
    const im = new Image();
    im.onload = () => { el.textContent = ''; };
    im.onerror = () => { el.style.backgroundImage = 'none'; };
    im.src = m[1];
  }
}

// ======================================================================= home

const draft = { templateId: null, styleId: 'roundtable', title: '', objective: '', agenda: '', chair: { name: '', title: '' }, seats: [], docs: [], settings: { floor: '', maxWords: 80, crossCap: 3 } };

function seatFromProvider(provider, extra = {}) {
  const p = STATE.providers.find((x) => x.id === provider);
  return { provider, name: '', role: '', specialization: '', persona: '', personaId: '', instructions: '', model: '', facilitator: false, _ph: p?.name || provider, ...extra };
}

function applyTemplate(id) {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return;
  const order = ['claude', 'codex', 'gemini'].filter((p) => STATE.health?.[p]?.ok !== false);
  const pool = order.length ? order : ['claude', 'codex', 'gemini'];
  draft.templateId = id; draft.styleId = t.styleId; draft.title = t.title; draft.agenda = t.agenda;
  draft.seats = t.seats.map((s, i) => seatFromProvider(pool[i % pool.length], { ...s, personaId: s.personaId || '', name: s.personaId ? getPersona(s.personaId)?.name || '' : '' }));
  renderHome();
}

async function loadState() { STATE = await api('state'); return STATE; }

async function renderHome() {
  topExtra.innerHTML = '';
  if (!STATE) await loadState();
  if (!draft.chair.name) draft.chair.name = STATE.config.chairName || '';
  if (!draft.seats.length) draft.seats = ['claude', 'codex', 'gemini'].map((p) => seatFromProvider(p));
  const style = getStyle(draft.styleId) || STYLES[0];
  const personas = readyPersonas();
  const roles = style.roles || [];
  const h = STATE.health;
  app.innerHTML = `
  <div class="home">
    <div>
      <div class="card">
        <h2>New meeting</h2>
        <div class="chips">${TEMPLATES.map((t) => `<button class="chip ${draft.templateId === t.id ? 'on' : ''}" data-tpl="${t.id}">${esc(t.name)}</button>`).join('')}</div>
        <div class="row" style="margin-top:10px">
          <label>Meeting style<select id="styleId">${STYLES.map((s) => `<option value="${s.id}" ${s.id === style.id ? 'selected' : ''}>${esc(s.icon + ' ' + s.name)}</option>`).join('')}</select></label>
          <label>Floor<select id="floor">${Object.entries(FLOOR_MODES).map(([k, v]) => `<option value="${k}" ${(draft.settings.floor || style.floor) === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
        </div>
        <p class="style-desc">${esc(style.description)} <i>Best for: ${esc(style.bestFor || '')}</i></p>
        <label>Title<input id="title" value="${esc(draft.title)}" placeholder="What is this meeting about?"></label>
        <label>Objective<input id="objective" value="${esc(draft.objective)}" placeholder="What should we have at the end?"></label>
        <label>Agenda (one item per line)<textarea id="agenda" rows="3">${esc(draft.agenda)}</textarea></label>
        <div class="row">
          <label>Your name (chair)<input id="chairName" value="${esc(draft.chair.name)}" placeholder="Dan"></label>
          <label>Your title<input id="chairTitle" value="${esc(draft.chair.title)}" placeholder="${esc(style.chairTitle)}"></label>
        </div>
      </div>
      <div class="card">
        <h2>Seats</h2>
        <datalist id="roles">${roles.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
        <div id="seatList">${draft.seats.map((s, i) => `
          <div class="seat-edit" data-i="${i}">
            <div class="hd">
              <select data-k="provider" style="width:auto">${STATE.providers.map((p) => `<option value="${p.id}" ${p.id === s.provider ? 'selected' : ''}>${esc(p.id === 'codex' ? 'ChatGPT (Codex)' : p.name)}${h && h[p.id] && !h[p.id].ok ? ' ⚠' : ''}</option>`).join('')}</select>
              <input data-k="name" value="${esc(s.name)}" placeholder="Name (default: ${esc(s.personaId ? getPersona(s.personaId)?.name : s._ph || 'AI')})">
              <label style="margin:0;display:flex;gap:4px;align-items:center;white-space:nowrap"><input type="radio" name="facil" data-k="facilitator" ${s.facilitator ? 'checked' : ''} style="width:auto">Facilitator</label>
              <button class="small danger" data-del="${i}" title="Remove seat">✕</button>
            </div>
            <div class="row">
              <label>Persona<select data-k="personaId"><option value="">None</option>${personas.map((p) => `<option value="${p.id}" ${p.id === s.personaId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
              <label>Role<input data-k="role" list="roles" value="${esc(s.role)}" placeholder="${esc(roles[i % (roles.length || 1)] || 'Participant')}"></label>
              <label>Model (optional)<input data-k="model" value="${esc(s.model)}" placeholder="app default"></label>
            </div>
            <div class="row">
              <label>Specialization<input data-k="specialization" value="${esc(s.specialization)}"></label>
              <label>Instructions<input data-k="instructions" value="${esc(s.instructions)}" placeholder="Anything this seat should know or do"></label>
            </div>
          </div>`).join('')}</div>
        <div class="row" style="justify-content:flex-start">
          ${STATE.providers.map((p) => `<button class="small" data-add="${p.id}" style="flex:none">+ ${esc(p.id === 'codex' ? 'ChatGPT (Codex)' : p.name)}</button>`).join('')}
        </div>
      </div>
      <div class="card">
        <h2>Materials</h2>
        <div id="docList">${draft.docs.map((d, i) => `<div class="doc-item"><span class="grow">${d.url ? '🔗' : '📄'} ${esc(d.name)} <span class="muted">${d.url ? esc(d.url) : `${d.content.length.toLocaleString()} characters`}</span></span><button class="small danger" data-deldoc="${i}">✕</button></div>`).join('') || '<p class="muted">Text, Markdown and links are given to every seat in its briefing.</p>'}</div>
        <div class="row">
          <label>Add text files<input type="file" id="docFiles" multiple accept=".txt,.md,.markdown,.csv,.json,.html,.rtf,text/*"></label>
          <label>Add a link<input id="docLink" placeholder="https://…"></label>
        </div>
        <label>Or paste text<textarea id="docPaste" rows="2" placeholder="Paste a draft, brief or notes, then press Add"></textarea></label>
        <button class="small" id="addPaste">Add pasted text</button>
      </div>
      <div class="card">
        <div class="row">
          <label>Words per turn (after the opening)<input id="maxWords" type="number" min="30" max="1000" value="${draft.settings.maxWords}"></label>
          <label>Cross-talk cap (follow-on replies per message)<input id="crossCap" type="number" min="0" max="20" value="${draft.settings.crossCap}"></label>
        </div>
        <div style="margin-top:12px;display:flex;justify-content:flex-end"><button class="primary" id="convene">Convene meeting</button></div>
      </div>
    </div>
    <div>
      <div class="card">
        <h2>AI apps on this computer</h2>
        <ul class="health">${STATE.providers.filter((p) => p.id !== 'demo').map((p) => {
          const r = h?.[p.id];
          return `<li><span class="prov"><i style="background:${p.color}"></i>${esc(p.app)}</span> ${!r ? '<span class="muted">checking…</span>' : r.ok ? `<span style="color:var(--ok)">✓</span> <span class="muted">${esc(r.version || '')}</span>` : `<span style="color:var(--err)">✗</span><div class="bad">${esc(r.error)}</div>`}</li>`;
        }).join('')}</ul>
        <p class="muted" style="font-size:12px">Each seat runs through its app's command-line program with your own sign-in. Sign in once by running the app in a terminal.</p>
        <button class="small" id="recheck">Check again</button>
      </div>
      <div class="card">
        <h2>Save folder</h2>
        <code style="font-size:12px;word-break:break-all">${esc(STATE.config.dataDir)}</code>
        ${STATE.saveError ? `<p class="bad" style="color:var(--err)">${esc(STATE.saveError)}</p>` : ''}
        <p class="muted" style="font-size:12px">${STATE.drives.length ? `Google Drive found: ${STATE.drives.map(esc).join(', ')}.` : 'Google Drive for desktop was not found. Install it to sync meetings, or pick any folder.'} Meetings (JSON) and minutes (Markdown) are written here.</p>
        <label>Change folder<input id="dataDir" value="${esc(STATE.config.dataDir)}"></label>
        <div class="row" style="justify-content:flex-start">
          ${STATE.drives.map((d) => `<button class="small" data-drive="${esc(d)}" style="flex:none">Use ${esc(d)}</button>`).join('')}
          <button class="small" id="saveDir" style="flex:none">Save</button>
          <button class="small" id="openDir" style="flex:none">Open folder</button>
        </div>
        <label>Time limit per turn (seconds)<input id="timeoutSec" type="number" min="30" max="1800" value="${STATE.config.timeoutSec}"></label>
      </div>
      <div class="card">
        <h2>Meetings</h2>
        <ul class="recent">${STATE.meetings.map((m) => `
          <li><div class="grow"><b>${esc(m.title)}</b><span class="muted" style="font-size:12px">${new Date(m.updatedAt).toLocaleString()} · ${m.messages} messages · ${m.seats.map((s) => esc(s.name)).join(', ')}</span></div>
          <span class="pill ${m.status}">${esc(m.status)}</span>
          <a href="#/m/${m.id}"><button class="small">Open</button></a>
          <a href="/api/meetings/${m.id}/export" download><button class="small" title="Export .conclave.json">⤓</button></a>
          <button class="small danger" data-delm="${m.id}" title="Delete">✕</button></li>`).join('') || '<li class="muted">No meetings yet.</li>'}</ul>
        <label>Import a meeting (.conclave.json from Conclave 1 or 2, or minutes .md with its pickups .json)<input type="file" id="importFile" multiple accept=".json,.md"></label>
      </div>
    </div>
  </div>`;
  bindHome();
}

function readDraft() {
  draft.styleId = $('#styleId').value; draft.settings.floor = $('#floor').value;
  draft.title = $('#title').value; draft.objective = $('#objective').value; draft.agenda = $('#agenda').value;
  draft.chair = { name: $('#chairName').value, title: $('#chairTitle').value };
  draft.settings.maxWords = Number($('#maxWords').value) || 80; draft.settings.crossCap = Number($('#crossCap').value) || 0;
  for (const el of $$('.seat-edit')) {
    const s = draft.seats[+el.dataset.i];
    for (const inp of $$('[data-k]', el)) s[inp.dataset.k] = inp.type === 'radio' ? inp.checked : inp.value;
  }
}

function bindHome() {
  app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tpl) { readDraft(); applyTemplate(b.dataset.tpl); return; }
    if (b.dataset.add) { readDraft(); draft.seats.push(seatFromProvider(b.dataset.add)); renderHome(); return; }
    if (b.dataset.del) { readDraft(); draft.seats.splice(+b.dataset.del, 1); renderHome(); return; }
    if (b.dataset.deldoc) { readDraft(); draft.docs.splice(+b.dataset.deldoc, 1); renderHome(); return; }
    if (b.dataset.drive) { $('#dataDir').value = b.dataset.drive.replace(/[\\/]$/, '') + (b.dataset.drive.includes('\\') ? '\\' : '/') + 'Conclave'; return; }
    if (b.dataset.delm) { if (!confirm('Delete this meeting? Its minutes files are kept.')) return; await api(`meetings/${b.dataset.delm}`, { method: 'DELETE' }); await loadState(); readDraft(); renderHome(); return; }
    if (b.id === 'addPaste') { readDraft(); const t = $('#docPaste').value.trim(); if (t) { draft.docs.push({ name: `Pasted text ${draft.docs.length + 1}`, content: t }); renderHome(); } return; }
    if (b.id === 'recheck') { b.disabled = true; b.textContent = 'Checking…'; STATE.health = await post('check'); readDraft(); renderHome(); return; }
    if (b.id === 'saveDir') {
      try { await post('config', { dataDir: $('#dataDir').value.trim(), timeoutSec: Number($('#timeoutSec').value) }); await loadState(); readDraft(); renderHome(); toast('Saved'); } catch (err) { toast(err.message, true); }
      return;
    }
    if (b.id === 'openDir') { post('open-folder'); return; }
    if (b.id === 'convene') {
      readDraft();
      const link = $('#docLink').value.trim();
      if (link) draft.docs.push({ name: link, url: link });
      if (!draft.seats.length) return toast('Add at least one seat', true);
      const missing = draft.seats.filter((s) => STATE.health?.[s.provider] && !STATE.health[s.provider].ok);
      if (missing.length && !confirm(`${[...new Set(missing.map((s) => provName(s.provider)))].join(', ')} did not pass the check. Convene anyway?`)) return;
      b.disabled = true;
      try {
        if (draft.chair.name) post('config', { chairName: draft.chair.name }).catch(() => {});
        const { id } = await post('meetings', { ...draft, seats: draft.seats.map(({ _ph, ...s }) => s) });
        location.hash = `#/m/${id}`;
      } catch (err) { b.disabled = false; toast(err.message, true); }
    }
  };
  $('#styleId').onchange = () => { readDraft(); draft.settings.floor = (getStyle(draft.styleId) || {}).floor; renderHome(); };
  $('#timeoutSec').onchange = () => post('config', { timeoutSec: Number($('#timeoutSec').value) }).catch((e) => toast(e.message, true));
  $('#docFiles').onchange = async (e) => {
    readDraft();
    for (const f of e.target.files) draft.docs.push({ name: f.name, content: await f.text() });
    renderHome();
  };
  $('#importFile').onchange = async (e) => {
    const files = [...e.target.files];
    try {
      const md = files.find((f) => /\.md$/i.test(f.name));
      let res;
      if (md) {
        const pj = files.find((f) => /\.json$/i.test(f.name));
        let pickups = null;
        if (pj) { try { pickups = JSON.parse(await pj.text()); } catch { /* ignore */ } }
        res = await post('import', { minutes: await md.text(), pickups });
      } else {
        const data = JSON.parse(await files[0].text());
        if (data.pickups && !data.transcript) throw new Error('That is the pickups file. Choose the minutes .md together with it, or the .conclave.json export.');
        res = await post('import', { meeting: data });
      }
      location.hash = `#/m/${res.id}`;
    } catch (err) { toast(err.message, true); }
  };
}

// ======================================================================= room

let M = null;           // current meeting
let sideTab = 'board';
const expanded = new Set();
let reading = null;     // {id, handle}
let autoRead = false;
const readQueue = [];
let lastSeen = 0;
let voices = [];

const seatOf = (id) => M?.seats.find((s) => s.id === id);
const nameOf = (id) => (id === 'chair' ? M.chair.name : id === 'system' ? 'Clerk' : seatOf(id)?.name || 'Unknown');

async function openRoom(id) {
  if (!STATE) await loadState();
  es?.close();
  M = null; lastSeen = 0;
  app.innerHTML = `
  <div class="room">
    <section class="seats" id="seats"></section>
    <section>
      <div class="feedwrap"><div id="feed"></div><div class="typing" id="typing"></div></div>
      <div class="composer">
        <textarea id="input" placeholder="Speak to the room. @Name gives someone the floor, @all addresses everyone. Enter sends, Shift+Enter for a new line."></textarea>
        <div class="row"><div class="mentions" id="mentions"></div><button class="primary" id="send">Send</button></div>
      </div>
    </section>
    <section class="side"><div class="tabs" id="tabs"></div><div class="pane" id="pane"></div></section>
  </div>`;
  bindRoom();
  es = new EventSource(`/api/events?meeting=${encodeURIComponent(id)}`);
  es.addEventListener('meeting', (ev) => { M = JSON.parse(ev.data); renderRoom(); });
  es.onerror = () => { $('#typing').textContent = 'Reconnecting to the bridge… (is the Conclave window still open?)'; };
  try { voices = await voiceProvider('browser').listVoices(); } catch { voices = []; }
}

function renderTop() {
  const style = getStyle(M.styleId);
  const open = M.status === 'open';
  topExtra.innerHTML = `
    <b id="mTitle" style="font-size:15px">${esc(M.title)}</b>
    <span class="pill ${M.status}">${esc(style?.name || '')} · ${esc(M.status)}</span>
    <span class="grow"></span>
    <select id="floorSel" style="width:auto" title="Who answers when you speak without @mentioning anyone">${Object.entries(FLOOR_MODES).map(([k, v]) => `<option value="${k}" ${M.settings.floor === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
    <button id="voteBtn">🗳 Vote</button>
    <button id="readBtn" title="Read new replies aloud">${autoRead ? '🔊 Auto-read on' : '🔈 Auto-read'}</button>
    <a href="/api/meetings/${M.id}/minutes" target="_blank"><button>Minutes</button></a>
    <button id="saveMin" title="Write the minutes to the save folder now">Save minutes</button>
    ${open ? '<button id="endBtn" class="danger">Adjourn</button>' : '<button id="resumeBtn" class="primary">Resume</button>'}`;
  $('#floorSel').onchange = (e) => api(`meetings/${M.id}`, { method: 'PATCH', body: { settings: { floor: e.target.value } } });
  $('#voteBtn').onclick = () => openVote();
  $('#readBtn').onclick = () => { autoRead = !autoRead; if (!autoRead) stopReading(); renderTop(); };
  $('#saveMin').onclick = async () => { const r = await post(`meetings/${M.id}/minutes`); toast(`Saved ${r.file}`); };
  $('#endBtn') && ($('#endBtn').onclick = () => { if (confirm('Adjourn? Each seat writes a pickup note, and the minutes are saved.')) post(`meetings/${M.id}/adjourn`); });
  $('#resumeBtn') && ($('#resumeBtn').onclick = () => post(`meetings/${M.id}/convene`));
}

function renderSeats() {
  const el = $('#seats');
  el.innerHTML = M.seats.filter((s) => !s.removed).map((s) => {
    const hand = M.hands.includes(s.id);
    let st = '';
    if (s.status === 'thinking') st = `<div class="st"><span class="spin"></span>Thinking… <span data-since="${s.since}"></span></div>`;
    else if (s.status === 'error') st = `<div class="st err">${esc(s.lastError || 'Error')}</div>`;
    else st = `<div class="st">${s.muted ? 'Muted' : hand ? '✋ Wants the floor' : s.lastMs ? `Ready · last answer ${Math.round(s.lastMs / 1000)}s` : 'Ready'}</div>`;
    return `<div class="seat st-${s.status} ${s.muted ? 'muted' : ''}" data-seat="${s.id}">
      <div class="hd">${avatar(s)}<div class="grow"><div class="nm">${esc(s.name)}${s.facilitator ? ' <span class="pill">facilitator</span>' : ''}</div><div class="rl" title="${esc(s.role)}">${esc(s.role)}</div></div></div>
      <div style="margin-top:6px"><span class="prov"><i style="background:${provColor(s.provider)}"></i>${esc(provName(s.provider))}${s.model ? ' · ' + esc(s.model) : ''}</span></div>
      ${st}
      <div class="acts">
        ${s.status === 'thinking' ? `<button class="small" data-cancel="${s.id}">Cancel</button>` : `<button class="small" data-floor="${s.id}">Give floor</button><button class="small" data-assign="${s.id}" title="Give this seat a piece of work to deliver in full">Assign…</button>`}
        <button class="small" data-mute="${s.id}">${s.muted ? 'Unmute' : 'Mute'}</button>
        ${s.status === 'error' ? `<select class="small" data-swap="${s.id}" style="width:auto;padding:2px" title="Switch this seat to another app">${STATE.providers.map((p) => `<option value="${p.id}" ${p.id === s.provider ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : ''}
      </div></div>`;
  }).join('') + `<div class="row" style="margin-top:6px">${STATE.providers.map((p) => `<button class="small" data-addseat="${p.id}" style="flex:none">+ ${esc(p.name)}</button>`).join('')}</div>`;
  fixAvatars(el);
  const names = M.seats.filter((s) => !s.removed && !s.muted).map((s) => s.name);
  $('#mentions').innerHTML = [...names, 'all'].map((n) => `<button class="small" data-mention="${esc(n)}">@${esc(n)}</button>`).join('');
  const thinking = M.seats.filter((s) => s.status === 'thinking');
  $('#typing').textContent = thinking.length ? `${thinking.map((s) => s.name).join(', ')} ${thinking.length > 1 ? 'are' : 'is'} thinking…` : '';
}

function msgHtml(x) {
  const names = M.seats.map((s) => s.name).concat(M.chair.name);
  if (x.from === 'system' && x.kind === 'error') {
    return `<div class="msg error" data-id="${x.id}">⚠ ${esc(x.text)} ${x.retry && !x.retried ? `<button class="small" data-retry="${x.id}">Retry</button>` : ''}</div>`;
  }
  if (x.from === 'system') return `<div class="msg system" data-id="${x.id}">${renderMarkdown(x.text)}</div>`;
  if (x.kind === 'pass') return `<div class="msg pass" data-id="${x.id}">${esc(x.text)}</div>`;
  const seat = seatOf(x.from);
  const isChair = x.from === 'chair';
  const long = (x.text || '').split(/\s+/).length > 120;
  const open = expanded.has(x.id);
  const body = renderMarkdown(x.text || '', names);
  return `<div class="msg ${isChair ? 'chair' : ''} ${reading?.id === x.id ? 'reading' : ''}" data-id="${x.id}">
    <div class="mhead">${isChair ? `<span class="ava" style="background:var(--accent)">${esc(M.chair.name[0] || 'C')}</span>` : avatar(seat)}
      <b>${esc(nameOf(x.from))}</b><span>${esc(isChair ? M.chair.title : seat?.role || '')}</span>
      <span>· ${new Date(x.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${x.ms ? ` · ${Math.round(x.ms / 1000)}s` : ''}${x.kind === 'ballot' ? ' · ballot' : ''}</span>
      <span class="mtools"><button class="small" data-read="${x.id}" title="Read aloud">🔈</button><button class="small" data-copy="${x.id}" title="Copy">⧉</button></span></div>
    ${x.summary && !open ? `<div class="kp"><b>Key points</b>${renderMarkdown(x.summary)}</div>` : ''}
    <div class="md ${long && !open ? 'clamp' : ''}">${body}</div>
    ${long ? `<button class="more" data-more="${x.id}">${open ? 'Show less' : 'More'}</button>` : ''}
  </div>`;
}

function renderFeed() {
  const feed = $('#feed');
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
  feed.innerHTML = M.transcript.filter((x) => !x.private).map(msgHtml).join('') || '<p class="muted" style="text-align:center">The room is ready.</p>';
  fixAvatars(feed);
  if (nearBottom || !lastSeen) feed.scrollTop = feed.scrollHeight;
  // auto-read new seat replies
  const fresh = M.transcript.filter((x) => x.ts > lastSeen && seatOf(x.from) && x.kind === 'msg');
  if (lastSeen && autoRead) for (const x of fresh) enqueueRead(x.id);
  lastSeen = Math.max(lastSeen || 1, ...M.transcript.map((x) => x.ts));
}

function renderSide() {
  const counts = { board: M.board ? '•' : '', agenda: M.agenda.length, list: M.list.length, actions: M.actions.length, motions: M.motions.length, votes: M.votes.length, assets: M.assets.length };
  const labels = { board: 'Whiteboard', agenda: 'Agenda', list: 'List', actions: 'Actions', motions: 'Motions', votes: 'Votes', assets: 'Assets' };
  $('#tabs').innerHTML = Object.keys(labels).map((k) => `<button class="tab ${sideTab === k ? 'on' : ''}" data-tab="${k}">${labels[k]}${counts[k] ? `<span class="n">${counts[k]}</span>` : ''}</button>`).join('');
  const pane = $('#pane');
  if (sideTab === 'board') {
    if (document.activeElement?.id === 'boardText') return; // don't overwrite while the chair is editing
    pane.innerHTML = `<p class="muted" style="font-size:12px;margin-top:0">The facilitator keeps this up to date with [[BOARD]]. Every seat sees it each turn. You can edit it too.</p><textarea id="boardText" placeholder="Current item, decisions, open questions, positions…">${esc(M.board || '')}</textarea><button class="small" id="saveBoard" style="margin-top:6px">Save whiteboard</button>`;
    return;
  }
  const item = (it, key, extra = '') => `<li class="${it.done ? 'done' : ''}"><input type="checkbox" data-toggle="${key}:${it.id}" ${it.done ? 'checked' : ''}><span class="grow">${esc(it.text)}<small>${esc(nameOf(it.by || 'chair'))}${extra}</small></span></li>`;
  if (sideTab === 'agenda') pane.innerHTML = `<ul class="items">${M.agenda.map((a) => item({ ...a, by: 'chair' }, 'agenda')).join('')}</ul><div class="row" style="margin-top:8px"><input id="newAgenda" placeholder="Add an agenda item"><button class="small" id="addAgenda" style="flex:none">Add</button></div>`;
  if (sideTab === 'list') pane.innerHTML = `<ul class="items">${M.list.map((i) => item(i, 'list')).join('') || '<li class="muted">Seats add items with [[PROPOSE: …]].</li>'}</ul>`;
  if (sideTab === 'actions') pane.innerHTML = `<ul class="items">${M.actions.map((i) => item(i, 'actions')).join('') || '<li class="muted">Seats propose actions with [[ACTION: @Name — task]].</li>'}</ul>`;
  if (sideTab === 'motions') pane.innerHTML = `<ul class="items">${M.motions.map((o) => `<li><span class="grow">${esc(o.text)}<small>${esc(nameOf(o.by))} · ${esc(o.status)}</small></span>${o.status === 'tabled' ? `<button class="small" data-putvote="${o.id}">Put to vote</button>` : ''}</li>`).join('') || '<li class="muted">Seats move motions with [[MOTION: …]].</li>'}</ul>`;
  if (sideTab === 'votes') pane.innerHTML = `<ul class="items">${M.votes.slice().reverse().map((v) => `<li><span class="grow"><b>${esc(v.question)}</b><small>${v.status === 'open' ? `Voting… ${v.ballots.length} of ${M.seats.filter((s) => !s.muted).length} in` : esc(v.options.map((o, i) => `${o}: ${v.result?.scores?.[i] ?? 0}`).join(' · '))}</small></span></li>`).join('') || '<li class="muted">Use 🗳 Vote to open a ballot.</li>'}</ul>`;
  if (sideTab === 'assets') pane.innerHTML = `<ul class="items">${M.assets.map((a) => `<li><span class="grow"><a href="#" data-goto="${a.msgId}">${esc(a.title)}</a><small>${esc(nameOf(a.from))} · ${a.words || 0} words</small></span></li>`).join('') || '<li class="muted">Seats log deliverables with [[ASSET: title]].</li>'}</ul>`;
}

function renderRoom() {
  if (!M) return;
  renderTop(); renderSeats(); renderFeed(); renderSide();
}

setInterval(() => {
  for (const el of $$('[data-since]')) el.textContent = `${Math.max(0, Math.round((Date.now() - Number(el.dataset.since)) / 1000))}s`;
}, 1000);

function send() {
  const input = $('#input');
  const text = input.value.trim();
  if (!text || !M) return;
  input.value = '';
  post(`meetings/${M.id}/say`, { text }).catch((e) => { toast(e.message, true); input.value = text; });
}

function openVote(motion) {
  const dlg = $('#voteDlg');
  const f = dlg.querySelector('form');
  f.reset();
  f.motionId.value = motion?.id || '';
  if (motion) { f.question.value = motion.text; f.options.value = 'Aye\nNo'; }
  dlg.showModal();
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'ok') return;
    const body = { question: f.question.value, options: f.options.value.split('\n').map((s) => s.trim()).filter(Boolean), method: f.method.value, visibility: f.visibility.value, motionId: f.motionId.value || undefined };
    try { await post(`meetings/${M.id}/vote`, body); sideTab = 'votes'; renderSide(); } catch (e) { toast(e.message, true); }
  };
}

// ---- read aloud

function seatVoice(seat) {
  const i = M.seats.indexOf(seat);
  return seat.voice?.voiceId ? seat.voice : defaultVoiceFor(i, seat.personaId ? getPersona(seat.personaId) : null, voices);
}
function stopReading() { reading?.handle?.cancel(); reading = null; readQueue.length = 0; $$('.msg.reading').forEach((e) => e.classList.remove('reading')); }
function enqueueRead(id) { readQueue.push(id); if (!reading) nextRead(); }
function nextRead() {
  const id = readQueue.shift();
  if (!id) { reading = null; return; }
  const x = M.transcript.find((t) => t.id === id);
  const seat = seatOf(x?.from);
  if (!x || !seat) return nextRead();
  const v = seatVoice(seat);
  const prov = voiceProvider(v.providerId);
  if (!prov.available()) return toast('This browser has no speech voices', true);
  reading = { id };
  $(`[data-id="${id}"]`)?.classList.add('reading');
  reading.handle = prov.speak({ text: stripMarkdown(x.summary && !expanded.has(id) ? x.summary : x.text), voiceId: v.voiceId, rate: v.rate, pitch: v.pitch,
    onEnd: () => { $(`[data-id="${id}"]`)?.classList.remove('reading'); reading = null; nextRead(); },
    onError: () => {} });
}

function bindRoom() {
  const input = $('#input');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  $('#send').onclick = send;
  app.onclick = async (e) => {
    const t = e.target;
    const b = t.closest('button, a[data-goto]');
    if (!b || !M) return;
    const d = b.dataset;
    try {
      if (d.mention) { input.value = `${input.value.replace(/\s*$/, '')}${input.value.trim() ? ' ' : ''}@${d.mention} `.trimStart(); input.focus(); }
      else if (d.floor) await post(`meetings/${M.id}/floor`, { seatId: d.floor });
      else if (d.assign) { const work = prompt(`What should ${seatOf(d.assign).name} deliver?`); if (work) await post(`meetings/${M.id}/floor`, { seatId: d.assign, extra: work }); }
      else if (d.cancel) await post(`meetings/${M.id}/cancel`, { seatId: d.cancel });
      else if (d.mute) await post(`meetings/${M.id}/seat`, { seatId: d.mute, muted: !seatOf(d.mute).muted });
      else if (d.retry) await post(`meetings/${M.id}/retry`, { msgId: d.retry });
      else if (d.addseat) { const name = prompt('Name for the new seat (optional):', ''); if (name === null) return; const role = prompt('Role:', 'Participant') || 'Participant'; await post(`meetings/${M.id}/add-seat`, { provider: d.addseat, name, role }); }
      else if (d.more) { expanded.has(d.more) ? expanded.delete(d.more) : expanded.add(d.more); renderFeed(); }
      else if (d.read) { stopReading(); enqueueRead(d.read); }
      else if (d.copy) { await navigator.clipboard.writeText(M.transcript.find((x) => x.id === d.copy)?.text || ''); toast('Copied'); }
      else if (d.tab) { sideTab = d.tab; renderSide(); }
      else if (d.putvote) openVote(M.motions.find((o) => o.id === d.putvote));
      else if (d.goto) { e.preventDefault(); const el = $(`#feed [data-id="${d.goto}"]`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.classList.add('reading'); setTimeout(() => el?.classList.remove('reading'), 1500); }
      else if (b.id === 'saveBoard') { await api(`meetings/${M.id}`, { method: 'PATCH', body: { board: $('#boardText').value } }); toast('Whiteboard saved'); $('#boardText').blur(); }
      else if (b.id === 'addAgenda') { const v = $('#newAgenda').value.trim(); if (v) await api(`meetings/${M.id}`, { method: 'PATCH', body: { addAgenda: v } }); }
    } catch (err) { toast(err.message, true); }
  };
  app.onchange = (e) => {
    const t = e.target;
    if (t.dataset.toggle) { const [key, id] = t.dataset.toggle.split(':'); api(`meetings/${M.id}`, { method: 'PATCH', body: { [key]: { id, done: t.checked } } }); }
    if (t.dataset.swap) post(`meetings/${M.id}/seat`, { seatId: t.dataset.swap, provider: t.value }).then(() => toast('Seat switched. Press Retry on its error to try again.'));
  };
}

// ======================================================================= routing

async function route() {
  stopReading();
  const m = location.hash.match(/^#\/m\/(.+)$/);
  if (m) return openRoom(decodeURIComponent(m[1]));
  es?.close(); es = null;
  await loadState().catch((e) => { app.innerHTML = `<div class="card" style="margin:20px">Cannot reach the Conclave bridge: ${esc(e.message)}</div>`; });
  if (STATE) renderHome();
  if (STATE && !STATE.health) setTimeout(async () => { STATE.health = (await loadState()).health; if (!location.hash.startsWith('#/m/') && STATE.health) { readDraft(); renderHome(); } }, 2500);
}
window.addEventListener('hashchange', route);
route();
