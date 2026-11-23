// Conclave 2 room. A thin page: the bridge runs the meeting and streams its state here.
import { renderMarkdown, escapeHtml as esc } from '/lib/markdown.js';
import { STYLES, TEMPLATES, FLOOR_MODES, CATEGORIES, getStyle } from '/lib/styles.js';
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

// ======================================================================= file picker (this PC)

/**
 * Browse this PC's folders through the bridge. mode 'folder' resolves a folder path;
 * mode 'files' resolves an array of file paths. Resolves null on cancel.
 */
function pickPath({ mode = 'folder', title, start } = {}) {
  const dlg = $('#fsDlg');
  let cur = start || '';
  const picked = new Set();
  $('#fsTitle').textContent = title || (mode === 'folder' ? 'Choose a folder' : 'Choose files');
  $('#fsOk').textContent = mode === 'folder' ? 'Use this folder' : 'Add selected files';
  return new Promise((resolve) => {
    let seq = 0;
    const load = async (p) => {
      const mine = ++seq;
      let r;
      try { r = await post('fs', { path: p }); } catch (e) { if (mine === seq) toast(e.message, true); return; }
      if (mine !== seq) return; // a newer request (typed path, click) superseded this one
      cur = r.path;
      $('#fsPath').value = r.path;
      $('#fsUp').disabled = r.parent === null;
      $('#fsUp').onclick = () => load(r.parent || '');
      $('#fsQuick').innerHTML = (r.quick || []).map(([n, d]) => `<button class="chip small" data-go="${esc(d)}">${esc(n)}</button>`).join('');
      $('#fsOk').disabled = mode === 'folder' ? !r.path : false;
      $('#fsList').innerHTML = r.dirs.map((d) => `<li data-go="${esc(d.path)}">📁 ${esc(d.name)}${r.path ? '' : ''}</li>`).join('')
        + (mode === 'files' ? r.files.map((f) => `<li><label style="display:flex;gap:8px;align-items:center;margin:0;color:var(--text);font-size:13px;width:100%"><input type="checkbox" data-file="${esc(f.path)}" ${picked.has(f.path) ? 'checked' : ''}>📄 ${esc(f.name)}<small>${(f.size / 1024).toFixed(f.size < 10240 ? 1 : 0)} KB</small></label></li>`).join('')
          : r.files.slice(0, 40).map((f) => `<li style="opacity:.5;cursor:default">📄 ${esc(f.name)}</li>`).join(''))
        || '<li class="muted" style="cursor:default">Empty folder</li>';
      $('#fsNew').disabled = !r.path;
    };
    dlg.onclick = (e) => {
      const go = e.target.closest('[data-go]');
      if (go) { load(go.dataset.go); return; }
      const cb = e.target.closest('[data-file]');
      if (cb) cb.checked ? picked.add(cb.dataset.file) : picked.delete(cb.dataset.file);
    };
    $('#fsPath').onkeydown = (e) => { if (e.key === 'Enter') load($('#fsPath').value.trim()); };
    $('#fsNew').onclick = async () => {
      const name = prompt('New folder name:', 'New project');
      if (!name) return;
      const git = confirm('Track changes in this folder with git? Conclave then saves a checkpoint after every build turn, so any change can be undone. (Needs git installed.)');
      try { const r = await post('fs', { op: 'mkdir', path: cur, name, git }); toast(r.git ? 'Folder created with git checkpoints' : 'Folder created'); load(r.path); } catch (e) { toast(e.message, true); }
    };
    const done = (v) => { dlg.close(); resolve(v); };
    $('#fsCancel').onclick = () => done(null);
    $('#fsOk').onclick = () => done(mode === 'folder' ? cur : [...picked]);
    dlg.oncancel = () => resolve(null);
    dlg.showModal();
    load(cur);
  });
}

// ======================================================================= home

const draft = { templateId: null, styleId: 'roundtable', title: '', objective: '', agenda: '', workspace: '', chair: { name: '', title: '' }, seats: [], docs: [],
  settings: { floor: '', maxWords: 80, crossCap: 3, extraRules: '', timeBoxMin: 0, voteThreshold: 0 } };

function seatFromProvider(provider, extra = {}) {
  const p = STATE.providers.find((x) => x.id === provider);
  return { provider, name: '', role: '', specialization: '', persona: '', personaId: '', instructions: '', model: '', facilitator: false, build: !!getStyle(draft.styleId)?.build, _ph: p?.name || provider, ...extra };
}
const providerPool = () => { const ok = ['claude', 'codex', 'gemini'].filter((p) => STATE.health?.[p]?.ok !== false); return ok.length ? ok : ['claude', 'codex', 'gemini']; };

