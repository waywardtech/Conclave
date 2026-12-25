// Edge Conclave Studio room. A thin page: the bridge runs the meeting and streams its state here.
// The room only re-renders what changed, so text you are selecting, a menu you have open or a
// field you are typing in is never swept away by a seat finishing its turn.
import { renderMarkdown, escapeHtml as esc } from '/lib/markdown.js';
import { markChanges } from '/lib/compare.js';
import { STYLES, TEMPLATES, FLOOR_MODES, CATEGORIES, getStyle } from '/lib/styles.js';
import { readyPersonas, getPersona, PERSONA_DISCLAIMER, PERSONA_KINDS } from '/lib/personas.js';
import { sigilSvg } from '/lib/sigils.js';
import { cannotWork as cannotWorkIn } from '/lib/protocol.js';
import { voiceProvider, stripMarkdown, defaultVoiceFor } from '/lib/voice/index.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const topExtra = $('#topExtra');
let STATE = null; // /api/state
let es = null;

// browser storage is a convenience only: it can be missing or blocked
const local = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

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
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), err ? 7000 : 3000);
}

const provColor = (id) => STATE?.providers.find((p) => p.id === id)?.color || '#888';
const provName = (id) => { const p = STATE?.providers.find((x) => x.id === id); return p ? (p.id === 'codex' ? 'ChatGPT · Codex' : p.app) : id; };
const provShort = (p) => (p.id === 'codex' ? 'ChatGPT (Codex)' : p.name);
const provBuilds = (id) => STATE?.providers.find((p) => p.id === id)?.canBuild !== false;
const NO_BUILD_TIP = 'This app takes part in talk only: it can read the project folder but cannot be limited to it for edits, so it never builds';
/** Is this app connected (found and signed in at the last check)? Unknown counts as yes. */
const provOk = (id) => id === 'demo' || STATE?.health?.[id]?.ok !== false;
/** A seat's badge: its persona's sigil (with a dot in its app's colour), a persona photo, or its initial. */
function avatar(seat) {
  const pr = seat?.personaId ? getPersona(seat.personaId) : null;
  const thumb = pr && STATE?.thumbs?.includes(pr.id);
  const title = `${seat?.name || ''}${pr ? ` · persona: ${pr.name}` : ''}`;
  if (pr?.sigil && !thumb) return `<span class="ava has-sigil" style="--prov:${provColor(seat?.provider)}" title="${esc(title)}">${sigilSvg(pr.sigil, { size: 38, label: pr.name, id: pr.id })}</span>`;
  const img = thumb ? `background-image:url('/personas/${pr.id}.jpg'),none;` : '';
  const badge = thumb && pr.sigil ? `<span class="badge-sigil">${sigilSvg(pr.sigil, { size: 18, label: pr.name, id: pr.id })}</span>` : '';
  return `<span class="ava${thumb ? ' thumb' : ''}" style="background-color:${provColor(seat?.provider)};${img}" title="${esc(title)}" data-ava>${esc((seat?.name || '?')[0].toUpperCase())}${badge}</span>`;
}
/** App choices for a <select>: apps that are not connected are shown greyed out and cannot be picked. */
function appOptions(current, label = (p) => p.name) {
  return STATE.providers.map((p) => {
    const ok = provOk(p.id);
    return `<option value="${p.id}" ${p.id === current ? 'selected' : ''} ${!ok && p.id !== current ? 'disabled' : ''}>${esc(label(p))}${ok ? '' : ' (not connected)'}</option>`;
  }).join('');
}
/** Persona choices grouped by kind, for a <select>. */
function personaOptions(selected = '') {
  const all = readyPersonas();
  return `<option value="">None</option>${PERSONA_KINDS.map(([k, label]) => {
    const list = all.filter((p) => (p.kind || 'custom') === k);
    return list.length ? `<optgroup label="${esc(label)}">${list.map((p) => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}${p.role ? ` · ${esc(p.role)}` : ''}</option>`).join('')}</optgroup>` : '';
  }).join('')}`;
}
// hide initials once a persona thumbnail loads; drop the thumbnail if it fails
function fixAvatars(root) {
  for (const el of $$('[data-ava]', root)) {
    const m = /url\('([^']+)'\)/.exec(el.getAttribute('style') || '');
    if (!m || el.dataset.checked) continue;
    el.dataset.checked = '1';
    const im = new Image();
    im.onload = () => { for (const n of [...el.childNodes]) if (n.nodeType === 3) n.remove(); }; // keep the sigil badge
    im.onerror = () => { el.style.backgroundImage = 'none'; };
    im.src = m[1];
  }
}
const fmtElapsed = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`);
const fmtLeft = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };

/** Show a <dialog> sheet and resolve with its returnValue once it closes. */
function sheet(dlg) {
  return new Promise((resolve) => {
    dlg.onclose = () => resolve(dlg.returnValue);
    dlg.returnValue = '';
    dlg.showModal();
  });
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
      const typedBefore = $('#fsPath').value;
      let r;
      try { r = await post('fs', { path: p }); } catch (e) { if (mine === seq) toast(e.message, true); return; }
      if (mine !== seq) return; // a newer request (typed path, click) superseded this one
      cur = r.path;
      // never overwrite a path the user typed while this listing was loading
      if ($('#fsPath').value === typedBefore) $('#fsPath').value = r.path;
      $('#fsUp').disabled = r.parent === null;
      $('#fsUp').onclick = () => load(r.parent || '');
      $('#fsQuick').innerHTML = (r.quick || []).map(([n, d]) => `<button class="chip small" data-go="${esc(d)}" title="${esc(d)}">${esc(n)}</button>`).join('');
      $('#fsOk').disabled = mode === 'folder' ? !r.path : false;
      $('#fsList').innerHTML = r.dirs.map((d) => `<li data-go="${esc(d.path)}">📁 ${esc(d.name)}</li>`).join('')
        + (mode === 'files' ? r.files.map((f) => `<li><label class="fs-file"><input type="checkbox" data-file="${esc(f.path)}" ${picked.has(f.path) ? 'checked' : ''}>📄 ${esc(f.name)}<small>${(f.size / 1024).toFixed(f.size < 10240 ? 1 : 0)} KB</small></label></li>`).join('')
          : r.files.slice(0, 40).map((f) => `<li class="fs-dim">📄 ${esc(f.name)}</li>`).join(''))
        || '<li class="muted fs-dim">Empty folder</li>';
      $('#fsNew').disabled = !r.path;
    };
    dlg.onclick = (e) => {
      const go = e.target.closest('[data-go]');
      if (go) { load(go.dataset.go); return; }
      const cb = e.target.closest('[data-file]');
      if (cb) cb.checked ? picked.add(cb.dataset.file) : picked.delete(cb.dataset.file);
    };
    $('#fsPath').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); load($('#fsPath').value.trim()); } };
    $('#fsNew').onclick = async () => {
      const name = prompt('New folder name:', 'New project');
      if (!name) return;
      const git = confirm('Track changes in this folder with git? Conclave Studio then saves a checkpoint after every build turn, so any change can be undone. (Needs git installed.)');
      try {
        const r = await post('fs', { op: 'mkdir', path: cur, name, git });
        toast(r.git ? 'Folder created with git checkpoints' : r.gitMissing ? 'Folder created. git was not found, so build turns will not be checkpointed.' : 'Folder created', r.gitMissing);
        load(r.path);
      } catch (e) { toast(e.message, true); }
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

const DRAFT_KEY = 'conclave.draft';
const emptyDraft = () => ({ templateId: null, styleId: 'roundtable', title: '', objective: '', agenda: '', workspace: '', chair: { name: '', title: '' }, seats: [], docs: [],
  settings: { floor: '', maxWords: 80, crossCap: 3, extraRules: '', timeBoxMin: 0, voteThreshold: 0, autoRounds: 3, listCap: 0, geminiTrust: true, testRun: false }, rulesFrom: '' });
// the setup on the home screen survives a reload or a restart of the bridge
const draft = Object.assign(emptyDraft(), local.get(DRAFT_KEY, {}) || {});
let draftTimer = null;
const saveDraft = () => { clearTimeout(draftTimer); draftTimer = setTimeout(() => local.set(DRAFT_KEY, draft), 250); };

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
    return showSetup();
  }
  if (tpl) return applyTemplate(tpl.id);
  applyStyleDefaults(style);
  draft.templateId = null;
  draft.agenda = style.agenda || draft.agenda;
  if (!draft.seats.length) draft.seats = providerPool().map((p) => seatFromProvider(p));
  draft.seats.forEach((s, i) => { s.role = style.roles[i % (style.roles.length || 1)] || s.role; s.build = !!style.build; });
  showSetup();
}

function applyTemplate(id) {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return;
  const style = getStyle(t.styleId);
  applyStyleDefaults(style);
  const pool = providerPool();
  draft.templateId = id; draft.title = t.title; draft.agenda = t.agenda || style.agenda || ''; draft.objective = t.objective || '';
  draft.seats = t.seats.map((s, i) => seatFromProvider(pool[i % pool.length], { ...s, personaId: s.personaId || '', name: s.personaId ? getPersona(s.personaId)?.name || '' : '', build: !!style.build }));
  showSetup();
}

/** After picking a format, bring its setup into view (it sits below the gallery). */
async function showSetup() {
  saveDraft();
  await renderHome();
  requestAnimationFrame(() => {
    const card = $('#setupCard');
    if (!card) return;
    card.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    card.classList.add('flash');
    setTimeout(() => card.classList.remove('flash'), 1200);
  });
}

async function loadState() { STATE = await api('state'); STATE.tests = STATE.tests || {}; return STATE; }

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

function healthCard() {
  const h = STATE.health;
  return `<div class="card">
    <h2>AI apps on this computer</h2>
    <ul class="health">${STATE.providers.filter((p) => p.id !== 'demo').map((p) => {
      const r = h?.[p.id];
      const t = STATE.tests[p.id];
      const test = t === 'running' ? '<span class="muted">Testing…</span>' : t ? (t.ok ? `<span class="ok-text">✓ answered in ${(t.ms / 1000).toFixed(1)}s</span>` : `<div class="bad">${esc(t.error)}</div>`) : '';
      return `<li><div class="hl"><span class="prov"><i style="background:${p.color}"></i>${esc(p.app)}</span> ${!r ? '<span class="muted">checking…</span>' : r.ok ? `<span class="ok-text">✓</span> <span class="muted">${esc(r.version || '')}</span>` : '<span class="err-text">✗</span>'}
        ${r?.ok ? `<span class="grow"></span><button class="small" data-test="${p.id}" ${t === 'running' ? 'disabled' : ''} title="Send a one-word test prompt to check the sign-in">Test</button>` : ''}</div>
        ${r && !r.ok ? `<div class="bad">${esc(r.error)}</div>` : ''}${test}</li>`;
    }).join('')}</ul>
    <p class="muted small-print">Each seat runs through its app's command-line program with your own sign-in. Sign in once by running the app in a terminal; <b>Test</b> checks it with a one-word prompt.</p>
    <button class="small" id="recheck">Check again</button>
  </div>`;
}

// ---- checking the apps before a meeting: one real call each, through the chosen project folder

let READY = null; // {key, running, res}
const seatBuilds = (s) => !!(s.build && provBuilds(s.provider) && draft.workspace);
const readyAsk = () => {
  const apps = [...new Set(draft.seats.map((s) => s.provider))].filter((id) => id !== 'demo').map((provider) => ({ provider, seats: draft.seats.filter((s) => s.provider === provider).map((s) => s.name), build: draft.seats.some((s) => s.provider === provider && seatBuilds(s)) }));
  return { apps, workspace: draft.workspace || null, trust: draft.settings.geminiTrust !== false };
};

/** Check every app this meeting uses. Resolves the result, or null when the setup changed meanwhile. */
async function runReady(again = false) {
  const ask = readyAsk(), key = JSON.stringify(ask);
  if (!ask.apps.length) return { ok: true, apps: [], workCopy: null };
  READY = { key, running: Date.now(), res: null };
  renderHome();
  let res;
  try { res = await post('ready', { ...ask, again }); } catch (e) { res = { ok: false, apps: [], error: e.message }; }
  if (READY?.key !== key) return null;
  READY = { key, res };
  if (location.hash.startsWith('#/m/')) return null;
  await loadState().catch(() => {});
  readDraft(); renderHome();
  return JSON.stringify(readyAsk()) === key ? res : null;
}

/** Gemini CLI's folder trust: a visible choice, for the chosen project folder only. */
function trustHtml() {
  if (!draft.workspace || !draft.seats.some((s) => s.provider === 'gemini')) return '';
  return `<label class="check" style="margin-top:8px"><input type="checkbox" id="geminiTrust" ${draft.settings.geminiTrust !== false ? 'checked' : ''}>Let Gemini CLI trust this folder</label><p class="muted small-print" style="margin:0">Gemini CLI will not start in a folder it has not been told to trust. This trusts only this folder, only while a seat is taking its turn, and changes nothing in Gemini's own settings.</p>`;
}

function readyHtml() {
  const ask = readyAsk();
  if (!ask.apps.length) return '';
  const now = READY?.key === JSON.stringify(ask) ? READY : null;
  const names = ask.apps.map((a) => esc(provName(a.provider))).join(', ');
  if (now?.running) return `<div class="ready" role="status"><p class="ready-head"><span class="spin"></span> Checking ${names} with one real call each${ask.workspace ? ' in the project folder' : ''}… <span data-since="${now.running}"></span></p><p class="muted small-print">This usually takes under a minute.</p></div>`;
  if (!now) return `<div class="ready"><p class="muted small-print">Convene first checks each app with one real call${ask.workspace ? ', reading and writing a small test file in the project folder' : ''}, so nobody drops out at the roll call.</p><button class="small" id="readyBtn">Check the apps now</button></div>`;
  const r = now.res;
  const files = (a) => (a.copy ? 'works in a copy of the folder on this PC' : a.warn || a.read === null ? '' : `reads ✓${a.write === null ? '' : ' writes ✓'} in the project folder`);
  return `<div class="ready ${r.ok ? '' : 'blocked'}" role="status">
    <p class="ready-head"><b>${r.ok ? 'Every app is ready' : 'Not ready yet: fix this before you convene'}</b></p>
    ${r.error ? `<p class="bad">${esc(r.error)}</p>` : ''}
    <ul>${r.apps.map((a) => `<li>${a.ok ? '<span class="ok-text">✓</span>' : '<span class="err-text">✗</span>'} <b>${esc(provName(a.provider))}</b> ${a.ok ? `<span class="muted">answers${files(a) ? ` · ${files(a)}` : ''}</span>${a.warn ? `<div class="small-print">${esc(a.warn)}</div>` : ''}` : `<div class="bad">${esc(a.error)}</div>`}</li>`).join('')}</ul>
    ${r.workCopy ? `<p class="small-print"><b>Seats will work in a copy of the project folder on this PC.</b> ${esc(r.workCopy.why)} Conclave Studio copies files both ways around every turn, so the work still lands in <code class="path">${esc(draft.workspace)}</code></p>` : ''}
    ${r.ok ? '' : '<p class="small-print">Or give those seats another app above.</p>'}
    <button class="small" id="readyAgain">Check again</button>
  </div>`;
}