function applyStyleDefaults(style) {
  draft.styleId = style.id;
  draft.settings.floor = style.floor;
  draft.settings.timeBoxMin = style.timeBoxMin || 0;
  draft.settings.voteThreshold = style.voteRule?.threshold || 0;
  draft.chair.title = '';
}

/** Fast start from a style card: its template if it has one, otherwise its roles on the current seats. */
function applyStyle(id) {
  const style = getStyle(id);
  const tpl = TEMPLATES.find((t) => t.styleId === id && (id === 'blank' || t.id !== 'blank'));
  if (id === 'blank') {
    applyStyleDefaults(style);
    Object.assign(draft, { templateId: 'blank', title: '', objective: '', agenda: '', docs: [] });
    draft.settings.extraRules = '';
    draft.seats = [seatFromProvider(providerPool()[0])];
    return renderHome();
  }
  if (tpl) return applyTemplate(tpl.id);
  applyStyleDefaults(style);
  draft.templateId = null;
  draft.agenda = style.agenda || draft.agenda;
  if (!draft.seats.length) draft.seats = providerPool().map((p) => seatFromProvider(p));
  draft.seats.forEach((s, i) => { s.role = style.roles[i % (style.roles.length || 1)] || s.role; s.build = !!style.build; });
  renderHome();
}

function applyTemplate(id) {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return;
  const style = getStyle(t.styleId);
  applyStyleDefaults(style);
  const pool = providerPool();
  draft.templateId = id; draft.title = t.title; draft.agenda = t.agenda || style.agenda || ''; draft.objective = t.objective || '';
  draft.seats = t.seats.map((s, i) => seatFromProvider(pool[i % pool.length], { ...s, personaId: s.personaId || '', name: s.personaId ? getPersona(s.personaId)?.name || '' : '', build: !!style.build }));
  renderHome();
}

async function loadState() { STATE = await api('state'); return STATE; }

function galleryHtml(current) {
  return CATEGORIES.map((c) => {
    const styles = STYLES.filter((s) => s.category === c.id);
    if (!styles.length) return '';
    return `<h3>${esc(c.name)}</h3><p class="blurb">${esc(c.blurb)}</p><div class="cards">${styles.map((s) => {
      const tpl = TEMPLATES.find((t) => t.styleId === s.id && t.id !== 'blank');
      return `<button class="scard ${current === s.id ? 'on' : ''}" data-style="${s.id}"><b>${esc(s.icon)} ${esc(s.name)}</b><span>${esc(s.tagline)}</span>${tpl ? `<em class="qs">Fast start: ${esc(tpl.name)}</em>` : ''}</button>`;
    }).join('')}</div>`;
  }).join('');
}

async function renderHome() {
  topExtra.innerHTML = '';
  if (!STATE) await loadState();
  if (!draft.chair.name) draft.chair.name = STATE.config.chairName || '';
  if (!draft.seats.length) draft.seats = ['claude', 'codex', 'gemini'].map((p) => seatFromProvider(p));
  const style = getStyle(draft.styleId) || STYLES[0];
  const personas = readyPersonas();
  const roles = style.roles || [];
  const h = STATE.health;
  const tb = draft.settings.timeBoxMin;
  document.body.classList.remove('in-room', 'menu-open');
  app.className = 'home-view';
  app.innerHTML = `
  <div class="home">
    <div>
      <div class="card gallery">
        <h2>Choose a format</h2>
        <div class="chips" style="margin-bottom:4px">${TEMPLATES.filter((t) => t.id !== 'blank').map((t) => `<button class="chip ${draft.templateId === t.id ? 'on' : ''}" data-tpl="${t.id}">${esc(t.name)}</button>`).join('')}</div>
        ${galleryHtml(style.id)}
      </div>
      <div class="card">
        <h2>${esc(style.icon)} ${esc(style.name)}</h2>
        <p class="style-desc" style="margin-top:0">${esc(style.description)} <i>Best for: ${esc(style.bestFor || '')}</i></p>
        <div class="row" style="margin-top:6px">
          <label>Meeting style<select id="styleId">${CATEGORIES.map((c) => `<optgroup label="${esc(c.name)}">${STYLES.filter((s) => s.category === c.id).map((s) => `<option value="${s.id}" ${s.id === style.id ? 'selected' : ''}>${esc(s.icon + ' ' + s.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>
          <label>Floor<select id="floor">${Object.entries(FLOOR_MODES).map(([k, v]) => `<option value="${k}" ${(draft.settings.floor || style.floor) === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
        </div>
        <label>Title<input id="title" value="${esc(draft.title)}" placeholder="What is this meeting about?"></label>
        <label>${esc(style.briefLabel || 'Objective')}<textarea id="objective" rows="2" placeholder="${style.category === 'build' ? 'The brief, revealed at kickoff: what must exist and work by the deadline?' : 'What should we have at the end?'}">${esc(draft.objective)}</textarea></label>
        <label>Agenda (one item per line)<textarea id="agenda" rows="3">${esc(draft.agenda)}</textarea></label>
        <div class="row">
          <label>Your name (chair)<input id="chairName" value="${esc(draft.chair.name)}" placeholder="Dan"></label>
          <label>Your title<input id="chairTitle" value="${esc(draft.chair.title)}" placeholder="${esc(style.chairTitle)}"></label>
        </div>
        <label>${style.id === 'blank' ? 'Rules of engagement (one per line): you write the format' : 'Extra rules (optional, one per line)'}<textarea id="extraRules" rows="${style.id === 'blank' ? 4 : 2}" placeholder="${style.id === 'blank' ? 'e.g. Each seat argues one side only.\nEnd every turn with a one-line recommendation.' : 'Added to the style\'s own rules'}">${esc(draft.settings.extraRules)}</textarea></label>
      </div>
      <div class="card">
        <h2>Project folder on this PC</h2>
        <p class="muted" style="font-size:12px;margin-top:0">Optional. Seats work inside this folder: they can read what is in it (drafts, code, art, specs), and seats marked <b>Can build</b> create and edit files there. Nothing outside it is touched. A folder with git gets a checkpoint after every build turn.</p>
        <div class="row" style="align-items:center">
          <input id="workspace" value="${esc(draft.workspace)}" placeholder="No project folder: seats only talk" style="flex:3">
          <button class="small" id="pickWs" style="flex:none">Browse…</button>
          ${draft.workspace ? '<button class="small danger" id="clearWs" style="flex:none">✕</button>' : ''}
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
              <label class="check" title="Create and edit files in the project folder"><input type="checkbox" data-k="build" ${s.build ? 'checked' : ''}>Can build</label>
              <label class="check"><input type="radio" name="facil" data-k="facilitator" ${s.facilitator ? 'checked' : ''}>Facilitator</label>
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
        <div id="docList">${draft.docs.map((d, i) => `<div class="doc-item"><span class="grow">${d.url ? '🔗' : d.path ? '🖥' : '📄'} ${esc(d.name)} <span class="muted">${d.url ? esc(d.url) : d.path ? esc(d.path) : `${d.content.length.toLocaleString()} characters`}</span></span><button class="small danger" data-deldoc="${i}">✕</button></div>`).join('') || '<p class="muted">Files from this PC, pasted text and links. Text files go into every seat\'s briefing; with a project folder, every file is also copied into its <code>materials</code> folder so seats can open it.</p>'}</div>
        <div class="row" style="align-items:center">
          <button class="small" id="addLocal" style="flex:none">Add files from this PC…</button>
          <input id="docLink" placeholder="or a link: https://…">
        </div>
        <label>Or paste text<textarea id="docPaste" rows="2" placeholder="Paste a draft, brief or notes, then press Add"></textarea></label>
        <button class="small" id="addPaste">Add pasted text</button>
      </div>
      <div class="card">
        <div class="row">
          <label>Words per turn (after the opening)<input id="maxWords" type="number" min="30" max="1000" value="${draft.settings.maxWords}"></label>
          <label>Cross-talk cap<input id="crossCap" type="number" min="0" max="20" value="${draft.settings.crossCap}"></label>
          <label>Time box (hours, 0 = none)<input id="timeBox" type="number" min="0" max="336" step="0.5" value="${tb ? +(tb / 60).toFixed(2) : 0}"></label>
          <label>Votes carry with<select id="voteThreshold"><option value="0" ${!draft.settings.voteThreshold ? 'selected' : ''}>Most votes</option><option value="0.5" ${draft.settings.voteThreshold === 0.5 ? 'selected' : ''}>More than half</option><option value="0.667" ${draft.settings.voteThreshold > 0.6 ? 'selected' : ''}>Two-thirds</option></select></label>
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
      ${pairCard()}
      <div class="card">
        <h2>Save folder</h2>
        <code style="font-size:12px;word-break:break-all">${esc(STATE.config.dataDir)}</code>
        ${STATE.saveError ? `<p class="bad" style="color:var(--err)">${esc(STATE.saveError)}</p>` : ''}
        <p class="muted" style="font-size:12px">${STATE.drives.length ? `Google Drive found: ${STATE.drives.map(esc).join(', ')}.` : 'Google Drive for desktop was not found. Install it to sync meetings, or pick any folder.'} Meetings (JSON) and minutes (Markdown) are written here.</p>
        <div class="row" style="justify-content:flex-start">
          <button class="small" id="pickDir" style="flex:none">Change…</button>
          ${STATE.drives.map((d) => `<button class="small" data-drive="${esc(d)}" style="flex:none">Use Google Drive</button>`).slice(0, 1).join('')}
          <button class="small" id="openDir" style="flex:none">Open folder</button>
        </div>
        <div class="row">
          <label>Time limit per talk turn (s)<input id="timeoutSec" type="number" min="30" max="1800" value="${STATE.config.timeoutSec}"></label>
          <label>Per build turn (s)<input id="buildTimeoutSec" type="number" min="60" max="7200" value="${STATE.config.buildTimeoutSec || 1200}"></label>
        </div>
      </div>
      <div class="card">
        <h2>Meetings <a href="/lobby.html" style="font-size:12px;font-weight:400;margin-left:6px">Open the lobby →</a></h2>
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
  if (!$('#styleId')) return;
  draft.styleId = $('#styleId').value; draft.settings.floor = $('#floor').value;
  draft.title = $('#title').value; draft.objective = $('#objective').value; draft.agenda = $('#agenda').value;
  draft.chair = { name: $('#chairName').value, title: $('#chairTitle').value };
  draft.workspace = $('#workspace').value.trim();
  draft.settings.extraRules = $('#extraRules').value;
  draft.settings.maxWords = Number($('#maxWords').value) || 80; draft.settings.crossCap = Number($('#crossCap').value) || 0;
  draft.settings.timeBoxMin = Math.round((Number($('#timeBox').value) || 0) * 60);
  draft.settings.voteThreshold = Number($('#voteThreshold').value) || 0;
  for (const el of $$('.seat-edit')) {
    const s = draft.seats[+el.dataset.i];
    for (const inp of $$('[data-k]', el)) s[inp.dataset.k] = inp.type === 'radio' || inp.type === 'checkbox' ? inp.checked : inp.value;
  }
}

function bindHome() {
  app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.style) { readDraft(); applyStyle(b.dataset.style); return; }
    if (b.dataset.tpl) { readDraft(); applyTemplate(b.dataset.tpl); return; }
    if (b.dataset.add) { readDraft(); draft.seats.push(seatFromProvider(b.dataset.add)); renderHome(); return; }
    if (b.dataset.del) { readDraft(); draft.seats.splice(+b.dataset.del, 1); renderHome(); return; }
    if (b.dataset.deldoc) { readDraft(); draft.docs.splice(+b.dataset.deldoc, 1); renderHome(); return; }
    if (b.dataset.drive) { await saveConfig({ dataDir: b.dataset.drive.replace(/[\\/]$/, '') + (b.dataset.drive.includes('\\') ? '\\' : '/') + 'Conclave' }); return; }
    if (b.dataset.delm) { if (!confirm('Delete this meeting? Its minutes files are kept.')) return; await api(`meetings/${b.dataset.delm}`, { method: 'DELETE' }); await loadState(); readDraft(); renderHome(); return; }
    if (b.id === 'pickWs') { readDraft(); const p = await pickPath({ mode: 'folder', title: 'Project folder', start: draft.workspace || '' }); if (p) { draft.workspace = p; renderHome(); } return; }
    if (b.id === 'clearWs') { readDraft(); draft.workspace = ''; renderHome(); return; }
    if (b.id === 'addLocal') { readDraft(); const files = await pickPath({ mode: 'files', title: 'Add files from this PC', start: draft.workspace || '' }); if (files?.length) { files.forEach((p) => draft.docs.push({ name: p.split(/[\\/]/).pop(), path: p })); renderHome(); } return; }
    if (b.id === 'pickDir') { const p = await pickPath({ mode: 'folder', title: 'Save meetings in…', start: STATE.config.dataDir }); if (p) await saveConfig({ dataDir: p }); return; }
    if (b.id === 'addPaste') { readDraft(); const t = $('#docPaste').value.trim(); if (t) { draft.docs.push({ name: `Pasted text ${draft.docs.length + 1}`, content: t }); renderHome(); } return; }
    if (b.id === 'recheck') { b.disabled = true; b.textContent = 'Checking…'; STATE.health = await post('check'); readDraft(); renderHome(); return; }
    if (b.id === 'openDir') { post('open-folder'); return; }
    if (b.id === 'unpair') { if (!confirm('Unpair every iPad and iPhone? They will need to scan a new code.')) return; await post('remote', { rotate: true }); readDraft(); await loadState(); renderHome(); return; }
    if (b.id === 'convene') {
      readDraft();
      const link = $('#docLink').value.trim();
      if (link) draft.docs.push({ name: link, url: link });
      if (!draft.seats.length) return toast('Add at least one seat', true);
      if (draft.seats.some((s) => s.build) && !draft.workspace && !confirm('Some seats are marked "Can build", but there is no project folder, so they can only talk. Convene anyway?')) return;
      const missing = draft.seats.filter((s) => STATE.health?.[s.provider] && !STATE.health[s.provider].ok);
      if (missing.length && !confirm(`${[...new Set(missing.map((s) => provName(s.provider)))].join(', ')} did not pass the check. Convene anyway?`)) return;
      b.disabled = true;
      try {
        if (draft.chair.name) post('config', { chairName: draft.chair.name }).catch(() => {});
        const { id } = await post('meetings', { ...draft, workspace: draft.workspace || null, seats: draft.seats.map(({ _ph, ...s }) => s) });
        location.hash = `#/m/${id}`;
      } catch (err) { b.disabled = false; toast(err.message, true); }
    }
  };
  $('#styleId').onchange = () => { readDraft(); applyStyleDefaults(getStyle(draft.styleId)); draft.seats.forEach((s) => { s.build = !!getStyle(draft.styleId).build; }); renderHome(); };
  $('#remoteOn') && ($('#remoteOn').onchange = async (e) => {
    if (e.target.checked && !confirm('Paired iPads and iPhones on your network will be able to run meetings, browse folders on this PC and let seats build in project folders. Only devices that scan the code can connect. Turn it on?')) { e.target.checked = false; return; }
    try { await post('remote', { on: e.target.checked }); readDraft(); await loadState(); renderHome(); } catch (err) { toast(err.message, true); }
  });
  $('#timeoutSec').onchange = () => post('config', { timeoutSec: Number($('#timeoutSec').value) }).catch((e) => toast(e.message, true));
  $('#buildTimeoutSec').onchange = () => post('config', { buildTimeoutSec: Number($('#buildTimeoutSec').value) }).catch((e) => toast(e.message, true));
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

/** "Use on iPad and iPhone": pairing card, shown only on the PC itself. */
function pairCard() {
  if (STATE.remote) return '';
  const r = STATE.remoteInfo || {};
  let qr = '';
  if (r.on && r.pairUrl && window.qrcode) {
    const q = window.qrcode(0, 'M');
    q.addData(r.pairUrl);
    q.make();
    qr = `<div class="pair-qr">${q.createImgTag(5, 0, 'Pairing code')}</div>`;
  }
  return `<div class="card" id="pairCard">
    <h2>Use on iPad and iPhone</h2>
    <p class="muted" style="font-size:13px;margin-top:0">Run meetings from an iPad or iPhone on the same Wi-Fi. The AI apps and your files stay on this PC; the device is just the screen. Each device is paired once with the code below.</p>
    <label class="check" style="margin-bottom:8px"><input type="checkbox" id="remoteOn" ${r.on ? 'checked' : ''}>Allow paired iPads and iPhones on my network</label>
    ${r.on ? (r.pairUrl ? `<div class="pair">${qr}<div class="grow" style="font-size:14px"><b>Scan with the Camera app</b>, open the link, then tap <b>Share → Add to Home Screen</b> for a full-screen app.<p class="muted" style="font-size:12px;word-break:break-all">${esc(r.pairUrl)}</p><button class="small danger" id="unpair">Unpair all devices</button></div></div>` : '<p class="muted">No Wi-Fi network address was found on this PC.</p>') : ''}
  </div>`;
}

async function saveConfig(patch) {
  try { await post('config', patch); await loadState(); readDraft(); renderHome(); toast('Saved'); } catch (err) { toast(err.message, true); }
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
  document.body.classList.add('in-room');
  document.body.classList.remove('menu-open');
  app.className = '';
  app.innerHTML = `
  <div class="room" data-pane="chat">
    <section class="seats" id="seats" aria-label="Seats"></section>
    <section class="main" aria-label="Conversation">
      <div class="statusbar" id="statusbar"></div>
      <div class="feedwrap"><div id="feed" role="log" aria-live="polite"></div><div class="typing" id="typing"></div></div>
      <div class="composer">
        <div class="cin">
          <textarea id="input" rows="1" enterkeyhint="send" autocapitalize="sentences" placeholder="Message the room" title="@Name gives someone the floor; @all addresses everyone"></textarea>
          <button class="primary send" id="send" aria-label="Send">↑</button>
        </div>
        <div class="mentions" id="mentions"></div>
      </div>
    </section>
    <div class="scrim" data-closeside="1"></div>
    <section class="side" aria-label="Whiteboard and lists"><div class="side-head"><b>Board</b><button class="small" data-closeside="1">Done</button></div><div class="tabs" id="tabs" role="tablist"></div><div class="pane" id="pane"></div></section>
    <nav class="tabbar" id="tabbar" aria-label="Room">
      <button data-pane="chat" class="on"><span class="i">💬</span>Chat</button>
      <button data-pane="seats"><span class="i">👥</span>Seats<span class="badge hidden" id="seatBadge"></span></button>
      <button data-pane="board"><span class="i">📋</span>Board</button>
    </nav>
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
    <b id="mTitle" class="title">${esc(M.title)}</b>
    <span class="pill ${M.status}">${esc(style?.name || '')} · ${esc(M.status)}</span>
    <span class="grow"></span>
    <button class="side-btn" id="sideBtn" aria-label="Show the board">📋 Board</button>
    <button class="more-btn" id="moreBtn" aria-label="More actions" aria-haspopup="true">⋯</button>
    <div class="menu-scrim" id="menuScrim"></div>
    <div class="actions" id="actions">
    <select id="floorSel" title="Who answers when you speak without @mentioning anyone">${Object.entries(FLOOR_MODES).map(([k, v]) => `<option value="${k}" ${M.settings.floor === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
    <button id="voteBtn">🗳 Vote</button>
    <button id="readBtn" title="Read new replies aloud">${autoRead ? '🔊 Auto-read on' : '🔈 Auto-read'}</button>
    <a href="/api/meetings/${M.id}/minutes" target="_blank"><button>Minutes</button></a>
    <button id="saveMin" title="Write the minutes to the save folder now">Save minutes</button>
    ${open ? '<button id="endBtn" class="danger">Adjourn</button>' : '<button id="resumeBtn" class="primary">Resume</button>'}
    <button id="menuClose" class="more-close" style="font-weight:600">Cancel</button>
    </div>`;
  const closeMenu = () => document.body.classList.remove('menu-open');
  $('#moreBtn').onclick = () => document.body.classList.add('menu-open');
  $('#menuScrim').onclick = closeMenu;
  $('#menuClose').onclick = closeMenu;
  $('#actions').addEventListener('click', (e) => { if (e.target.closest('button') && e.target.id !== 'moreBtn') setTimeout(closeMenu, 0); });
  $('#sideBtn').onclick = () => $('.room')?.classList.toggle('side-open');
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
      <div class="hd">${avatar(s)}<div class="grow"><div class="nm">${esc(s.name)}${s.facilitator ? ' <span class="pill">facilitator</span>' : ''}${s.build && M.workspace ? ' <span class="pill build" title="Creates and edits files in the project folder">builds</span>' : ''}</div><div class="rl" title="${esc(s.role)}">${esc(s.role)}</div></div></div>
      <div style="margin-top:6px"><span class="prov"><i style="background:${provColor(s.provider)}"></i>${esc(provName(s.provider))}${s.model ? ' · ' + esc(s.model) : ''}</span></div>
      ${st}
      <div class="acts">
        ${s.status === 'thinking' ? `<button class="small" data-cancel="${s.id}">Cancel</button>` : `<button class="small" data-floor="${s.id}">Give floor</button><button class="small" data-assign="${s.id}" title="Give this seat a piece of work to deliver in full">Assign…</button>`}
        <button class="small" data-mute="${s.id}">${s.muted ? 'Unmute' : 'Mute'}</button>
        ${M.workspace ? `<button class="small" data-build="${s.id}" title="Allow or stop file changes in the project folder">${s.build ? 'Read only' : 'Can build'}</button>` : ''}
        ${s.status === 'error' ? `<select class="small" data-swap="${s.id}" style="width:auto;padding:2px" title="Switch this seat to another app">${STATE.providers.map((p) => `<option value="${p.id}" ${p.id === s.provider ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : ''}
      </div></div>`;
  }).join('') + `<div class="addseats">${STATE.providers.map((p) => `<button class="small" data-addseat="${p.id}">+ ${esc(p.name)}</button>`).join('')}</div>`;
  const trouble = M.seats.filter((s) => s.status === 'error').length;
  const badge = $('#seatBadge');
  if (badge) { badge.textContent = trouble; badge.classList.toggle('hidden', !trouble); }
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
  if (sideTab === 'votes') pane.innerHTML = `<ul class="items">${M.votes.slice().reverse().map((v) => `<li><span class="grow"><b>${esc(v.question)}</b>${v.round > 1 ? ` <span class="pill">ballot ${v.round}</span>` : ''}<small>${v.status === 'open' ? `Voting… ${v.ballots.length} of ${M.seats.filter((s) => !s.muted).length} in` : esc(v.options.map((o, i) => `${o}: ${v.result?.scores?.[i] ?? 0}`).join(' · ')) + (v.carried ? ` · carried: ${esc(v.winner)}` : ' · no decision')}</small></span>${v.status === 'closed' && !v.carried ? `<button class="small" data-reballot="${v.id}">Ballot again</button>` : ''}</li>`).join('') || '<li class="muted">Use 🗳 Vote to open a ballot.</li>'}</ul>`;
  if (sideTab === 'assets') pane.innerHTML = `${M.workspace ? `<p style="font-size:12px;margin-top:0"><span class="muted">Project folder</span><br><code style="word-break:break-all">${esc(M.workspace)}</code><br><button class="small" data-openws="1" style="margin-top:4px">Open folder</button> <button class="small" id="addMat" style="margin-top:4px">Share files from this PC…</button></p>` : '<p><button class="small" id="addMat">Share files from this PC…</button></p>'}<ul class="items">${M.assets.map((a) => `<li><span class="grow"><a href="#" data-goto="${a.msgId}">${esc(a.title)}</a><small>${esc(nameOf(a.from))} · ${a.words || 0} words</small></span></li>`).join('') || '<li class="muted">Seats log deliverables with [[ASSET: title]].</li>'}</ul>`;
}

const fmtLeft = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
function renderStatus() {
  const total = M.agenda.length, done = M.agenda.filter((a) => a.done).length;
  const progress = M.progress ?? (total ? Math.round((done / total) * 100) : null);
  const phase = M.agenda.find((a) => !a.done)?.text;
  const bits = [];
  if (phase) bits.push(`Now: <b>${esc(phase)}</b> <span>(${done}/${total})</span>`);
  if (progress !== null) bits.push(`<span class="bar"><i style="width:${progress}%"></i></span> ${progress}%`);
  if (M.deadline) bits.push(`⏱ <b data-deadline="${M.deadline}">${M.deadline > Date.now() ? fmtLeft(M.deadline - Date.now()) + ' left' : 'time is up'}</b>`);
  if (M.statusLine) bits.push(`“${esc(M.statusLine)}”`);
  if (M.workspace) bits.push(`📁 <a href="#" data-openws="1" title="${esc(M.workspace)}">${esc(M.workspace.split(/[\\/]/).pop())}</a>${M.checkpoints ? ` · ${M.checkpoints} checkpoints` : ''}`);
  if (M.lastDecision?.carried) bits.push('✔ ' + esc(M.lastDecision.text.slice(-90)));
  const el = $('#statusbar');
  el.innerHTML = bits.join('<span>·</span>');
  el.classList.toggle('hidden', !bits.length);
}

function renderRoom() {
  if (!M) return;
  renderTop(); renderStatus(); renderSeats(); renderFeed(); renderSide();
}

setInterval(() => {
  for (const el of $$('[data-since]')) el.textContent = `${Math.max(0, Math.round((Date.now() - Number(el.dataset.since)) / 1000))}s`;
  for (const el of $$('[data-deadline]')) { const left = Number(el.dataset.deadline) - Date.now(); el.textContent = left > 0 ? `${fmtLeft(left)} left` : 'time is up'; }
}, 1000);

function send() {
  const input = $('#input');
  const text = input.value.trim();
  if (!text || !M) return;
  input.value = '';
  autosize(input);
  post(`meetings/${M.id}/say`, { text }).catch((e) => { toast(e.message, true); input.value = text; });
}

function openVote(motion, again) {
  const dlg = $('#voteDlg');
  const f = dlg.querySelector('form');
  f.reset();
  f.motionId.value = motion?.id || '';
  f.threshold.value = String(M.settings.voteThreshold > 0.6 ? 0.667 : M.settings.voteThreshold || 0);
  if (motion) { f.question.value = motion.text; f.options.value = 'Aye\nNo'; }
  if (again) { f.question.value = again.question; f.options.value = again.options.join('\n'); f.method.value = again.method; f.visibility.value = again.visibility; f.threshold.value = String(again.threshold > 0.6 ? 0.667 : again.threshold || 0); }
  dlg.showModal();
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'ok') return;
    const body = { question: f.question.value, options: f.options.value.split('\n').map((s) => s.trim()).filter(Boolean), method: f.method.value, visibility: f.visibility.value, threshold: Number(f.threshold.value) || 0, motionId: f.motionId.value || undefined };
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

/** Copy without the async clipboard API, which iOS only allows on https pages. */
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).catch(() => {}); return; }
  const ta = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  document.body.appendChild(ta);
  ta.select(); ta.setSelectionRange(0, text.length);
  try { document.execCommand('copy'); } catch { /* nothing to do */ }
  ta.remove();
}