async function renderHome() {
  topExtra.innerHTML = '';
  document.title = 'Edge Conclave Studio';
  if (!STATE) await loadState();
  if (!draft.chair.name) draft.chair.name = STATE.config.chairName || '';
  if (!draft.seats.length) draft.seats = ['claude', 'codex', 'gemini'].map((p) => seatFromProvider(p));
  const style = getStyle(draft.styleId) || STYLES[0];
  const personas = readyPersonas();
  const roles = style.roles || [];
  const h = STATE.health;
  const tb = draft.settings.timeBoxMin;
  const scroll = app.classList.contains('home-view') ? app.scrollTop : 0;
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
      <div class="card" id="setupCard">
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
          <label>Your name (chair)<input id="chairName" value="${esc(draft.chair.name)}" placeholder="Your name" autocomplete="name"></label>
          <label>Your title<input id="chairTitle" value="${esc(draft.chair.title)}" placeholder="${esc(style.chairTitle)}"></label>
        </div>
        <label>${style.id === 'blank' ? 'Rules of engagement (one per line): you write the format' : 'Extra rules (optional, one per line)'}<textarea id="extraRules" rows="${style.id === 'blank' ? 4 : 2}" placeholder="${style.id === 'blank' ? 'e.g. Each seat argues one side only.\nEnd every turn with a one-line recommendation.' : 'Added to the style\'s own rules'}">${esc(draft.settings.extraRules)}</textarea></label>
        ${draft.rulesFrom && draft.settings.extraRules.trim() ? `<p class="small-print" id="rulesFrom" style="margin:4px 0 0"><span class="needwarn">These rules were copied from “${esc(draft.rulesFrom)}”.</span> Check that each one still applies. <button class="small" id="rulesOk">They still apply</button> <button class="small" id="rulesClear">Clear them</button></p>` : ''}
        <label class="check wrap"><input type="checkbox" id="testRun" ${draft.settings.testRun ? 'checked' : ''}>Test run: mark every decision and approval as hypothetical</label>
      </div>
      <div class="card">
        <h2>Project folder on this PC</h2>
        <p class="muted small-print" style="margin-top:0">Optional. Seats work inside this folder: they can read what is in it (drafts, code, art, specs), and seats marked <b>Can build</b> create and edit files there. Nothing outside it is touched. A folder with git gets a checkpoint after every build turn, and each one can be undone.</p>
        <div class="row" style="align-items:center">
          <input id="workspace" value="${esc(draft.workspace)}" placeholder="No project folder: seats only talk" style="flex:3">
          <button class="small" id="pickWs" style="flex:none">Browse…</button>
          ${draft.workspace ? '<button class="small danger" id="clearWs" style="flex:none" aria-label="Clear the project folder">✕</button>' : ''}
        </div>
        <div id="trustRow">${trustHtml()}</div>
      </div>
      <div class="card">
        <h2>Seats</h2>
        <datalist id="roles">${roles.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
        <div id="seatList">${draft.seats.map((s, i) => `
          <div class="seat-edit" data-i="${i}">
            <div class="hd">
              <select data-k="provider" aria-label="App">${appOptions(s.provider, provShort)}</select>
              <input data-k="name" value="${esc(s.name)}" placeholder="Name (default: ${esc(s.personaId ? getPersona(s.personaId)?.name : s._ph || 'AI')})" aria-label="Seat name">
              <label class="check" title="${provBuilds(s.provider) ? 'Create and edit files in the project folder' : NO_BUILD_TIP}"><input type="checkbox" data-k="build" ${s.build && provBuilds(s.provider) ? 'checked' : ''} ${provBuilds(s.provider) ? '' : 'disabled'}>Can build</label>
              <label class="check" title="The facilitator keeps the whiteboard and summarises long replies"><input type="checkbox" data-k="facilitator" ${s.facilitator ? 'checked' : ''}>Facilitator</label>
              <button class="small" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move this seat up" title="Speaks earlier around the table">↑</button>
              <button class="small danger" data-del="${i}" aria-label="Remove this seat">✕</button>
            </div>
            <div class="row">
              <label>Persona<select data-k="personaId">${personaOptions(s.personaId)}</select></label>
              <label>Role<input data-k="role" list="roles" value="${esc(s.role)}" placeholder="${esc(roles[i % (roles.length || 1)] || 'Participant')}"></label>
              <label>Model (optional)<input data-k="model" value="${esc(s.model)}" placeholder="app default"></label>
            </div>
            <div class="row">
              <label>Specialization<input data-k="specialization" value="${esc(s.specialization)}"></label>
              <label>Instructions<input data-k="instructions" value="${esc(s.instructions)}" placeholder="Anything this seat should know or do"></label>
            </div>
          </div>`).join('') || '<p class="muted">No seats yet: add one below.</p>'}</div>
        <div class="row" style="justify-content:flex-start">
          ${STATE.providers.map((p) => `<button class="small" data-add="${p.id}" style="flex:none" ${provOk(p.id) ? '' : `title="${esc(provShort(p))} is not connected yet: ${esc(p.install || 'install and sign in to it first')}"`}>+ ${esc(provShort(p))}${provOk(p.id) ? '' : ' ⚠'}</button>`).join('')}
        </div>
        <p class="persona-note">${esc(PERSONA_DISCLAIMER)}</p>
      </div>
      <div class="card">
        <h2>Materials</h2>
        <div id="docList">${draft.docs.map((d, i) => `<div class="doc-item"><span class="grow">${d.url ? '🔗' : d.path ? '🖥' : '📄'} ${esc(d.name)} <span class="muted">${d.url ? esc(d.url) : d.path ? esc(d.path) : `${(d.content || '').length.toLocaleString()} characters`}</span></span><button class="small danger" data-deldoc="${i}" aria-label="Remove">✕</button></div>`).join('') || '<p class="muted small-print">Files from this PC, pasted text and links. Text goes into every seat\'s briefing; with a project folder, files are also copied into its <code>materials</code> folder so seats can open them.</p>'}</div>
        <div class="row" style="align-items:center">
          <button class="small" id="addLocal" style="flex:none">Add files from this PC…</button>
          <input id="docLink" placeholder="or a link: https://…" inputmode="url">
          <button class="small" id="addLink" style="flex:none">Add link</button>
        </div>
        <label>Or paste text<textarea id="docPaste" rows="2" placeholder="Paste a draft, brief or notes, then press Add"></textarea></label>
        <label>Name for the pasted text (optional)<input id="pasteName" placeholder="Default: its first line"></label>
        <button class="small" id="addPaste">Add pasted text</button>
      </div>
      <div class="card">
        <div class="row">
          <label>Words per turn (after the opening)<input id="maxWords" type="number" min="30" max="1000" value="${draft.settings.maxWords}"></label>
          <label>Cross-talk cap<input id="crossCap" type="number" min="0" max="20" value="${draft.settings.crossCap}"></label>
          <label>Time box (hours, 0 = none)<input id="timeBox" type="number" min="0" max="336" step="0.5" value="${tb ? +(tb / 60).toFixed(2) : 0}"></label>
          <label>Votes carry with<select id="voteThreshold"><option value="0" ${!draft.settings.voteThreshold ? 'selected' : ''}>Most votes</option><option value="0.5" ${draft.settings.voteThreshold === 0.5 ? 'selected' : ''}>More than half</option><option value="0.667" ${draft.settings.voteThreshold > 0.6 ? 'selected' : ''}>Two-thirds</option></select></label>
          <label title="After you speak, the room keeps working for this many rounds before it checks in with you. It stops sooner if a seat needs you.">Rounds before checking in<input id="autoRounds" type="number" min="1" max="20" value="${draft.settings.autoRounds ?? 3}"></label>
          <label title="How many open items the working list holds before only the facilitator can add to it. 0 lets it grow with the room.">Working list limit (0 = automatic)<input id="listCap" type="number" min="0" max="200" value="${draft.settings.listCap || 0}"></label>
        </div>
      </div>
      ${draft.seats.some((s) => s.provider !== 'demo') ? `<div class="card" id="readyCard"><h2>Are the apps ready?</h2>${readyHtml()}</div>` : ''}
      <div class="convene-bar">
        <span class="grow muted">${esc(style.icon)} ${esc(style.name)} · ${draft.seats.length} seat${draft.seats.length === 1 ? '' : 's'}${draft.workspace ? ' · project folder' : ''}</span>
        <button class="small" id="resetDraft" title="Clear this setup and start again">Reset</button>
        <button class="primary" id="convene" ${READY?.running ? 'disabled' : ''}>${READY?.running ? 'Checking the apps…' : 'Convene meeting'}</button>
      </div>
    </div>
    <div>
      ${healthCard()}
      ${pairCard()}
      <div class="card">
        <h2>Save folder</h2>
        <code class="path">${esc(STATE.config.dataDir)}</code>
        ${STATE.saveError ? `<p class="bad">${esc(STATE.saveError)}</p>` : ''}
        <p class="muted small-print">${STATE.drives.length ? `Google Drive found: ${STATE.drives.map(esc).join(', ')}.` : 'Google Drive for desktop was not found. Install it to sync meetings, or pick any folder.'} Meetings (JSON) and minutes (Markdown) are written here.</p>
        ${STATE.remote ? '' : `<div class="row" style="justify-content:flex-start">
          <button class="small" id="pickDir" style="flex:none">Change…</button>
          ${STATE.drives.slice(0, 1).map((d) => `<button class="small" data-drive="${esc(d)}" style="flex:none">Use Google Drive</button>`).join('')}
          <button class="small" id="openDir" style="flex:none">Open folder</button>
        </div>
        <p class="small-print" style="margin-bottom:0"><b>Deliveries and meeting records</b><br><span class="muted">${STATE.config.filesDir ? `Every meeting's files go to <code class="path">${esc(STATE.config.filesDir)}</code>` : "Each meeting's files go to a Meetings folder inside its project folder. A meeting without a project folder uses “exports” in the save folder."}</span></p>
        <div class="row" style="justify-content:flex-start">
          <button class="small" id="pickFiles" style="flex:none">Choose one folder for all…</button>
          ${STATE.config.filesDir ? '<button class="small" id="clearFiles" style="flex:none">Use the project folder</button>' : ''}
        </div>`}
        <div class="row">
          <label>Time limit per talk turn (s)<input id="timeoutSec" type="number" min="30" max="1800" value="${STATE.config.timeoutSec}"></label>
          <label>Per build turn (s)<input id="buildTimeoutSec" type="number" min="60" max="7200" value="${STATE.config.buildTimeoutSec || 1200}"></label>
        </div>
        ${STATE.logFile ? `<p class="muted small-print">Diagnostics log (no prompts or replies): <a href="#" id="openLogs">open the log folder</a></p>` : ''}
      </div>
      <div class="card">
        <h2>Meetings <a href="/lobby.html" class="h2-link">Open the lobby →</a></h2>
        <ul class="recent">${STATE.meetings.map((m) => `
          <li><div class="grow"><b>${esc(m.title)}</b><span class="muted small-print">${new Date(m.updatedAt).toLocaleString()} · ${m.messages} messages · ${m.seats.map((s) => esc(s.name)).join(', ')}</span></div>
          <span class="pill ${m.status}">${esc(m.status)}</span>
          <a href="#/m/${m.id}"><button class="small">Open</button></a>
          <a href="/api/meetings/${m.id}/export" download><button class="small" aria-label="Export as a .conclave.json file" title="Export .conclave.json">⤓</button></a>
          <button class="small danger" data-delm="${m.id}" aria-label="Delete this meeting">✕</button></li>`).join('') || '<li class="muted">No meetings yet.</li>'}</ul>
        <label>Import a meeting (.conclave.json from Edge Conclave Studio or Conclave 1 and 2, or minutes .md with its pickups .json)<input type="file" id="importFile" multiple accept=".json,.md"></label>
      </div>
    </div>
  </div>`;
  app.scrollTop = scroll;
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
  draft.settings.autoRounds = Math.max(1, Math.min(20, Number($('#autoRounds').value) || 1));
  draft.settings.listCap = Math.max(0, Math.min(200, Number($('#listCap').value) || 0));
  draft.settings.testRun = $('#testRun').checked;
  if ($('#geminiTrust')) draft.settings.geminiTrust = $('#geminiTrust').checked;
  for (const el of $$('.seat-edit')) {
    const s = draft.seats[+el.dataset.i];
    if (!s) continue;
    for (const inp of $$('[data-k]', el)) s[inp.dataset.k] = inp.type === 'radio' || inp.type === 'checkbox' ? inp.checked : inp.value;
  }
}

function bindHome() {
  app.oninput = () => { readDraft(); saveDraft(); };
  app.onchange = (e) => {
    // one facilitator at most: ticking one unticks the others, and none is fine
    if (e.target.dataset.k === 'facilitator' && e.target.checked) for (const cb of $$('.seat-edit input[data-k="facilitator"]')) if (cb !== e.target) cb.checked = false;
    readDraft(); saveDraft();
    // another app, folder or building seat: what the last check said no longer covers this setup
    // (updated in place: drawing the whole page again could swallow a click that is on its way to Convene)
    if (['provider', 'build'].includes(e.target.dataset.k) || ['workspace', 'geminiTrust'].includes(e.target.id)) {
      if ($('#readyCard')) $('#readyCard').innerHTML = `<h2>Are the apps ready?</h2>${readyHtml()}`;
      if (e.target.id !== 'geminiTrust') $('#trustRow').innerHTML = trustHtml();
    }
  };
  app.onclick = async (e) => {
    const b = e.target.closest('button, #openLogs');
    if (!b) return;
    const d = b.dataset;
    if (d.style) { readDraft(); applyStyle(d.style); return; }
    if (d.tpl) { readDraft(); applyTemplate(d.tpl); return; }
    if (d.add) { readDraft(); draft.seats.push(seatFromProvider(d.add)); saveDraft(); renderHome(); return; }
    if (d.del) { readDraft(); draft.seats.splice(+d.del, 1); saveDraft(); renderHome(); return; }
    if (d.up) { readDraft(); const i = +d.up; if (i > 0) [draft.seats[i - 1], draft.seats[i]] = [draft.seats[i], draft.seats[i - 1]]; saveDraft(); renderHome(); return; }
    if (d.deldoc) { readDraft(); draft.docs.splice(+d.deldoc, 1); saveDraft(); renderHome(); return; }
    if (d.test) { testApp(d.test); return; }
    if (d.drive) { await saveConfig({ dataDir: d.drive.replace(/[\\/]$/, '') + (d.drive.includes('\\') ? '\\' : '/') + 'Conclave' }); return; }
    if (d.delm) { if (!confirm('Delete this meeting? Its minutes files are kept.')) return; await api(`meetings/${d.delm}`, { method: 'DELETE' }); await loadState(); readDraft(); renderHome(); return; }
    if (b.id === 'openLogs') { e.preventDefault(); post('open-folder', { which: 'logs' }).then((r) => toast(`Opened ${r.dir}`)).catch((err) => toast(err.message, true)); return; }
    if (b.id === 'pickWs') { readDraft(); const p = await pickPath({ mode: 'folder', title: 'Project folder', start: draft.workspace || '' }); if (p) { draft.workspace = p; saveDraft(); renderHome(); } return; }
    if (b.id === 'clearWs') { readDraft(); draft.workspace = ''; saveDraft(); renderHome(); return; }
    if (b.id === 'addLocal') { readDraft(); const files = await pickPath({ mode: 'files', title: 'Add files from this PC', start: draft.workspace || '' }); if (files?.length) { files.forEach((p) => draft.docs.push({ name: p.split(/[\\/]/).pop(), path: p })); saveDraft(); renderHome(); } return; }
    if (b.id === 'addLink') { readDraft(); const u = $('#docLink').value.trim(); if (!/^https?:\/\//i.test(u)) return toast('Links start with http:// or https://', true); draft.docs.push({ name: u, url: u }); saveDraft(); renderHome(); return; }
    if (b.id === 'readyBtn' || b.id === 'readyAgain') { readDraft(); await runReady(b.id === 'readyAgain'); return; }
    if (b.id === 'pickFiles') { const p = await pickPath({ mode: 'folder', title: 'Folder for deliveries and meeting records', start: STATE.config.filesDir || STATE.config.dataDir }); if (p) await saveConfig({ filesDir: p }); return; }
    if (b.id === 'clearFiles') { await saveConfig({ filesDir: null }); return; }
    if (b.id === 'pickDir') { const p = await pickPath({ mode: 'folder', title: 'Save meetings in…', start: STATE.config.dataDir }); if (p) await saveConfig({ dataDir: p }); return; }
    if (b.id === 'addPaste') { readDraft(); const t = $('#docPaste').value.trim(); if (t) { draft.docs.push({ name: $('#pasteName').value.trim() || t.split('\n')[0].replace(/^[#*\s]+/, '').trim().slice(0, 60) || `Pasted text ${draft.docs.length + 1}`, content: t }); saveDraft(); renderHome(); } return; }
    if (b.id === 'rulesOk' || b.id === 'rulesClear') { readDraft(); draft.rulesFrom = ''; if (b.id === 'rulesClear') draft.settings.extraRules = ''; saveDraft(); renderHome(); return; }
    if (b.id === 'recheck') { b.disabled = true; b.textContent = 'Checking…'; STATE.health = await post('check'); readDraft(); renderHome(); return; }
    if (b.id === 'openDir') { post('open-folder').catch((err) => toast(err.message, true)); return; }
    if (b.id === 'resetDraft') { if (!confirm('Clear this setup and start from an empty roundtable?')) return; Object.assign(draft, emptyDraft()); local.del(DRAFT_KEY); renderHome(); return; }
    if (b.id === 'unpair') { if (!confirm('Unpair every iPad and iPhone? They will need to scan a new code.')) return; await post('remote', { rotate: true }); readDraft(); await loadState(); renderHome(); return; }
    if (b.id === 'convene') {
      readDraft();
      const link = $('#docLink').value.trim();
      if (/^https?:\/\//i.test(link)) draft.docs.push({ name: link, url: link });
      if (!draft.seats.length) return toast('Add at least one seat', true);
      if (draft.seats.some((s) => s.build) && !draft.workspace && !confirm('Some seats are marked "Can build", but there is no project folder, so they can only talk. Convene anyway?')) return;
      saveDraft();
      const ready = await runReady();
      if (!ready) { if (!location.hash.startsWith('#/m/')) toast('The setup changed while the apps were being checked. Press Convene again.', true); return; }
      if (!ready.ok) {
        // the fix is on the card, right above this button: show it, rather than a message that covers the button
        $('#readyCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('#readyAgain')?.focus({ preventScroll: true });
        return;
      }
      const go = $('#convene'); // the page was drawn again after the check
      if (go) go.disabled = true;
      try {
        if (draft.chair.name) post('config', { chairName: draft.chair.name }).catch(() => {});
        const { id } = await post('meetings', { ...draft, workspace: draft.workspace || null, workCopy: ready.workCopy || undefined, seats: draft.seats.map(({ _ph, ...s }) => s) });
        // keep the format, seats and settings for next time; the subject and its materials were this meeting's
        Object.assign(draft, { title: '', objective: '', docs: [], workspace: '', templateId: null, rulesFrom: draft.settings.extraRules.trim() ? draft.title || 'the last meeting' : '' });
        draft.settings.testRun = false;
        local.set(DRAFT_KEY, draft);
        location.hash = `#/m/${id}`;
      } catch (err) { if (go) go.disabled = false; toast(err.message, true); }
    }
  };
  $('#styleId').onchange = (e) => { e.stopPropagation(); readDraft(); applyStyleDefaults(getStyle(draft.styleId)); draft.seats.forEach((s) => { s.build = !!getStyle(draft.styleId).build; }); saveDraft(); renderHome(); };
  $('#remoteOn') && ($('#remoteOn').onchange = async (e) => {
    e.stopPropagation();
    if (e.target.checked && !confirm('Paired iPads and iPhones on your network will be able to run meetings, browse folders on this PC and let seats build in project folders. Only devices that scan the code can connect. Turn it on?')) { e.target.checked = false; return; }
    try { await post('remote', { on: e.target.checked }); readDraft(); await loadState(); renderHome(); } catch (err) { toast(err.message, true); }
  });
  $('#timeoutSec').onchange = (e) => { e.stopPropagation(); post('config', { timeoutSec: Number($('#timeoutSec').value) }).catch((err) => toast(err.message, true)); };
  $('#buildTimeoutSec').onchange = (e) => { e.stopPropagation(); post('config', { buildTimeoutSec: Number($('#buildTimeoutSec').value) }).catch((err) => toast(err.message, true)); };
  $('#importFile').onchange = async (e) => {
    e.stopPropagation();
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

async function testApp(id) {
  STATE.tests[id] = 'running';
  readDraft(); renderHome();
  try { STATE.tests[id] = await post('test-app', { provider: id }); } catch (err) { STATE.tests[id] = { ok: false, error: err.message }; }
  if (!location.hash.startsWith('#/m/')) { readDraft(); renderHome(); }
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
    <p class="muted small-print" style="margin-top:0">Run meetings from an iPad or iPhone on the same Wi-Fi. The AI apps and your files stay on this PC; the device is just the screen. Each device is paired once with the code below.</p>
    <label class="check" style="margin-bottom:8px"><input type="checkbox" id="remoteOn" ${r.on ? 'checked' : ''}>Allow paired iPads and iPhones on my network</label>
    ${r.on ? (r.pairUrl ? `<div class="pair">${qr}<div class="grow" style="font-size:14px"><b>Scan with the Camera app</b>, open the link, then tap <b>Share → Add to Home Screen</b> for a full-screen app.<p class="muted small-print" style="word-break:break-all">${esc(r.pairUrl)}</p><button class="small danger" id="unpair">Unpair all devices</button></div></div>` : '<p class="muted">No Wi-Fi network address was found on this PC.</p>') : ''}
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
let selId = null;       // the message whose tools are showing (touch screens)
const feedCache = new Map(); // message id -> {sig, el}
const sigs = {};        // last rendered signature of each region
let boardDirty = false; // the chair has unsaved edits in the whiteboard
let unread = 0;         // new replies while the page is hidden
let newBelow = 0;       // new messages below the fold
const NOTIFY_KEY = 'conclave.notify';
const canNotify = () => 'Notification' in window && window.isSecureContext;
const WORKING = { build: 'Building', ballot: 'Voting', summary: 'Summarising', pickup: 'Writing pickup note', rollcall: 'Joining', turn: 'Thinking', handoff: 'Writing a handoff note' };
let viewPage = null;    // the flipchart page the chair is looking at (the page on top unless they flip)
let lastTop = null;     // the page that was on top at the last render
let filesData = null;   // {sig, files, workspace} for the Files tab

const seatOf = (id) => M?.seats.find((s) => s.id === id);
const cannotWork = (seat) => (seat ? cannotWorkIn(M, seat) : null);
const nameOf = (id) => (id === 'chair' ? M.chair.name : id === 'system' ? 'Clerk' : seatOf(id)?.name || 'Unknown');
const running = () => !!M && (M.busy > 0 || M.seats.some((s) => s.status === 'thinking'));

async function openRoom(id) {
  await loadState(); // fresh app health, so the room knows which apps are connected
  es?.close();
  M = null; lastSeen = 0; selId = null; boardDirty = false; newBelow = 0; unread = 0;
  feedCache.clear(); for (const k of Object.keys(sigs)) delete sigs[k];
  document.body.classList.add('in-room');
  document.body.classList.remove('menu-open');
  app.className = '';
  app.onclick = null; app.onchange = null; app.oninput = null;
  app.innerHTML = `
  <div class="room" data-pane="chat">
    <section class="seats" id="seats" aria-label="Seats"></section>
    <section class="main" aria-label="Conversation">
      <div class="conn hidden" id="conn" role="alert">Reconnecting to Conclave Studio… is its window still open on the PC?</div>
      <div class="statusbar" id="statusbar"></div>
      <div class="feedwrap">
        <div id="feed" role="log" aria-live="polite"></div>
        <button class="new-pill hidden" id="newPill" type="button">↓ New messages</button>
        <div class="typing" id="typing"></div>
      </div>
      <div class="needs hidden" id="needs" role="status" aria-live="polite"></div>
      <div class="composer">
        <div class="cin">
          <textarea id="input" rows="1" enterkeyhint="send" autocapitalize="sentences" placeholder="Message the room" title="@Name gives someone the floor; @all addresses everyone" aria-label="Message the room"></textarea>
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
  const input = $('#input');
  input.value = local.get(`conclave.compose.${id}`, '') || '';
  autosize(input);
  es = new EventSource(`/api/events?meeting=${encodeURIComponent(id)}`);
  es.addEventListener('meeting', (ev) => { M = JSON.parse(ev.data); renderRoom(); });
  es.addEventListener('gone', () => { toast('That meeting no longer exists', true); location.hash = '#/'; });
  es.onopen = () => $('#conn')?.classList.add('hidden');
  es.onerror = () => $('#conn')?.classList.remove('hidden');
  try { voices = await voiceProvider('browser').listVoices(); } catch { voices = []; }
}

function renderTop() {
  const style = getStyle(M.styleId);
  const open = M.status === 'open';
  const busy = running();
  const notifyOn = canNotify() && local.get(NOTIFY_KEY) && Notification.permission === 'granted';
  const sig = JSON.stringify([M.title, M.status, M.styleId, M.settings.floor, autoRead, busy, notifyOn, STATE.remote, !!M.adjourning, !!M.settings.testRun]);
  if (sig === sigs.top) return;
  sigs.top = sig;
  const menuOpen = document.body.classList.contains('menu-open');
  topExtra.innerHTML = `
    <b id="mTitle" class="title" title="${esc(M.title)}">${esc(M.title)}</b>
    <span class="pill ${M.status}">${M.settings.testRun ? 'Test run · ' : ''}${esc(style?.name || '')} · ${esc(M.status)}</span>
    <span class="grow"></span>
    ${busy && open && !M.adjourning ? '<button id="pauseBtn" class="stop-btn" title="Let running turns finish and start nothing new">⏸ Pause</button>' : ''}
    ${busy ? '<button id="stopBtn" class="danger stop-btn" title="Cancel every running turn and anything queued">■ Stop</button>' : ''}
    <button class="side-btn" id="sideBtn" aria-label="Show the board">📋 Board</button>
    <button class="more-btn" id="moreBtn" aria-label="More actions" aria-haspopup="true">⋯</button>
    <div class="menu-scrim" id="menuScrim"></div>
    <div class="actions" id="actions">
    <select id="floorSel" title="Who answers when you speak without @mentioning anyone" aria-label="Floor">${Object.entries(FLOOR_MODES).map(([k, v]) => `<option value="${k}" ${M.settings.floor === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
    <button id="voteBtn">🗳 Vote</button>
    <button id="readBtn" title="Read new replies aloud (${autoRead ? 'on' : 'off'})" aria-label="${autoRead ? 'Auto-read on' : 'Auto-read'}">${autoRead ? '🔊<span class="lbl"> Auto-read on</span>' : '🔈<span class="lbl"> Auto-read</span>'}</button>
    ${canNotify() ? `<button id="notifyBtn" title="Notify me when a seat replies while this page is in the background (${notifyOn ? 'on' : 'off'})" aria-label="${notifyOn ? 'Notifications on' : 'Notify me'}">${notifyOn ? '🔔<span class="lbl"> Notifications on</span>' : '🔕<span class="lbl"> Notify me</span>'}</button>` : ''}
    <button id="minutesBtn">Minutes</button>
    <button id="exportBtn" title="Write the minutes, decisions, actions, pickup notes and every delivery to this meeting's folder, now">Export files</button>
    <button id="settingsBtn" title="Title, time box, words per turn, voting rule">Settings</button>
    <button id="reuseBtn" title="Start a new meeting with the same format, seats and settings">Reuse setup</button>
    ${M.adjourning ? '<button id="endBtn" class="danger" disabled title="Waiting for replies that were already under way, then for the pickup notes">Adjourning…</button>' : open ? '<button id="endBtn" class="danger">Adjourn</button>' : '<button id="resumeBtn" class="primary">Resume</button>'}
    <button id="menuClose" class="more-close">Cancel</button>
    </div>`;
  if (menuOpen) document.body.classList.add('menu-open');
  const closeMenu = () => document.body.classList.remove('menu-open');
  $('#moreBtn').onclick = () => document.body.classList.add('menu-open');
  $('#menuScrim').onclick = closeMenu;
  $('#menuClose').onclick = closeMenu;
  $('#actions').addEventListener('click', (e) => { if (e.target.closest('button')) setTimeout(closeMenu, 0); });
  $('#sideBtn').onclick = () => $('.room')?.classList.toggle('side-open');
  $('#pauseBtn') && ($('#pauseBtn').onclick = () => post(`meetings/${M.id}/pause`).then((r) => toast(r.finishing ? `Pausing: ${r.finishing} running turn${r.finishing === 1 ? '' : 's'} will finish, and nothing new starts` : 'Paused')).catch((err) => toast(err.message, true)));
  $('#stopBtn') && ($('#stopBtn').onclick = () => post(`meetings/${M.id}/stop`).catch((err) => toast(err.message, true)));
  $('#floorSel').onchange = (e) => api(`meetings/${M.id}`, { method: 'PATCH', body: { settings: { floor: e.target.value } } }).then(() => toast(`Floor: ${FLOOR_MODES[e.target.value].label}`));
  $('#voteBtn').onclick = () => openVote();
  $('#readBtn').onclick = () => { autoRead = !autoRead; if (!autoRead) stopReading(); renderTop(); };
  $('#notifyBtn') && ($('#notifyBtn').onclick = toggleNotify);
  $('#minutesBtn').onclick = openMinutes;
  $('#exportBtn').onclick = exportFiles;
  $('#settingsBtn').onclick = openSettings;
  $('#reuseBtn').onclick = reuseSetup;
  $('#endBtn') && ($('#endBtn').onclick = openAdjourn);
  $('#resumeBtn') && ($('#resumeBtn').onclick = openResume);
}

/** Work the chair assigned that has not arrived. */
const tasksLeft = () => (M.tasks || []).filter((t) => !['delivered', 'dropped'].includes(t.status));
const taskState = (t) => (t.status === 'open' ? 'in progress' : `not delivered: ${t.why || 'no reason given'}`);

async function openAdjourn() {
  const id = M.id, left = tasksLeft();
  $('#endMissing').innerHTML = left.length ? `<p style="margin:0" class="needwarn"><b>${left.length} piece${left.length === 1 ? '' : 's'} of assigned work ${left.length === 1 ? 'has' : 'have'} not arrived:</b></p>
    <ul class="missing">${left.map((t) => `<li><b>${esc(nameOf(t.seatId))}</b>: ${esc(t.text.slice(0, 160))}${t.text.length > 160 ? '…' : ''}<br><span class="muted small-print">${esc(taskState(t))}</span></li>`).join('')}</ul>
    <p class="muted small-print" style="margin:0">To chase or drop any of it, keep the meeting open and use the Work tab. If you adjourn, the record lists what never arrived.</p>` : '';
  const owed = M.actions.filter((a) => !a.done && a.owner).length;
  if (owed) $('#endMissing').innerHTML += `<p class="muted small-print" style="margin:0">${owed} action${owed === 1 ? ' is' : 's are'} still open. Each owner is asked to close the ones that are finished.</p>`;
  $('#endOk').textContent = left.length ? 'Adjourn anyway' : 'Adjourn';
  if (await sheet($('#endDlg')) !== 'ok') return;
  await post(`meetings/${id}/adjourn`, { anyway: left.length > 0 }).catch((err) => toast(err.message, true));
}

async function openResume() {
  const id = M.id, dlg = $('#resumeDlg');
  $('#resumeSeats').innerHTML = M.seats.filter((s) => !s.removed).map((s) => `<label class="check wrap"><input type="checkbox" value="${s.id}" ${s.muted ? '' : 'checked'}>${esc(s.name)} <span class="muted">${esc(s.role)} · ${esc(provName(s.provider))}</span></label>`).join('');
  const boxes = () => $$('#resumeSeats input');
  const ok = () => { $('#resumeOk').disabled = !boxes().some((b) => b.checked); };
  $('#resumeAll').onclick = () => { boxes().forEach((b) => { b.checked = true; }); ok(); };
  $('#resumeNone').onclick = () => { boxes().forEach((b) => { b.checked = false; }); ok(); };
  $('#resumeSeats').onchange = ok;
  ok();
  if (await sheet(dlg) !== 'ok') return;
  await post(`meetings/${id}/convene`, { seatIds: boxes().filter((b) => b.checked).map((b) => b.value), rollcall: dlg.querySelector('[name=rollcall]').checked }).catch((err) => toast(err.message, true));
}

/** What a seat can do with files, on its card. */
function filesPill(s) {
  if (!M.workspace) return '';
  if (s.working === 'build') return ' <span class="pill build" title="Changing files in the project folder now">changing files</span>';
  return s.build && provBuilds(s.provider) ? ' <span class="pill build" title="Creates and edits files in the project folder">builds</span>'
    : ` <span class="pill" title="${provBuilds(s.provider) ? 'Reads the project files. Press Let it build to let it change them.' : NO_BUILD_TIP}">reads files</span>`;
}

function seatStatus(s) {
  if (s.status === 'thinking') return `<div class="st"><span class="spin"></span>${WORKING[s.working] || 'Thinking'}… <span data-since="${s.since}"></span></div>`;
  if (s.held === 'line') return '<div class="st">Waiting to start: four seats at a time</div>';
  if (s.benched) return `<div class="st err">Sitting out after ${s.benched.missing ? 'its app could not be found' : 'failed turns'}: ${esc(s.benched.reason || '')}</div>`;
  if (s.status === 'error') return `<div class="st err">${esc(s.lastError || 'Error')}</div>`;
  if (s.outOf) return `<div class="st err">${esc(provName(s.provider))} ${s.outOf === 'credits' ? 'is out of credits' : 'has hit its usage limit'}: not ready until it answers again</div>`;
  if (s.held) return '<div class="st">Starts its build turn when the vote closes</div>';
  const hand = M.hands.includes(s.id);
  return `<div class="st">${s.muted ? 'Muted: still in the room and following along, but does not speak' : hand ? '✋ Wants the floor' : s.lastMs ? `Ready · last answer ${fmtElapsed(Math.round(s.lastMs / 1000))}` : 'Ready'}</div>`;
}

/** What a seat just did, is doing and will do next: a look over its shoulder. */
function workHtml(s) {
  const w = s.work || {};
  const doing = s.status === 'thinking' ? `${WORKING[s.working] || 'Thinking'}${w.doing ? `: ${w.doing}` : ''}` : w.doing;
  const rows = [['did', '✓', 'Just did', w.did], ['doing', '▶', 'Doing', doing], ['next', '→', 'Next', w.next]].filter((r) => r[3]);
  return rows.length ? `<ul class="work">${rows.map(([k, i, label, v]) => `<li class="${k}" title="${label}"><i aria-hidden="true">${i}</i><span><span class="sr-only">${label}: </span>${esc(v)}</span></li>`).join('')}</ul>` : '';
}

function renderSeats() {
  const lastErr = (s) => M.transcript.findLast((x) => x.kind === 'error' && x.seatId === s.id && x.retry && !x.retried);
  const seats = M.seats.filter((s) => !s.removed);
  const gone = M.seats.filter((s) => s.removed);
  const sig = JSON.stringify([seats.map((s) => [s.id, s.name, s.role, s.stance, s.usualRole, s.provider, s.model, s.status, s.working, s.since, s.lastError, s.muted, s.benched, s.build, s.facilitator, s.lastMs, s.personaId, s.work, s.held, s.outOf, lastErr(s)?.id]), gone.map((s) => s.id), M.hands, !!M.workspace, STATE.health]);
  if (sig !== sigs.seats) {
    sigs.seats = sig;
    const el = $('#seats');
    el.innerHTML = seats.map((s) => {
      const err = lastErr(s);
      const busy = s.status === 'thinking';
      return `<div class="seat st-${s.status} ${s.muted ? 'muted' : ''} ${s.benched ? 'benched' : ''}" data-seat="${s.id}">
      <div class="hd">${avatar(s)}<div class="grow"><div class="nm">${esc(s.name)}${s.facilitator ? ' <span class="pill">facilitator</span>' : ''}${filesPill(s)}</div><div class="rl" title="${esc(s.role)}">${esc(s.role)}${s.usualRole ? ` <span class="muted">(usually ${esc(s.usualRole)})</span>` : ''}</div>${s.stance ? `<div class="stance">Stance: ${esc(s.stance)}</div>` : ''}</div></div>
      <div class="provline"><select class="appsel" data-swap="${s.id}" ${busy ? 'disabled' : ''} title="${busy ? 'Wait for this turn to finish, or cancel it, to switch apps' : 'Move this seat to another AI app. It keeps its name, role and lists, and carries a handoff note across.'}" aria-label="AI app for ${esc(s.name)}">${appOptions(s.provider, (p) => provName(p.id))}</select>${s.model ? ` <span class="muted small-print">${esc(s.model)}</span>` : ''}</div>
      ${workHtml(s)}
      ${seatStatus(s)}
      <div class="acts">
        ${busy ? `<button class="small" data-cancel="${s.id}">Cancel</button><button class="small" data-assign="${s.id}" title="Queue a piece of work: it starts when this turn ends">Assign next…</button>` : `${err ? `<button class="small primary" data-retry="${err.id}">Retry</button>` : ''}<button class="small" data-floor="${s.id}">Give floor</button><button class="small" data-assign="${s.id}" title="Give this seat a piece of work to deliver in full">Assign…</button>`}
        ${s.benched && !busy ? `<button class="small" data-unbench="${s.id}" title="Include it in rounds and votes again">Bring back</button>` : ''}
        <button class="small" data-mute="${s.id}" title="${s.muted ? 'Let this seat speak again' : 'Keep this seat in the room, following along, but stop it speaking'}">${s.muted ? 'Unmute' : 'Mute'}</button>
        <button class="small" data-role="${s.id}" title="Change this seat's role or stance, make it the facilitator, or swap roles with another seat">Role…</button>
        ${M.workspace && provBuilds(s.provider) ? `<button class="small" data-build="${s.id}" title="Allow or stop file changes in the project folder">${s.build ? 'Stop building' : 'Let it build'}</button>` : ''}
        <button class="small danger" data-dismiss="${s.id}" title="Remove this seat from the meeting, with a notice to the room">Dismiss</button>
      </div></div>`;
    }).join('') + (gone.length ? `<div class="dismissed">Dismissed: ${gone.map((s) => `<span>${esc(s.name)}</span><button class="small" data-readmit="${s.id}" title="Bring ${esc(s.name)} back into the meeting">Readmit</button>`).join('')}</div>` : '')
      + `<div class="addseats"><button class="small" data-addseat="1">+ Add a seat</button></div>`;
    fixAvatars(el);
    tickTimers();
  }
  const trouble = M.seats.filter((s) => s.status === 'error' || s.benched).length;
  const badge = $('#seatBadge');
  if (badge) { badge.textContent = trouble; badge.classList.toggle('hidden', !trouble); }
  const names = M.seats.filter((s) => !s.removed && !s.muted).map((s) => s.name);
  const msig = JSON.stringify(names);
  if (msig !== sigs.mentions) { sigs.mentions = msig; $('#mentions').innerHTML = [...names, 'all'].map((n) => `<button class="small" data-mention="${esc(n)}">@${esc(n)}</button>`).join(''); }
  const thinking = M.seats.filter((s) => s.status === 'thinking');
  $('#typing').textContent = thinking.length ? `${thinking.map((s) => s.name).join(', ')} ${thinking.length > 1 ? 'are' : 'is'} ${thinking.every((s) => s.working === 'build') ? 'building' : 'thinking'}…` : '';
}

function changedHtml(x) {
  if (!x.changed?.length) return '';
  const n = x.changed.length + (x.changedMore || 0);
  const label = { A: 'added', M: 'changed', D: 'deleted', R: 'renamed' };
  return `<details class="files"><summary>${n} file${n === 1 ? '' : 's'} ${x.reverted ? 'changed (undone)' : 'changed'}${x.sha ? ` · checkpoint ${esc(x.sha)}` : ''}</summary>
    <ul>${x.changed.map((f) => `<li><span class="fst fst-${esc(f.st)}">${esc(label[f.st] || f.st)}</span> ${esc(f.path)}</li>`).join('')}${x.changedMore ? `<li class="muted">and ${x.changedMore} more</li>` : ''}</ul>
    ${x.sha && !x.reverted ? `<button class="small" data-revert="${x.id}" title="Undo this turn's changes with git revert">Undo these changes</button>` : ''}
  </details>`;
}

const lateHtml = (x) => (x.late ? ' <span class="pill late" title="This turn was already under way when you adjourned. What it proposed or delivered is kept, and it started no new turns.">finished after adjourning</span>' : '');

function msgHtml(x) {
  const names = M.seats.map((s) => s.name).concat(M.chair.name);
  if (x.from === 'system' && x.kind === 'error') {
    return `<div class="msg error" data-id="${x.id}">⚠ ${esc(x.text)} ${x.retry && !x.retried ? `<button class="small" data-retry="${x.id}">Retry</button>` : ''}</div>`;
  }
  if (x.from === 'system') return `<div class="msg system" data-id="${x.id}">${renderMarkdown(x.text)}</div>`;
  if (x.kind === 'pass') return `<div class="msg pass" data-id="${x.id}">${esc(x.text)}${lateHtml(x)}${changedHtml(x)}</div>`;
  const seat = seatOf(x.from);
  const isChair = x.from === 'chair';
  const long = (x.text || '').split(/\s+/).length > 120;
  const open = expanded.has(x.id);
  const body = renderMarkdown(x.text || '', names);
  return `<div class="msg ${isChair ? 'chair' : ''}" data-id="${x.id}">
    <div class="mhead">${isChair ? `<span class="ava" style="background:var(--accent)">${esc(M.chair.name[0] || 'C')}</span>` : avatar(seat)}
      <b>${esc(nameOf(x.from))}</b><span>${esc(isChair ? M.chair.title : seat?.role || '')}</span>
      <span>· ${new Date(x.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${x.ms ? ` · ${fmtElapsed(Math.round(x.ms / 1000))}` : ''}${x.kind === 'ballot' ? ' · ballot' : ''}</span>${lateHtml(x)}
      <span class="mtools"><button class="small" data-read="${x.id}" title="Read aloud" aria-label="Read aloud">🔈</button><button class="small" data-copy="${x.id}" title="Copy" aria-label="Copy">⧉</button></span></div>
    ${x.summary && !open ? `<div class="kp"><b>Key points</b>${renderMarkdown(x.summary)}</div>` : ''}
    <div class="md ${long && !open ? 'clamp' : ''}">${body}</div>
    ${long ? `<button class="more" data-more="${x.id}">${open ? 'Show less' : 'More'}</button>` : ''}
    ${changedHtml(x)}
  </div>`;
}

const msgSig = (x) => [x.kind, x.late ? 1 : 0, x.text, x.summary || '', x.retried ? 1 : 0, x.reverted ? 1 : 0, expanded.has(x.id) ? 1 : 0, x.changed?.length || 0, x.from === 'chair' ? M.chair.name : seatOf(x.from)?.name || '', seatOf(x.from)?.role || ''].join('\u0001');
const htmlToEl = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

/** Keyed rendering: unchanged messages keep their DOM node, so selections and open details survive. */
function renderFeed() {
  const feed = $('#feed');
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
  const msgs = M.transcript.filter((x) => !x.private);
  if (!msgs.length) {
    feedCache.clear();
    feed.innerHTML = '<p class="muted empty-feed">The room is ready.</p>';
    return;
  }
  feed.querySelector('.empty-feed')?.remove();
  const keep = new Set();
  const fresh = [];
  let prev = null;
  for (const x of msgs) {
    keep.add(x.id);
    const sig = msgSig(x);
    let entry = feedCache.get(x.id);
    if (!entry || entry.sig !== sig) {
      const el = htmlToEl(msgHtml(x));
      if (x.id === selId) el.classList.add('sel');
      if (reading?.id === x.id) el.classList.add('reading');
      if (entry) {
        const openDetails = entry.el.querySelector('details.files')?.open;
        if (openDetails) el.querySelector('details.files')?.setAttribute('open', '');
        entry.el.replaceWith(el);
      } else fresh.push(x);
      entry = { sig, el };
      feedCache.set(x.id, entry);
      fixAvatars(el);
    }
    const want = prev ? prev.nextSibling : feed.firstChild;
    if (entry.el !== want) feed.insertBefore(entry.el, want);
    prev = entry.el;
  }
  for (const [id, e] of feedCache) if (!keep.has(id)) { e.el.remove(); feedCache.delete(id); }

  const first = !lastSeen;
  const arrived = fresh.filter((x) => x.ts > lastSeen);
  if (first || nearBottom) { feed.scrollTop = feed.scrollHeight; newBelow = 0; }
  else if (arrived.length) newBelow += arrived.length;
  $('#newPill').classList.toggle('hidden', !newBelow);
  if (newBelow) $('#newPill').textContent = `↓ ${newBelow} new message${newBelow === 1 ? '' : 's'}`;
  if (!first) {
    const replies = arrived.filter((x) => seatOf(x.from) && (x.kind === 'msg' || x.kind === 'ballot'));
    if (autoRead) for (const x of replies.filter((r) => r.kind === 'msg')) enqueueRead(x.id);
    if (document.hidden && replies.length) { unread += replies.length; notify(replies); }
  }
  updateTitle();
  lastSeen = Math.max(lastSeen || 1, ...M.transcript.map((x) => x.ts));
}

function updateTitle() {
  if (!M) return;
  document.title = `${unread ? `(${unread}) ` : ''}${M.title} · Conclave Studio`;
}

function notify(replies) {
  if (!canNotify() || !local.get(NOTIFY_KEY) || Notification.permission !== 'granted') return;
  const x = replies.at(-1);
  try {
    const n = new Notification(`${nameOf(x.from)} replied · ${M.title}`, { body: stripMarkdown(x.text || '').slice(0, 160), tag: `conclave-${M.id}` });
    n.onclick = () => { window.focus(); n.close(); };
  } catch { /* notifications can be blocked by the system */ }
}

async function toggleNotify() {
  if (local.get(NOTIFY_KEY) && Notification.permission === 'granted') { local.del(NOTIFY_KEY); sigs.top = null; renderTop(); return; }
  const p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (p !== 'granted') return toast('Notifications are blocked for this page in the browser settings', true);
  local.set(NOTIFY_KEY, true);
  sigs.top = null; renderTop();
  toast('You will be notified when a seat replies while this page is in the background');
}

function sideSig() {
  const pick = { board: [M.pages, M.page, viewPage, boardDirty], work: [M.seats, M.actions, M.tasks], files: [filesData, M.fileNotes, M.workCopy], agenda: M.agenda, rulings: [M.rulings, M.settings.testRun], list: [M.list, M.listCap, showAside], actions: [M.actions, showAside], motions: M.motions, votes: [M.votes, M.assets], assets: [M.assets, M.signs, M.workspace] }[sideTab];
  return JSON.stringify([sideTab, pick, M.seats.map((s) => s.name), STATE.remote]);
}

/** The files tab reads the project folder through the bridge, again whenever a turn may have changed it. */
function loadFiles() {
  const sig = JSON.stringify([M.id, M.transcript.length, M.checkpoints, M.fileNotes]);
  if (filesData?.sig === sig || filesData?.loading === sig) return;
  const id = M.id;
  filesData = { ...(filesData?.sig?.startsWith(`["${id}"`) ? filesData : { files: null }), loading: sig };
  api(`meetings/${id}/files`).then((r) => { if (M?.id !== id) return; filesData = { sig, files: r.files, workspace: r.workspace }; renderSide(); })
    .catch((e) => { filesData = { sig, files: [], error: e.message }; renderSide(); });
}

const ago = (ts) => { const s = Math.max(0, Math.round((Date.now() - ts) / 1000)); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };

function flipchartHtml() {
  const pages = M.pages || [];
  // follow the page on top when it changes, unless the chair is editing the page they are looking at
  if (M.page !== lastTop && !boardDirty) { viewPage = M.page; }
  lastTop = M.page;
  if (!pages.some((p) => p.id === viewPage)) viewPage = M.page || pages[0]?.id || null;
  const p = pages.find((x) => x.id === viewPage);
  const i = pages.indexOf(p);
  sigs.boardBase = p ? p.text || '' : '';
  const head = `<div class="flip-head">
      <button class="small" data-pagego="-1" ${i <= 0 ? 'disabled' : ''} aria-label="Previous page">◀</button>
      <select id="pageSel" aria-label="Flipchart page">${pages.map((x, n) => `<option value="${x.id}" ${x.id === viewPage ? 'selected' : ''}>${n + 1}. ${esc(x.title)}${x.id === M.page ? ' (on top)' : ''}</option>`).join('') || '<option>No pages yet</option>'}</select>
      <button class="small" data-pagego="1" ${i < 0 || i >= pages.length - 1 ? 'disabled' : ''} aria-label="Next page">▶</button>
      <button class="small" id="newPage" title="Start a new page for a new subject and put it on top">+ Page</button>
    </div>`;
  if (!p) return `${head}<p class="muted small-print">The flipchart has one page per major subject, with the current one on top. The facilitator starts pages with [[PAGE: subject]]; you can add one with <b>+ Page</b>.</p>`;
  return `${head}
    <div class="flip-sub">Page ${i + 1} of ${pages.length} · ${p.id === M.page ? '<span class="top">On top: the page every seat sees</span>' : `<button class="small" data-pagetop="${p.id}" title="Make this the page every seat sees">Put on top</button>`}${p.by ? ` · last written by ${esc(nameOf(p.by))}` : ''}${p.ts ? ` ${ago(p.ts)}` : ''}</div>
    <p class="board-note hidden" id="boardNote">This page changed while you were editing. <b>Save</b> keeps your version; <b>Discard</b> shows the new one.</p>
    <label class="small-print">Subject<input id="pageTitle" value="${esc(p.title)}"></label>
    <textarea id="boardText" placeholder="Subject, decisions, open questions, positions…">${esc(p.text || '')}</textarea>
    <div class="row" style="justify-content:flex-start;margin-top:6px"><button class="small" id="saveBoard" style="flex:none">Save page</button><button class="small hidden" id="discardBoard" style="flex:none">Discard changes</button><span class="grow"></span><button class="small danger" data-delpage="${p.id}" style="flex:none" title="Tear this page off the flipchart">Tear off</button></div>`;
}

function workHtmlAll() {
  const seats = M.seats.filter((s) => !s.removed);
  const openActs = M.actions.map((a, i) => ({ a, n: i + 1 })).filter(({ a }) => !a.done);
  const unowned = openActs.filter(({ a }) => !a.owner);
  return `<p class="muted small-print" style="margin-top:0">What each seat just did, is doing and will do next, and the open actions it owns.</p>${seats.map((s) => {
    const mine = openActs.filter(({ a }) => a.owner === s.id);
    const files = new Set(M.transcript.filter((x) => x.from === s.id && x.changed?.length && !x.reverted).flatMap((x) => x.changed.map((f) => f.path)));
    return `<div class="workload"><div class="hd">${avatar(s)}<div class="grow"><b>${esc(s.name)}</b><small>${esc(s.role)}${s.facilitator ? ' · facilitator' : ''}${s.muted ? ' · muted' : ''} · ${esc(provName(s.provider))}${files.size ? ` · ${files.size} file${files.size === 1 ? '' : 's'} changed` : ''}</small></div></div>
      ${workHtml(s) || '<p class="muted small-print" style="margin:4px 0 0">No work line yet.</p>'}
      ${tasksLeft().filter((t) => t.seatId === s.id).map((t) => `<div class="task"><span class="grow"><b>Assigned:</b> ${esc(t.text.slice(0, 160))}${t.text.length > 160 ? '…' : ''}<small class="${t.status === 'open' ? 'muted' : 'needwarn'}">${esc(taskState(t))}</small></span>${t.status === 'open' ? '' : `<button class="small" data-reassign="${t.id}" title="Open the assignment again, to change or send it">Assign again…</button>`}<button class="small" data-droptask="${t.id}" title="You no longer need this. It is not counted as missing.">Drop</button></div>`).join('')}
      ${mine.length ? `<ul class="mine">${mine.map(({ a, n }) => `<li>Action ${n}: ${esc(a.text)}</li>`).join('')}</ul>` : ''}</div>`;
  }).join('')}${unowned.length ? `<h3>Actions with no owner</h3><ul class="items">${unowned.map(({ a, n }) => `<li><span class="grow">Action ${n}: ${esc(a.text)}</span></li>`).join('')}</ul>` : ''}`;
}

/** What the chair has decided: every seat is given these on every turn. */
function rulingsHtml() {
  const all = M.rulings || [];
  const row = (r) => {
    const by = all.find((x) => x.replaces === r.id);
    return `<li class="${by ? 'done' : ''}"><span class="grow"><b>Ruling ${r.n}${M.settings.testRun ? ' (hypothetical)' : ''}</b> ${esc(r.text)}<small>${r.asks?.length ? `Answers ${r.asks.map((a) => `${esc(nameOf(a.from))}: “${esc(a.text)}”`).join(' · ')}<br>` : ''}${by ? `Replaced by ruling ${by.n}` : `${ago(r.ts)}${r.msgId ? ` · <a href="#" data-goto="${r.msgId}">Go to the message</a>` : ''}`}</small></span>${by ? '' : `<button class="small" data-rulingedit="${r.id}" title="Record a new ruling in its place. The old one stays in the record.">Replace…</button><button class="small danger" data-rulingdel="${r.id}" aria-label="Remove ruling ${r.n}" title="This was not a ruling">✕</button>`}</li>`;
  };
  return `<p class="muted small-print" style="margin-top:0">What you have decided. Every seat gets these on every turn, and a question they already answer does not come back to you. Your answer to a seat's question is added by itself: remove it if it was not a decision.</p>
    <ul class="items">${all.map(row).reverse().join('') || '<li class="muted">No rulings yet.</li>'}</ul>
    <div class="row" style="margin-top:8px"><input id="newRuling" placeholder="Record a ruling" aria-label="Record a ruling" enterkeyhint="done"><button class="small" id="addRuling" style="flex:none">Add</button></div>`;
}

function filesHtml() {
  if (!M.workspace) return '<p class="muted">This meeting has no project folder, so there are no files to track. Seats can still share text and log assets.</p>';
  loadFiles();
  if (!filesData?.files) return '<p class="muted">Reading the project folder…</p>';
  if (filesData.error) return `<p class="bad">${esc(filesData.error)}</p>`;
  const rows = filesData.files.map((f) => {
    const who = f.last ? (f.last.by === 'chair' ? 'You (material)' : `${esc(nameOf(f.last.by))}${f.last.reverted ? ' (undone)' : ''}`) : '<span class="muted">before this meeting</span>';
    const st = f.note ? `<span class="fstate ${esc(f.note.status.toLowerCase().replace(/\s+/g, '-'))}" title="Set by ${esc(nameOf(f.note.by))}">${esc(f.note.status)}</span>` : '';
    return `<tr><td class="p">${esc(f.path)} ${st}</td><td>${who}</td><td class="st">${ago(f.mtime)}</td></tr>`;
  }).join('');
  const wc = M.workCopy;
  return `<p class="muted small-print" style="margin-top:0">Everything in the project folder, newest first: who changed it last in this meeting, and the state the facilitator has recorded with [[FILE]]. Ask the facilitator about any of it.</p>
    ${wc ? `<p class="small-print copynote"><b>Seats work in a copy on this PC.</b> ${esc(wc.why || '')} Files are copied both ways around every turn${wc.synced ? `, last ${ago(wc.synced)}` : ''}.<br><code class="path">${esc(wc.dir)}</code></p>` : ''}
    <div class="row" style="justify-content:flex-start">${STATE.remote ? '' : `<button class="small" data-openws="1" style="flex:none">Open folder</button>${wc ? '<button class="small" data-openws="copy" style="flex:none">Open the copy</button>' : ''}`}${wc ? '' : '<button class="small" id="useCopy" style="flex:none" title="For a cloud drive folder that seats cannot read or write">Work in a copy on this PC…</button>'}</div>
    ${rows ? `<table class="files-table"><tbody>${rows}</tbody></table>` : '<p class="muted">The folder is empty so far.</p>'}${filesData.files.length >= 400 ? '<p class="muted small-print">Showing the first 400 files.</p>' : ''}`;
}

let showAside = false; // archived items are shown on the List and Actions tabs

/** The clear-up buttons above the working list and the actions. */
function clearUpHtml(key) {
  const all = M[key];
  const open = all.filter((i) => !i.done).length, closed = all.filter((i) => i.done && !i.archived).length, aside = all.filter((i) => i.archived).length;
  if (!all.length) return '';
  return `<div class="row clearup" style="justify-content:flex-start">
    ${closed ? `<button class="small" data-archive="${key}:closed" style="flex:none" title="Take finished and merged items off this list. They stay in the minutes.">Archive ${closed} closed</button>` : ''}
    ${open ? `<button class="small" data-archive="${key}:open" style="flex:none" title="Set every open item aside, to start fresh">Archive all open…</button>` : ''}
    ${aside ? `<button class="small" data-aside="1" style="flex:none">${showAside ? 'Hide' : 'Show'} ${aside} archived</button>` : ''}
  </div>`;
}

const VOTE_STATE = { waiting: 'Waiting its turn', asking: 'Voting now…', busy: 'Busy with other work: votes when it is free', later: 'Skipped for now: votes last', in: 'Voted', absent: 'Absent' };
/** How a vote that is being taken stands: ballots in, seats left, and roughly how long it will take. */
function voteProgress(v) {
  const roll = v.roll || [], left = roll.filter((r) => !['in', 'absent'].includes(r.state));
  const timed = roll.filter((r) => r.ms);
  const each = timed.length ? timed.reduce((n, r) => n + r.ms, 0) / timed.length : 0;
  // how long a busy seat will take is anyone's guess, so only the seats that can vote now are counted
  const free = left.filter((r) => r.state !== 'busy').length, secs = Math.round((v.visibility === 'roll' ? each * free : each) / 1000);
  const eta = free && secs >= 5 ? (v.visibility === 'roll' ? `about ${fmtElapsed(secs)} to go` : `about ${fmtElapsed(secs)} a ballot`) : '';
  return { roll, left, cast: roll.filter((r) => r.state === 'in').length, eta };
}
function openVoteHtml(v) {
  const p = voteProgress(v);
  const row = (r) => {
    const done = ['in', 'absent'].includes(r.state);
    const now = r.state === 'busy' ? `<button class="small" data-votenow="${v.id}:${r.seatId}" title="Cancel what it is doing and take its ballot now">Vote now</button>` : '';
    const skip = `<button class="small" data-voteskip="${v.id}:${r.seatId}" title="${r.state === 'later' ? 'Leave this seat out of the vote: it is recorded as absent' : 'Take the other ballots first. Press again to leave this seat out.'}">${r.state === 'later' ? 'Leave out' : 'Skip'}</button>`;
    return `<li class="r-${r.state}"><span class="grow"><b>${esc(nameOf(r.seatId))}</b><small>${VOTE_STATE[r.state] || ''}${r.state === 'in' && r.ms ? ` in ${fmtElapsed(Math.round(r.ms / 1000))}` : ''}</small></span>${done ? '' : now + skip}</li>`;
  };
  return `<li class="openvote"><div class="grow"><b>${esc(v.question)}</b><small>${p.cast} of ${p.roll.length} in${p.eta ? ` · ${p.eta}` : ''}</small>
    <ul class="roll">${p.roll.map(row).join('')}</ul>
    <button class="small danger" data-voteclose="${v.id}" title="Count the ballots that are in. Everyone else is recorded as absent.">Close vote now</button></div></li>`;
}

/** Where an asset's file is: the last few parts of its path, which is what tells files apart. */
const fileNote = (a) => (a.file ? `<br><span title="${esc(a.file)}">📄 ${esc(a.file.split(/[\\/]/).slice(-2).join('/'))}</span>` : '');

function renderSide() {
  const openActs = M.actions.filter((a) => !a.done).length;
  const shown = (key) => M[key].filter((i) => !i.archived).length;
  const counts = { board: (M.pages || []).length || (M.board ? '•' : ''), work: '', files: '', agenda: M.agenda.length, rulings: (M.rulings || []).length, list: shown('list'), actions: openActs ? `${openActs}/${shown('actions')}` : shown('actions'), motions: M.motions.length, votes: M.votes.length, assets: M.assets.filter((a) => !a.retired).length };
  const labels = { board: 'Flipchart', work: 'Work', files: 'Files', agenda: 'Agenda', rulings: 'Rulings', list: 'List', actions: 'Actions', motions: 'Motions', votes: 'Votes', assets: 'Assets' };
  const tsig = JSON.stringify([sideTab, counts]);
  if (tsig !== sigs.tabs) {
    sigs.tabs = tsig;
    $('#tabs').innerHTML = Object.keys(labels).map((k) => `<button class="tab ${sideTab === k ? 'on' : ''}" data-tab="${k}" role="tab" aria-selected="${sideTab === k}">${labels[k]}${counts[k] ? `<span class="n">${counts[k]}</span>` : ''}</button>`).join('');
  }
  const pane = $('#pane');
  // never sweep away what the chair is typing in the panel
  const typing = pane.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  const viewedText = () => (M.pages || []).find((p) => p.id === viewPage)?.text || '';
  if (typing && sigs.sideTab === sideTab) {
    if (sideTab === 'board' && boardDirty && viewedText() !== sigs.boardBase) $('#boardNote')?.classList.remove('hidden');
    return;
  }
  const sig = sideSig();
  if (sig === sigs.side) return;
  sigs.side = sig; sigs.sideTab = sideTab;
  if (sideTab === 'board') {
    if (boardDirty) { if (viewedText() !== sigs.boardBase) $('#boardNote')?.classList.remove('hidden'); return; }
    pane.innerHTML = flipchartHtml();
    return;
  }
  if (sideTab === 'work') { pane.innerHTML = workHtmlAll(); fixAvatars(pane); return; }
  if (sideTab === 'rulings') { pane.innerHTML = rulingsHtml(); return; }
  if (sideTab === 'files') { pane.innerHTML = filesHtml(); return; }
  const item = (it, key, extra = '') => `<li class="${it.done ? 'done' : ''}"><input type="checkbox" data-toggle="${key}:${it.id}" ${it.done ? 'checked' : ''} aria-label="Done"><span class="grow">${esc(it.text)}<small>${esc(nameOf(it.by || 'chair'))}${extra}</small></span></li>`;
  // items keep their numbers when others are archived, because seats refer to them by number
  const listed = (key, line) => M[key].map((i, n) => ({ i, n })).filter(({ i }) => showAside || !i.archived).map(({ i, n }) => (i.archived
    ? `<li class="aside"><span class="grow">${n + 1}. ${esc(i.text)}<small>${i.archivedOpen ? 'Set aside while open' : 'Closed'}</small></span><button class="small" data-restore="${key}:${i.id}">Bring back</button></li>`
    : `${item({ ...i, text: `${n + 1}. ${i.text}` }, key, line(i)).replace(/<\/li>$/, '')}<button class="small quiet" data-setaside="${key}:${i.id}" title="Take it off this list. It stays in the record and can come back.">Archive</button></li>`)).join('');
  if (sideTab === 'agenda') pane.innerHTML = `<ul class="items">${M.agenda.map((a) => item({ ...a, by: 'chair' }, 'agenda')).join('') || '<li class="muted">No agenda yet.</li>'}</ul><div class="row" style="margin-top:8px"><input id="newAgenda" placeholder="Add an agenda item" enterkeyhint="done"><button class="small" id="addAgenda" style="flex:none">Add</button></div>`;
  if (sideTab === 'list') {
    const open = M.list.filter((i) => !i.done).length;
    const head = M.list.length ? `<p class="small-print muted" style="margin-top:0">${open} open, room for ${M.listCap}${open >= M.listCap ? ' · full: only the facilitator can add until some are merged, closed or archived, or you raise the limit in Settings' : ''}</p>${clearUpHtml('list')}` : '';
    const also = (i) => `${i.also?.length ? ` · also: ${i.also.map(nameOf).join(', ')}` : ''}${i.mergedInto ? ` · merged into ${M.list.findIndex((x) => x.id === i.mergedInto) + 1}` : ''}`;
    pane.innerHTML = `${head}<ul class="items">${listed('list', also) || `<li class="muted">${M.list.length ? 'Everything here is archived.' : 'Seats add items with [[PROPOSE: …]].'}</li>`}</ul>`;
  }
  const ownerNote = (i) => { if (!i.owner) return ` · no owner yet${i.from ? ` (was ${nameOf(i.from)})` : ''}`; const why = cannotWork(M.seats.find((s) => s.id === i.owner)); return ` · owner: ${nameOf(i.owner)}${why ? ` ⚠ ${why}` : ''}`; };
  if (sideTab === 'actions') pane.innerHTML = `${clearUpHtml('actions')}<ul class="items">${listed('actions', (i) => `${ownerNote(i)}${i.done && i.doneBy ? ` · closed by ${nameOf(i.doneBy)}` : ''}`) || `<li class="muted">${M.actions.length ? 'Everything here is archived.' : 'Seats propose actions with [[ACTION: @Name — task]]. The facilitator chases them.'}</li>`}</ul>`;
  if (sideTab === 'motions') pane.innerHTML = `<ul class="items">${M.motions.map((o) => `<li><span class="grow">${esc(o.text)}<small>${esc(nameOf(o.by))} · ${esc(o.status)}</small></span>${o.status === 'tabled' ? `<button class="small" data-putvote="${o.id}">Put to vote</button>` : ''}</li>`).join('') || '<li class="muted">Seats move motions with [[MOTION: …]].</li>'}</ul>`;
  if (sideTab === 'votes') {
    pane.innerHTML = `<ul class="items">${M.votes.slice().reverse().map((v) => {
      if (v.status === 'open' && v.roll) return openVoteHtml(v);
      const state = v.status === 'open' ? 'Counting…' : v.status === 'cancelled' ? 'Cancelled' : esc(v.options.map((o, i) => `${o}: ${v.result?.scores?.[i] ?? 0}`).join(' · ')) + (v.carried ? ` · carried: ${esc(v.winner)}` : ' · no decision') + (v.absent?.length ? `<br>Absent: ${esc(v.absent.map(nameOf).join(', '))}` : '');
      const since = (v.covers || []).filter((c) => { const a = M.assets.find((x) => x.id === c.assetId); return a && (a.retired || (a.versions?.length || 1) > c.version); });
      const covers = v.covers?.length ? `<br><span title="${esc(v.covers.map((c) => `${c.title}: version ${c.version}`).join('\n'))}">Taken on ${v.covers.length} deliver${v.covers.length === 1 ? 'y' : 'ies'}${since.length ? `. <b class="needwarn">Out of date: ${esc(since.map((c) => c.title).join(', '))} changed since</b>` : ', none changed since'}</span>` : '';
      return `<li><span class="grow"><b>${esc(v.question)}</b>${v.round > 1 ? ` <span class="pill">ballot ${v.round}</span>` : ''}<small>${state}${covers}</small></span>${(v.status === 'closed' && !v.carried) || v.status === 'cancelled' ? `<button class="small" data-reballot="${v.id}">Ballot again</button>` : ''}</li>`;
    }).join('') || '<li class="muted">Use 🗳 Vote to open a ballot.</li>'}</ul>`;
  }
  if (sideTab === 'assets') {
    const folder = M.workspace ? `<p class="small-print" style="margin-top:0"><span class="muted">Project folder</span><br><code class="path">${esc(M.workspace)}</code></p>` : '';
    const buttons = `<div class="row" style="justify-content:flex-start">${M.workspace && !STATE.remote ? '<button class="small" data-openws="1" style="flex:none">Open folder</button>' : ''}${STATE.remote ? '' : '<button class="small" id="addMat" style="flex:none">Share files from this PC…</button>'}</div>`;
    const exports = M.assets.length ? `<div class="row" style="justify-content:flex-start;margin-top:8px"><button class="small" data-export="1" style="flex:none" title="Write the minutes, decisions, actions, pickup notes and every delivery to this meeting's folder, now">Export files</button><a class="btnlink" href="/api/meetings/${M.id}/bundle.zip" download><button class="small" type="button">Download .zip</button></a></div>` : '';
    const assetRow = (a) => {
      const n = a.versions?.length || 1, d = a.versions?.at(-1)?.diff, p = a.pending;
      if (a.retired) return `<li class="aside"><span class="grow">${esc(a.title)}<small>${esc(nameOf(a.from))} · retired ${ago(a.retired)}. Its text is in assets/_superseded.</small></span><span class="stack"><button class="small" data-readasset="${a.id}">Read</button><button class="small" data-assetop="restore:${a.id}">Bring back</button></span></li>`;
      const many = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
      const diff = d?.changes ? `<br>${many(d.changes, 'change')} from version ${n - 1}${d.unlisted ? `, <b class="needwarn">${d.unlisted} not listed by the seat</b>` : ', all listed by the seat'} · <a href="#" data-goto="" data-changes="${a.id}:${n}">See changes</a>` : '';
      const signs = (M.signs || []).filter((s) => s.assetId === a.id).map((s) => `<br><span class="${s.version < n ? 'needwarn' : ''}">✍ ${esc(nameOf(s.seatId))}: ${esc(s.verdict)}, version ${s.version}${s.version < n ? ' (out of date)' : ''}</span>`).join('');
      const wait = p ? `<div class="waiting"><b class="needwarn">A new version from ${esc(nameOf(p.from))} is waiting for you.</b> It has ${many(p.diff?.unlisted || 0, 'change')} the seat did not list. Version ${n} stays current until you decide.<div class="row" style="justify-content:flex-start;margin-top:4px"><button class="small primary" data-changes="${a.id}:0">See changes</button><button class="small" data-assetop="accept:${a.id}">Accept</button><button class="small" data-assetop="reject:${a.id}">Turn down</button></div></div>` : '';
      return `<li><span class="grow"><a href="#" data-goto="${a.msgId}" title="Go to the message that delivered this">${esc(a.title)}</a>${n > 1 ? ` <span class="pill">version ${n}</span>` : ''}<small>${esc(nameOf(a.from))}${a.loggedBy ? `, logged by ${esc(nameOf(a.loggedBy))}` : ''} · ${a.words || 0} words${fileNote(a)}${diff}${signs}</small>${wait}</span>${a.msgId ? `<span class="stack"><button class="small" data-readasset="${a.id}">Read</button><button class="small quiet" data-assetop="retire:${a.id}" title="Take it out of use. Its text is kept with the older versions, and you can bring it back.">Retire</button></span>` : ''}</li>`;
    };
    pane.innerHTML = `${folder}${buttons}<ul class="items">${[...M.assets.filter((a) => !a.retired), ...M.assets.filter((a) => a.retired)].map(assetRow).join('') || '<li class="muted">Work you assign, and anything a seat logs with [[ASSET: title]], is listed here and saved as a file.</li>'}</ul>${exports}
      ${M.docs?.length ? `<h3>Materials</h3><ul class="items">${M.docs.map((d) => `<li><span class="grow">${d.kind === 'link' ? '🔗' : '📄'} ${esc(d.name)}${d.kind === 'link' && /^https?:/i.test(d.url) ? `<small><a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${esc(d.url)}</a></small>` : d.chars ? `<small>${d.chars.toLocaleString()} characters</small>` : ''}</span></li>`).join('')}</ul>` : ''}`;
  }
}

function renderStatus() {
  const total = M.agenda.length, done = M.agenda.filter((a) => a.done).length;
  const progress = M.progress ?? (total ? Math.round((done / total) * 100) : null);
  const phase = M.agenda.find((a) => !a.done)?.text;
  const bits = [];
  if (M.saveError) bits.push(`<span class="err-text">⚠ ${esc(M.saveError)}</span>`);
  const on = M.itemNow;
  if (phase) bits.push(`Now: <b>${esc(phase)}</b> <span>(${done}/${total})</span>${on?.msgs ? ` <span class="${on.msgs >= on.limit ? 'needwarn' : ''}" title="Seat messages on this agenda item. Past ${on.limit}, the facilitator is asked to wrap it up; past ${on.limit * 2}, the room pauses for you.">· ${on.msgs} msg${on.msgs === 1 ? '' : 's'}</span>` : ''}`);
  if (progress !== null) bits.push(`<span class="bar"><i style="width:${progress}%"></i></span> ${progress}%`);
  if (M.deadline) bits.push(`⏱ <b data-deadline="${M.deadline}">${M.deadline > Date.now() ? fmtLeft(M.deadline - Date.now()) + ' left' : 'time is up'}</b>`);
  if (M.statusLine) bits.push(`“${esc(M.statusLine)}”`);
  if (M.workspace) bits.push(`📁 ${STATE.remote ? `<span title="${esc(M.workspace)}">${esc(M.workspace.split(/[\\/]/).pop())}</span>` : `<a href="#" data-openws="1" title="${esc(M.workspace)}">${esc(M.workspace.split(/[\\/]/).pop())}</a>`}${M.workCopy ? ` <span title="${esc(`Seats work in a copy on this PC. ${M.workCopy.why || ''}`)}">(copy on this PC)</span>` : ''}${M.checkpoints ? ` · ${M.checkpoints} checkpoints` : ''}`);
  if (M.lastDecision?.carried) bits.push('✔ ' + esc(M.lastDecision.text.slice(-90)));
  const asks = (M.asks || []).filter((a) => a.open).length;
  if (asks) bits.push(`<span class="needwarn">✋ ${asks} waiting on you</span>`);
  // apps that are not connected, and seats that cannot answer: what you need to fix to use them
  const down = STATE.providers.filter((p) => p.id !== 'demo' && !provOk(p.id));
  if (down.length) bits.push(`<button class="appwarn" data-recheck="1" title="${esc(down.map((p) => `${p.app}: ${STATE.health?.[p.id]?.error || p.install || 'not found'}`).join('\n'))}\n\nClick to check again.">⚠ Not connected: ${down.map((p) => esc(p.name)).join(', ')}</button>`);
  const out = M.seats.filter((s) => !s.removed && (s.benched || s.status === 'error'));
  if (out.length) bits.push(`<span class="err-text" title="${esc(out.map((s) => `${s.name}: ${s.benched?.reason || s.lastError || 'error'}`).join('\n'))}">⚠ Not answering: ${out.map((s) => esc(s.name)).join(', ')}</span>`);
  const fi = M.facilIssue;
  if (fi) bits.push(fi.suggestId
    ? `<button class="appwarn" data-makefacil="${fi.suggestId}" title="${esc(fi.name)} is the facilitator but is ${esc(fi.why)}, so nobody is working the lists, the flipchart or the files.">⚠ Facilitator ${esc(fi.name)}: ${esc(fi.why)} · Make ${esc(fi.suggestName)} facilitator</button>`
    : `<span class="err-text" title="Use Role… on another seat to make it facilitator, or switch ${esc(fi.name)} to a connected app.">⚠ Facilitator ${esc(fi.name)}: ${esc(fi.why)}</span>`);
  const html = bits.join('<span>·</span>');
  if (html === sigs.status) return;
  sigs.status = html;
  const el = $('#statusbar');
  el.innerHTML = html;
  el.classList.toggle('hidden', !bits.length);
}

const nearText = (u) => `It has answered ${u.calls} calls in the last five hours, and it stopped after ${u.stop.calls} on ${new Date(u.stop.at).toLocaleDateString()}. Give it the most important work first, or move seats to another app. This is an estimate from Conclave Studio's own calls.`;

/** Above the composer: what the room is waiting on you for, in plain words, and what to do about it. */
function renderNeeds() {
  const asks = (M.asks || []).filter((a) => a.open);
  const paused = !running() && M.paused && M.paused.reason !== 'ask' && M.status === 'open' ? M.paused : null;
  const vote = M.votes.find((v) => v.status === 'open' && v.roll);
  const outs = M.status === 'open' ? M.appsOut || [] : [];
  const held = M.assets.filter((a) => a.pending && !a.retired), move = M.status === 'open' ? M.moveAsk : null;
  const near = M.status === 'open' ? (M.appUse || []).filter((u) => u.near && !outs.some((o) => o.provider === u.provider)) : [];
  const sig = JSON.stringify([held.map((a) => [a.id, a.pending.msgId]), move?.ts, near.map((u) => [u.provider, u.calls]), asks.map((a) => [a.id, a.also]), paused?.ts, running(), vote?.id, vote?.roll, outs]);
  if (sig === sigs.needs) return;
  sigs.needs = sig;
  const el = $('#needs');
  const rows = asks.map((a) => `<div class="need"><span class="grow"><b class="why">Needs your decision</b><b>${esc([a.from, ...(a.also || [])].map(nameOf).join(', '))}</b> ${a.also?.length ? 'ask' : 'asks'}: ${esc(a.text)}</span><button class="small primary" data-answer="${a.id}" title="Reply to ${esc(nameOf(a.from))} in the message box">Answer</button><button class="small" data-askdone="${a.id}" title="Close this without answering">Not now</button></div>`);
  if (move) rows.push(`<div class="need"><span class="grow"><b class="why">Move the agenda on?</b>${esc(move.text)}</span><button class="small primary" data-moveon="1">Move on</button><button class="small" data-movestay="1">Stay on this item</button></div>`);
  for (const a of held) rows.push(`<div class="need"><span class="grow"><b class="why">A new version is waiting</b>${esc(nameOf(a.pending.from))} changed ${a.pending.diff?.unlisted || 0} thing${a.pending.diff?.unlisted === 1 ? '' : 's'} in “${esc(a.title)}” without listing ${a.pending.diff?.unlisted === 1 ? 'it' : 'them'}. Version ${a.versions.length} is still current.</span><button class="small primary" data-changes="${a.id}:0">See changes</button><button class="small" data-assetop="accept:${a.id}">Accept</button><button class="small" data-assetop="reject:${a.id}">Turn down</button></div>`);
  for (const u of near) rows.push(`<div class="need"><span class="grow"><b class="why">${esc(u.app)} may be close to its limit</b>${esc(nearText(u))}</span><select data-moveto="${u.provider}" aria-label="App to move the ${esc(u.app)} seats to">${appOptions(STATE.providers.find((p) => p.id !== u.provider && p.id !== 'demo' && provOk(p.id) && !outs.some((x) => x.provider === p.id))?.id || 'demo', provShort)}</select><button class="small" data-moveseats="${u.provider}">Move ${u.seats === 1 ? 'the seat' : `${u.seats} seats`}</button></div>`);
  if (vote) {
    const p = voteProgress(vote);
    const who = p.left.slice(0, 3).map((r) => `${esc(nameOf(r.seatId))}${r.state === 'asking' ? ' (voting now)' : r.state === 'busy' ? ' (busy)' : ''}`).join(', ');
    rows.push(`<div class="need"><span class="grow"><b class="why">Vote in progress</b>${p.cast} of ${p.roll.length} ballots in${p.eta ? `, ${p.eta}` : ''}.${who ? ` Still to come: ${who}${p.left.length > 3 ? ` and ${p.left.length - 3} more` : ''}.` : ''}</span><button class="small" data-showtab="votes">See ballots</button><button class="small" data-voteclose="${vote.id}" title="Count the ballots that are in. Everyone else is recorded as absent.">Close vote now</button></div>`);
  }
  for (const o of outs) rows.push(`<div class="need"><span class="grow"><b class="why">${esc(o.app)} ${o.reason === 'credits' ? 'is out of credits' : 'has hit a usage limit'}</b>${o.seats.length === 1 ? `${esc(o.seats[0])} is` : `All ${o.seats.length} of its seats are`} affected: ${esc(o.seats.slice(0, 6).join(', '))}${o.seats.length > 6 ? ' and others' : ''}. ${o.reason === 'credits' ? 'Add credits' : 'Wait for the limit to reset'}, or move ${o.seats.length === 1 ? 'it' : 'them'} to another app.</span><select data-moveto="${o.provider}" aria-label="App to move the ${esc(o.app)} seats to">${appOptions(STATE.providers.find((p) => p.id !== o.provider && p.id !== 'demo' && provOk(p.id) && !outs.some((x) => x.provider === p.id))?.id || 'demo', provShort)}</select><button class="small primary" data-moveseats="${o.provider}" title="Each seat keeps its name, role and lists, and gets a handoff note from the meeting record">Move ${o.seats.length === 1 ? 'the seat' : `${o.seats.length} seats`}</button></div>`);
  if (paused?.reason === 'drift') rows.push(`<div class="need"><span class="grow"><b class="why">Time to move on?</b>${esc(paused.text)}</span><button class="small primary" data-nextitem="1" title="Close this agenda item and start the next">Move on</button><button class="small" data-stayitem="1" title="Stay on this item and keep going">Stay on it</button></div>`);
  else if (paused?.reason === 'finished') rows.push(`<div class="need"><span class="grow"><b class="why">Agenda done</b>${esc(paused.text)}</span><button class="small primary" data-adjourn="1" title="End the meeting: each seat writes a pickup note and the minutes are saved">Adjourn</button><button class="small" data-keepgoing="1" title="Run more rounds without a new message">Keep going</button></div>`);
  else if (paused) rows.push(`<div class="need"><span class="grow"><b class="why">The room is waiting for you</b>${esc(paused.text)}</span><button class="small primary" data-keepgoing="1" title="Run more rounds without a new message">Keep going</button></div>`);
  el.innerHTML = rows.join('');
  el.classList.toggle('hidden', !rows.length);
}

function renderRoom() {
  if (!M) return;
  renderTop(); renderStatus(); renderSeats(); renderFeed(); renderSide(); renderNeeds();
}

function tickTimers() {
  for (const el of $$('[data-since]')) el.textContent = fmtElapsed(Math.max(0, Math.round((Date.now() - Number(el.dataset.since)) / 1000)));
  for (const el of $$('[data-deadline]')) { const left = Number(el.dataset.deadline) - Date.now(); el.textContent = left > 0 ? `${fmtLeft(left)} left` : 'time is up'; }
}
setInterval(tickTimers, 1000);

function send() {
  const input = $('#input');
  const text = input.value.trim();
  if (!text || !M) return;
  input.value = '';
  local.del(`conclave.compose.${M.id}`);
  autosize(input);
  const feed = $('#feed');
  feed.scrollTop = feed.scrollHeight; // your own message: follow the conversation
  post(`meetings/${M.id}/say`, { text }).catch((e) => { toast(e.message, true); input.value = text; autosize(input); });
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

async function openAssign(seat, again = null) {
  const dlg = $('#assignDlg');
  const f = dlg.querySelector('form');
  f.reset();
  if (again) f.work.value = again.text;
  const live = M.assets.filter((a) => !a.retired);
  f.kind.innerHTML = `<option value="piece">A piece of work, saved as a file</option><option value="chat">An answer in the chat, no file</option>${live.length ? `<optgroup label="An edit: change only what I ask">${live.map((a) => `<option value="${a.id}">Edit ${esc(a.title)}</option>`).join('')}</optgroup>` : ''}`;
  f.kind.value = again?.chat ? 'chat' : live.some((a) => a.id === again?.edit) ? again.edit : 'piece';
  f.quiet.checked = !!again?.quiet;
  if (again?.minutes) f.minutes.value = again.minutes;
  const hint = () => {
    const k = f.kind.value, a = live.find((x) => x.id === k);
    const named = k === 'piece' && live.find((x) => x.title.length > 3 && f.work.value.toLowerCase().includes(x.title.toLowerCase()));
    $('#assignKindHint').textContent = k === 'chat' ? 'The reply stays in the chat. Nothing is saved as a delivery.'
      : a ? `The seat is told to change only what you ask and to list every line it touched. If it changes something it did not list, version ${a.versions?.length || 1} stays current until you decide.`
        : named ? `This names “${named.title}”. To have only part of it changed, choose it above under “An edit”.` : 'The same title as a saved delivery makes a new version of it.';
    $('#assignBuildRow').classList.toggle('hidden', !can || seat.build || k === 'chat');
  };
  f.kind.onchange = f.work.oninput = hint;
  const use = (M.appUse || []).find((u) => u.provider === seat.provider);
  $('#assignLimit').classList.toggle('hidden', !seat.outOf && !use?.near);
  $('#assignLimit').textContent = seat.outOf ? `${provName(seat.provider)} ${seat.outOf === 'credits' ? 'is out of credits' : 'has hit its usage limit'}, so this will probably fail. Switch the seat to another app first.` : use?.near ? `${use.app} may be close to its limit. ${nearText(use)}` : '';
  $('#assignTitle').textContent = `Assign work to ${seat.name}`;
  const can = M.workspace && provBuilds(seat.provider);
  $('#assignHint').textContent = `${seat.build && can ? `${seat.name} can build: the work is done as files in the project folder, then reported here.` : `${seat.name} delivers the work in full in the room.`}${seat.status === 'thinking' ? ' It is busy, so it starts when its current turn ends.' : ''}`;
  hint();
  if (await sheet(dlg) !== 'ok') return;
  const work = f.work.value.trim(), kind = f.kind.value;
  if (work && again) await api(`meetings/${M.id}`, { method: 'PATCH', body: { dropTask: again.id } });
  if (work) await post(`meetings/${M.id}/floor`, { seatId: seat.id, extra: work, minutes: Number(f.minutes.value) || 10, build: !!can && !seat.build && kind !== 'chat' && f.build.checked, chat: kind === 'chat', edit: ['piece', 'chat'].includes(kind) ? null : kind, quiet: f.quiet.checked });
}

/** Role…: a new role or stance, the facilitator's chair, or a swap with another seat. No rebriefing needed. */
async function openRole(seat) {
  const dlg = $('#roleDlg');
  const f = dlg.querySelector('form');
  f.reset();
  $('#roleTitle').textContent = `${seat.name}'s part in the room`;
  f.role.value = seat.role || '';
  f.stance.value = seat.stance || '';
  f.facilitator.checked = !!seat.facilitator;
  const others = M.seats.filter((s) => !s.removed && s.id !== seat.id);
  f.swapWith.innerHTML = `<option value="">Nobody: just make the changes above</option>${others.map((s) => `<option value="${s.id}">${esc(s.name)} (${esc(s.role)}${s.facilitator ? ', facilitator' : ''})</option>`).join('')}`;
  $('#roleRoles').innerHTML = [...new Set([...(getStyle(M.styleId).roles || []), 'Facilitator', "Devil's advocate", 'Critic', 'Supporter', 'Note-taker'])].map((r) => `<option value="${esc(r)}">`).join('');
  $('#roleRestore').classList.toggle('hidden', !seat.usualRole);
  $('#roleRestore').textContent = seat.usualRole ? `Back to ${seat.usualRole}` : '';
  const v = await sheet(dlg);
  if (v === 'restore') return post(`meetings/${M.id}/role`, { seatId: seat.id, restore: true });
  if (v !== 'ok') return;
  if (f.swapWith.value) return post(`meetings/${M.id}/role`, { seatId: seat.id, swapWith: f.swapWith.value });
  await post(`meetings/${M.id}/role`, { seatId: seat.id, role: f.role.value, stance: f.stance.value, facilitator: f.facilitator.checked });
}

async function openAddSeat() {
  const dlg = $('#seatDlg');
  const f = dlg.querySelector('form');
  f.reset();
  f.provider.innerHTML = appOptions(STATE.providers.find((p) => provOk(p.id) && p.id !== 'demo')?.id || 'demo', provShort);
  f.personaId.innerHTML = personaOptions();
  $('#seatRoles').innerHTML = (getStyle(M.styleId).roles || []).map((r) => `<option value="${esc(r)}">`).join('');
  $('#seatBuildRow').classList.toggle('hidden', !M.workspace);
  f.build.checked = !!getStyle(M.styleId).build;
  if (await sheet(dlg) !== 'ok') return;
  await post(`meetings/${M.id}/add-seat`, { provider: f.provider.value, name: f.name.value.trim(), role: f.role.value.trim(), personaId: f.personaId.value || null, specialization: f.specialization.value.trim(), instructions: f.instructions.value.trim(), build: !!M.workspace && f.build.checked && provBuilds(f.provider.value) });
}

async function openSettings() {
  const dlg = $('#settingsDlg');
  const f = dlg.querySelector('form');
  f.title.value = M.title; f.objective.value = M.objective || '';
  f.maxWords.value = M.settings.maxWords; f.crossCap.value = M.settings.crossCap;
  f.timeBox.value = M.settings.timeBoxMin ? +(M.settings.timeBoxMin / 60).toFixed(2) : 0;
  f.voteThreshold.value = String(M.settings.voteThreshold > 0.6 ? 0.667 : M.settings.voteThreshold || 0);
  f.extraRules.value = M.settings.extraRules || '';
  f.autoRounds.value = M.settings.autoRounds || 1;
  f.listCap.value = M.settings.listCap || 0;
  $('#setTrustRow').classList.toggle('hidden', !(M.workspace && M.seats.some((s) => s.provider === 'gemini')));
  f.testRun.checked = !!M.settings.testRun;
  f.geminiTrust.checked = M.settings.geminiTrust !== false;
  if (await sheet(dlg) !== 'ok') return;
  try {
    await api(`meetings/${M.id}`, { method: 'PATCH', body: { title: f.title.value, objective: f.objective.value, settings: { maxWords: Number(f.maxWords.value) || 80, crossCap: Number(f.crossCap.value) || 0, timeBoxMin: Math.round((Number(f.timeBox.value) || 0) * 60), voteThreshold: Number(f.voteThreshold.value) || 0, extraRules: f.extraRules.value, autoRounds: Number(f.autoRounds.value) || 1, listCap: Number(f.listCap.value) || 0, geminiTrust: f.geminiTrust.checked, testRun: f.testRun.checked } } });
    toast('Settings saved');
  } catch (e) { toast(e.message, true); }
}

/** Minutes in the app (a new tab would lose the pairing on an iPhone or iPad home-screen app). */
async function openMinutes() {
  const dlg = $('#minDlg');
  let md = '';
  try { md = await api(`meetings/${M.id}/minutes`); } catch (e) { return toast(e.message, true); }
  $('#minTitle').textContent = 'Minutes';
  $('#minVersion').classList.add('hidden');
  for (const b of ['#minSave', '#minExport', '#minZip']) $(b).classList.remove('hidden');
  $('#minExport').onclick = exportFiles;
  $('#minZip').href = `/api/meetings/${M.id}/bundle.zip`;
  $('#minBody').innerHTML = renderMarkdown(md.replace(/^- \[ \] /gm, '- ☐ ').replace(/^- \[x\] /gm, '- ☑ '));
  $('#minCopy').onclick = () => { copyText(md); toast('Minutes copied'); };
  $('#minSave').onclick = async () => { try { const r = await post(`meetings/${M.id}/minutes`); toast(`Saved ${r.file}`); } catch (e) { toast(e.message, true); } };
  $('#minClose').onclick = () => dlg.close();
  dlg.showModal();
  $('#minBody').scrollTop = 0;
}

/** Read one delivery in full, with its earlier versions. */
async function openAsset(id) {
  const a = M.assets.find((x) => x.id === id);
  if (!a) return;
  const dlg = $('#minDlg'), pick = $('#minVersion'), n = a.versions?.length || 1, mid = M.id;
  let text = '';
  const load = async (v) => {
    text = await api(`meetings/${mid}/assets/${id}?version=${v}`);
    $('#minBody').innerHTML = renderMarkdown(text);
    $('#minBody').scrollTop = 0;
  };
  await load(n);
  $('#minTitle').textContent = a.title;
  pick.classList.toggle('hidden', n < 2);
  pick.innerHTML = Array.from({ length: n }, (_, i) => n - i).map((v) => `<option value="${v}">Version ${v}${v === n ? ' (latest)' : ''}</option>`).join('');
  pick.onchange = () => load(Number(pick.value)).catch((e) => toast(e.message, true));
  for (const b of ['#minSave', '#minExport', '#minZip']) $(b).classList.add('hidden');
  $('#minCopy').onclick = () => { copyText(text); toast('Copied'); };
  $('#minClose').onclick = () => dlg.close();
  dlg.showModal();
}

/** What changed between two versions of a delivery, with what the seat did not list first. */
async function openChanges(id, version) {
  const c = await api(`meetings/${M.id}/asset-changes/${id}?version=${version}`);
  const dlg = $('#minDlg');
  $('#minTitle').textContent = `${c.title}: version ${c.from} to ${c.to}${c.pending ? ' (waiting for you)' : ''}`;
  for (const b of ['#minSave', '#minExport', '#minZip', '#minVersion']) $(b).classList.add('hidden');
  const marked = (other, text) => (other ? markChanges(other, text).map((p) => (p.changed ? `<mark>${esc(p.text)}</mark>` : esc(p.text))).join(' ') : esc(text));
  const row = (x) => `<div class="chg">${x.before ? `<del><span class="sr-only">Before: </span>${marked(x.after, x.before)}</del>` : ''}${x.after ? `<ins><span class="sr-only">After: </span>${marked(x.before, x.after)}</ins>` : ''}</div>`;
  const un = c.changes.filter((x) => !x.listed), ok = c.changes.filter((x) => x.listed);
  $('#minBody').innerHTML = `${un.length ? `<h3>${c.hasList ? `Not in ${esc(c.by)}'s list of changes` : `${esc(c.by)} gave no list of changes`} (${un.length})</h3>${un.map(row).join('')}` : ''}${ok.length ? `<h3>Listed by ${esc(c.by)} (${ok.length})</h3>${ok.map(row).join('')}` : ''}${c.changes.length ? '<p class="muted small-print">Listed or not is judged from the words the seat used, so check the text itself when it matters.</p>' : '<p>Nothing changed except spacing or punctuation.</p>'}`;
  $('#minCopy').onclick = () => { copyText(c.changes.map((x) => `${x.listed ? 'Listed' : 'NOT LISTED'}\n- ${x.before || '(nothing)'}\n+ ${x.after || '(removed)'}`).join('\n\n')); toast('Copied'); };
  $('#minClose').onclick = () => dlg.close();
  dlg.showModal();
  $('#minBody').scrollTop = 0;
}

async function exportFiles() {
  try { const r = await post(`meetings/${M.id}/export-files`); toast(`${r.files} files are in ${r.dir}`); } catch (e) { toast(e.message, true); }
}

/** Show a side tab, wherever the side panel is on this screen. */
function showTab(tab) {
  sideTab = tab; sigs.side = null;
  if (getComputedStyle($('#tabbar')).display !== 'none') $('#tabbar [data-pane="board"]').click(); else $('.room')?.classList.add('side-open');
  renderSide();
}

/** Bring a message into view, opened in full, wherever the chair is looking from. */
function gotoMessage(id) {
  const x = M.transcript.find((t) => t.id === id);
  if (!x) return toast('The message that delivered this is no longer in the meeting', true);
  expanded.add(id);
  $('.room')?.classList.remove('side-open');
  if ($('.room').dataset.pane !== 'chat') $('#tabbar [data-pane="chat"]')?.click();
  renderFeed();
  const el = $(`#feed [data-id="${id}"]`), feed = $('#feed');
  // only the chat moves: scrollIntoView would also drag the page itself up on a long message
  if (el) feed.scrollTo({ top: feed.scrollTop + el.getBoundingClientRect().top - feed.getBoundingClientRect().top - 12, behavior: 'smooth' });
  el?.classList.add('reading');
  setTimeout(() => el?.classList.remove('reading'), 1500);
}

/** Start a new meeting with this one's format, seats and settings. */
function reuseSetup() {
  Object.assign(draft, emptyDraft(), {
    rulesFrom: M.title, styleId: M.styleId, title: M.title, objective: M.objective || '', agenda: M.agenda.map((a) => a.text).join('\n'), workspace: M.workspace || '',
    chair: { name: M.chair.name, title: M.chair.title === getStyle(M.styleId).chairTitle ? '' : M.chair.title },
    seats: M.seats.filter((s) => !s.removed).map((s) => ({ provider: s.provider, name: s.name, role: s.role, specialization: s.specialization, persona: s.persona, personaId: s.personaId || '', instructions: s.instructions, model: s.model, facilitator: !!s.facilitator, build: !!s.build })),
    settings: { floor: M.settings.floor, maxWords: M.settings.maxWords, crossCap: M.settings.crossCap, extraRules: M.settings.extraRules || '', timeBoxMin: M.settings.timeBoxMin || 0, voteThreshold: M.settings.voteThreshold || 0, autoRounds: M.settings.autoRounds || 1, listCap: M.settings.listCap || 0, geminiTrust: M.settings.geminiTrust !== false },
  });
  local.set(DRAFT_KEY, draft);
  location.hash = '#/';
  toast('Setup copied. Adjust it and convene. (Add any materials again.)');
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
  let composeTimer = null;
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  input.addEventListener('input', () => {
    autosize(input);
    clearTimeout(composeTimer);
    const id = M?.id;
    composeTimer = setTimeout(() => { if (id) (input.value ? local.set(`conclave.compose.${id}`, input.value) : local.del(`conclave.compose.${id}`)); }, 300);
  });
  $('#send').onclick = send;
  const feed = $('#feed');
  feed.addEventListener('scroll', () => {
    if (newBelow && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120) { newBelow = 0; $('#newPill').classList.add('hidden'); }
  }, { passive: true });
  $('#newPill').onclick = () => { feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' }); newBelow = 0; $('#newPill').classList.add('hidden'); };
  app.onclick = async (e) => {
    const t = e.target;
    const b = t.closest('button, a[data-goto], a[data-openws], [data-closeside]');
    // touch screens: tap a message to show its tools (read aloud, copy); tap again to hide
    if (!b && matchMedia('(hover: none)').matches && !t.closest('a, textarea, input, select, details')) {
      const msg = t.closest('#feed .msg[data-id]');
      $$('#feed .msg.sel').forEach((x) => { if (x !== msg) x.classList.remove('sel'); });
      if (msg && msg.querySelector('.mtools')) { msg.classList.toggle('sel'); selId = msg.classList.contains('sel') ? msg.dataset.id : null; } else selId = null;
    }
    if (!b || !M) return;
    const d = b.dataset;
    try {
      if (d.mention) { input.value = `${input.value.replace(/\s*$/, '')}${input.value.trim() ? ' ' : ''}@${d.mention} `.trimStart(); input.focus(); autosize(input); }
      else if (d.floor) await post(`meetings/${M.id}/floor`, { seatId: d.floor });
      else if (d.assign) await openAssign(seatOf(d.assign));
      else if (d.reassign) { const t = M.tasks.find((x) => x.id === d.reassign); if (t) await openAssign(seatOf(t.seatId), t); }
      else if (d.droptask) await api(`meetings/${M.id}`, { method: 'PATCH', body: { dropTask: d.droptask } });
      else if (d.moveseats) { const to = $(`[data-moveto="${d.moveseats}"]`).value; if (to === d.moveseats) return toast('Choose another app first', true); b.disabled = true; await post(`meetings/${M.id}/move-seats`, { from: d.moveseats, to }); }
      else if (d.rulingedit) { const r = M.rulings.find((x) => x.id === d.rulingedit); const t = prompt(`The new ruling, in place of ruling ${r.n}:`, r.text); if (t?.trim() && t.trim() !== r.text) await api(`meetings/${M.id}`, { method: 'PATCH', body: { ruling: { id: r.id, text: t } } }); }
      else if (d.rulingdel) { if (confirm('Remove this ruling? Seats will no longer be told about it. What you said stays in the transcript.')) await api(`meetings/${M.id}`, { method: 'PATCH', body: { ruling: { id: d.rulingdel, remove: true } } }); }
      else if (b.id === 'addRuling') { const v = $('#newRuling').value.trim(); if (v) { await api(`meetings/${M.id}`, { method: 'PATCH', body: { ruling: { text: v } } }); $('#newRuling').value = ''; $('#newRuling').blur(); sigs.side = null; renderSide(); } }
      else if (d.cancel) await post(`meetings/${M.id}/cancel`, { seatId: d.cancel });
      else if (d.mute) await post(`meetings/${M.id}/seat`, { seatId: d.mute, muted: !seatOf(d.mute).muted });
      else if (d.unbench) await post(`meetings/${M.id}/seat`, { seatId: d.unbench, benched: false });
      else if (d.retry) await post(`meetings/${M.id}/retry`, { msgId: d.retry });
      else if (d.revert) { if (confirm('Undo this turn\'s file changes? Conclave Studio makes a new checkpoint that reverses them; nothing is lost from the history.')) { b.disabled = true; await post(`meetings/${M.id}/revert`, { msgId: d.revert }); toast('Changes undone'); } }
      else if (d.addseat) await openAddSeat();
      else if (d.more) { expanded.has(d.more) ? expanded.delete(d.more) : expanded.add(d.more); renderFeed(); }
      else if (d.read) { stopReading(); enqueueRead(d.read); }
      else if (d.copy) { copyText(M.transcript.find((x) => x.id === d.copy)?.text || ''); toast('Copied'); }
      else if (d.pane) { $('.room').dataset.pane = d.pane; $$('#tabbar button').forEach((x) => x.classList.toggle('on', x.dataset.pane === d.pane)); if (d.pane === 'chat') { feed.scrollTop = feed.scrollHeight; newBelow = 0; $('#newPill').classList.add('hidden'); } }
      else if (d.closeside) $('.room')?.classList.remove('side-open');
      else if (d.tab) { sideTab = d.tab; sigs.side = null; renderSide(); }
      else if (d.putvote) openVote(M.motions.find((o) => o.id === d.putvote));
      else if (d.reballot) openVote(null, M.votes.find((v) => v.id === d.reballot));
      else if (d.build) await post(`meetings/${M.id}/seat`, { seatId: d.build, build: !seatOf(d.build).build });
      else if (d.openws) { e.preventDefault(); await post('open-folder', { meeting: M.id, which: d.openws === 'copy' ? 'copy' : undefined }); }
      else if (d.archive) { const [key, which] = d.archive.split(':'); if (which === 'open' && !confirm(`Archive every open ${key === 'list' ? 'item on the working list' : 'action'}? They stay in the record as set aside, and you can bring them back.`)) return; await api(`meetings/${M.id}`, { method: 'PATCH', body: { archive: { key, which } } }); }
      else if (d.setaside) { const [key, id] = d.setaside.split(':'); await api(`meetings/${M.id}`, { method: 'PATCH', body: { archive: { key, ids: [id] } } }); }
      else if (d.restore) { const [key, id] = d.restore.split(':'); await api(`meetings/${M.id}`, { method: 'PATCH', body: { archive: { key, ids: [id], restore: true } } }); }
      else if (d.aside) { showAside = !showAside; renderSide(); }
      else if (d.voteclose) { if (confirm('Close this vote now? The ballots that are in are counted, and everyone else is recorded as absent.')) await post(`meetings/${M.id}/vote-control`, { voteId: d.voteclose, op: 'close' }); }
      else if (d.voteskip || d.votenow) { const [voteId, seatId] = (d.voteskip || d.votenow).split(':'); await post(`meetings/${M.id}/vote-control`, { voteId, seatId, op: d.votenow ? 'now' : 'skip' }); }
      else if (d.showtab) showTab(d.showtab);
      else if (d.readasset) await openAsset(d.readasset);
      else if (d.changes) { e.preventDefault(); const [id, v] = d.changes.split(':'); await openChanges(id, v); }
      else if (d.assetop) {
        const [op, assetId] = d.assetop.split(':'), a = M.assets.find((x) => x.id === assetId);
        if (op === 'retire' && !confirm(`Retire “${a.title}”?\n\nSeats are told not to use it, and its file moves to assets/_superseded. You can bring it back.`)) return;
        await post(`meetings/${M.id}/asset`, { assetId, op });
        toast({ accept: 'The new version is current', reject: 'The new version was turned down', retire: 'Retired', restore: 'Brought back' }[op]);
      }
      else if (d.moveon) { b.disabled = true; await api(`meetings/${M.id}`, { method: 'PATCH', body: { nextItem: true } }); }
      else if (d.movestay) { b.disabled = true; await api(`meetings/${M.id}`, { method: 'PATCH', body: { stayItem: true } }); }
      else if (d.export) await exportFiles();
      else if (b.id === 'useCopy') { if (confirm('Work in a copy on this PC?\n\nSeats read and change a copy of the project folder on this PC\'s own disk. Conclave Studio copies files both ways around every turn, so their work still lands in the project folder. Use this when seats cannot open or save files in a cloud drive.')) { b.disabled = true; await post(`meetings/${M.id}/work-copy`); } }
      else if (b.id === 'addMat') { const files = await pickPath({ mode: 'files', title: 'Share files with the room', start: M.workspace || '' }); for (const p of files || []) await api(`meetings/${M.id}`, { method: 'PATCH', body: { addDoc: { path: p } } }); }
      else if (d.goto) { e.preventDefault(); gotoMessage(d.goto); }
      else if (d.role) await openRole(seatOf(d.role));
      else if (d.dismiss) { const s = seatOf(d.dismiss); if (confirm(`Dismiss ${s.name} from the meeting?\n\nThe room gets a notice, and ${s.name} takes no further part: no turns, no votes. (To keep ${s.name} in the room but silent, use Mute instead.) You can readmit them later.`)) { await post(`meetings/${M.id}/dismiss`, { seatId: s.id }); toast(`${s.name} was dismissed`); } }
      else if (d.readmit) { await post(`meetings/${M.id}/readmit`, { seatId: d.readmit }); }
      else if (d.adjourn) $('#endBtn')?.click();
      else if (d.keepgoing) { b.disabled = true; await post(`meetings/${M.id}/keep-going`); }
      else if (d.askdone) await api(`meetings/${M.id}`, { method: 'PATCH', body: { ask: { id: d.askdone, open: false } } });
      else if (d.nextitem) { b.disabled = true; await api(`meetings/${M.id}`, { method: 'PATCH', body: { nextItem: true } }); await post(`meetings/${M.id}/keep-going`); }
      else if (d.stayitem) { b.disabled = true; await api(`meetings/${M.id}`, { method: 'PATCH', body: { stayItem: true } }); await post(`meetings/${M.id}/keep-going`); }
      else if (d.makefacil) { b.disabled = true; await post(`meetings/${M.id}/role`, { seatId: d.makefacil, facilitator: true }); }
      else if (d.answer) { const a = M.asks.find((x) => x.id === d.answer); const who = seatOf(a?.from)?.name; if (who && !new RegExp(`@${who.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(input.value)) input.value = `@${who} ${input.value}`.trimEnd() + ' '; $('.room').dataset.pane = 'chat'; input.focus(); autosize(input); }
      else if (d.recheck) { b.disabled = true; b.textContent = 'Checking apps…'; STATE.health = await post('check'); sigs.status = null; sigs.seats = null; renderRoom(); toast(STATE.providers.filter((p) => p.id !== 'demo' && !provOk(p.id)).length ? 'Some apps are still not connected' : 'Every app is connected'); }
      else if (d.pagego) { const pages = M.pages || []; const i = pages.findIndex((p) => p.id === viewPage) + Number(d.pagego); if (pages[i] && !(boardDirty && !confirm('Discard your unsaved changes to this page?'))) { boardDirty = false; viewPage = pages[i].id; sigs.side = null; renderSide(); } }
      else if (d.pagetop) await api(`meetings/${M.id}`, { method: 'PATCH', body: { topPage: d.pagetop } });
      else if (d.delpage) { const p = M.pages.find((x) => x.id === d.delpage); if (confirm(`Tear off the page “${p?.title}”? Its text is lost from the flipchart (it stays in the transcript if a seat said it).`)) { boardDirty = false; await api(`meetings/${M.id}`, { method: 'PATCH', body: { deletePage: d.delpage } }); } }
      else if (b.id === 'newPage') { const t = prompt('Subject for the new page:'); if (t?.trim()) { boardDirty = false; await api(`meetings/${M.id}`, { method: 'PATCH', body: { newPage: t.trim() } }); } }
      else if (b.id === 'saveBoard') { await api(`meetings/${M.id}`, { method: 'PATCH', body: { page: { id: viewPage, text: $('#boardText').value, title: $('#pageTitle')?.value || undefined } } }); boardDirty = false; sigs.side = null; toast('Page saved'); $('#boardText').blur(); }
      else if (b.id === 'discardBoard') { boardDirty = false; sigs.side = null; $('#boardText')?.blur(); renderSide(); }
      else if (b.id === 'addAgenda') { const v = $('#newAgenda').value.trim(); if (v) { await api(`meetings/${M.id}`, { method: 'PATCH', body: { addAgenda: v } }); $('#newAgenda').value = ''; $('#newAgenda').blur(); } }
    } catch (err) { toast(err.message, true); b.disabled = false; }
  };
  app.oninput = (e) => { if (e.target.id === 'boardText' || e.target.id === 'pageTitle') { boardDirty = true; $('#discardBoard')?.classList.remove('hidden'); } };
  app.onchange = (e) => {
    const t = e.target;
    if (t.dataset.toggle) { const [key, id] = t.dataset.toggle.split(':'); api(`meetings/${M.id}`, { method: 'PATCH', body: { [key]: { id, done: t.checked } } }).catch((err) => toast(err.message, true)); }
    if (t.id === 'pageSel') {
      if (boardDirty && !confirm('Discard your unsaved changes to this page?')) { t.value = viewPage; return; }
      boardDirty = false; viewPage = t.value; sigs.side = null; renderSide();
    }
    if (t.dataset.swap) {
      const s = seatOf(t.dataset.swap);
      const to = STATE.providers.find((p) => p.id === t.value);
      if (!s || !to || to.id === s.provider) return;
      post(`meetings/${M.id}/switch-app`, { seatId: s.id, provider: to.id })
        .then(() => toast(`Moving ${s.name} to ${provName(to.id)}: collecting a handoff note first`))
        .catch((err) => { t.value = s.provider; toast(err.message, true); });
    }
  };
  $('#pane').addEventListener('keydown', (e) => { if (e.target.id === 'newAgenda' && e.key === 'Enter') { e.preventDefault(); $('#addAgenda').click(); } });
}

// Escape closes the menu and the slide-over board; a hidden page collects unread replies for the title.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  document.body.classList.remove('menu-open');
  $('.room')?.classList.remove('side-open');
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) { unread = 0; updateTitle(); } });

// ======================================================================= routing

async function route() {
  stopReading();
  const m = location.hash.match(/^#\/m\/(.+)$/);
  if (m) return openRoom(decodeURIComponent(m[1]));
  es?.close(); es = null; M = null;
  await loadState().catch((e) => { app.innerHTML = `<div class="card" style="margin:20px">Cannot reach Edge Conclave Studio on the PC: ${esc(e.message)}</div>`; });
  if (STATE) renderHome();
  if (STATE && !STATE.health) setTimeout(async () => { const s = await loadState().catch(() => null); if (s?.health && !location.hash.startsWith('#/m/')) { readDraft(); renderHome(); } }, 2500);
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