/** Grow the composer with its text, like Messages. */
function autosize(el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, window.innerHeight * 0.3)}px`; }

function bindRoom() {
  const input = $('#input');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  input.addEventListener('input', () => autosize(input));
  $('#send').onclick = send;
  app.onclick = async (e) => {
    const t = e.target;
    const b = t.closest('button, a[data-goto], a[data-openws], [data-closeside]');
    // touch screens: tap a message to show its tools (read aloud, copy); tap again to hide
    if (!b && matchMedia('(hover: none)').matches && !t.closest('a, textarea, input, select')) {
      const msg = t.closest('#feed .msg[data-id]');
      $$('#feed .msg.sel').forEach((x) => { if (x !== msg) x.classList.remove('sel'); });
      if (msg && msg.querySelector('.mtools')) msg.classList.toggle('sel');
    }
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
      else if (d.copy) { copyText(M.transcript.find((x) => x.id === d.copy)?.text || ''); toast('Copied'); }
      else if (d.pane) { $('.room').dataset.pane = d.pane; $$('#tabbar button').forEach((x) => x.classList.toggle('on', x.dataset.pane === d.pane)); if (d.pane === 'chat') { const f = $('#feed'); f.scrollTop = f.scrollHeight; } }
      else if (d.closeside) $('.room')?.classList.remove('side-open');
      else if (d.tab) { sideTab = d.tab; renderSide(); }
      else if (d.putvote) openVote(M.motions.find((o) => o.id === d.putvote));
      else if (d.reballot) openVote(null, M.votes.find((v) => v.id === d.reballot));
      else if (d.build) await post(`meetings/${M.id}/seat`, { seatId: d.build, build: !seatOf(d.build).build });
      else if (d.openws) { e.preventDefault(); post('open-folder', { meeting: M.id }); }
      else if (b.id === 'addMat') { const files = await pickPath({ mode: 'files', title: 'Share files with the room', start: M.workspace || '' }); for (const p of files || []) await api(`meetings/${M.id}`, { method: 'PATCH', body: { addDoc: { path: p } } }); }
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
function fitViewport() {
  const vv = window.visualViewport;
  document.documentElement.style.setProperty('--app-h', `${Math.round(vv ? vv.height : window.innerHeight)}px`);
  if (vv && vv.offsetTop) window.scrollTo(0, 0);
}
window.visualViewport?.addEventListener('resize', fitViewport);
window.visualViewport?.addEventListener('scroll', fitViewport);
window.addEventListener('orientationchange', () => setTimeout(fitViewport, 300));
fitViewport();
window.addEventListener('hashchange', route);
route();
