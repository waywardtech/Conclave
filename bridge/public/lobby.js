// The lobby: where every conclave stands, at a glance, without entering the room.
// Standalone (no shared modules) so it also works as the read-only lobby on the home network.
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const fmt = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : new Date(t).toLocaleDateString(); };
let readonly = false;

function card(m) {
  const working = m.working.length > 0;
  const state = m.status === 'adjourned' ? 'Adjourned' : working ? 'Working' : m.status === 'open' ? 'In session' : m.status;
  let eta = '';
  if (m.eta?.kind === 'deadline') eta = m.eta.left > 0 ? `⏱ ${fmt(m.eta.left)} left` : '⏱ time is up';
  else if (m.eta?.kind === 'estimate') eta = `≈ ${fmt(m.eta.left)} to go (estimate)`;
  const smoke = m.styleId === 'papal-conclave' && m.lastDecision ? `<div class="smoke">${m.lastDecision.carried ? '⚪ White smoke' : '⚫ Black smoke'}</div>` : '';
  const title = readonly ? esc(m.title) : `<a href="/#/m/${m.id}">${esc(m.title)}</a>`;
  return `<div class="lc ${working ? 'working' : ''}">
    <h2><span>${esc(m.icon)}</span>${title}</h2>
    <div class="meta">${esc(m.styleName)} · <span class="pill ${m.status}">${esc(state)}</span> · updated ${ago(m.updatedAt)}${m.workspace ? ` · 📁 ${esc(m.workspace)}` : ''}</div>
    ${m.phase ? `<div class="phase">Now: <b>${esc(m.phase)}</b>${m.agenda.total ? ` <span class="muted">(${m.agenda.done}/${m.agenda.total})</span>` : ''}</div>` : ''}
    ${m.progress !== null ? `<div class="bigbar"><i style="width:${m.progress}%"></i></div>` : ''}
    <div class="row2"><span>${m.progress !== null ? `${m.progress}% done` : ''}</span><span>${esc(eta)}</span></div>
    ${m.statusLine ? `<div class="status">“${esc(m.statusLine)}”</div>` : ''}
    ${smoke}
    ${m.lastDecision ? `<div class="decision muted">Last decision: ${esc(m.lastDecision.text.length > 160 ? '…' + m.lastDecision.text.slice(-160) : m.lastDecision.text)}</div>` : ''}
    <div class="dots">${m.seats.map((s) => `<span class="dot ${s.status}" title="${esc(s.role)}"><i></i>${esc(s.name)}${s.build ? ' 🔨' : ''}</span>`).join('')}</div>
    ${m.assets.length ? `<div class="meta">Assets (${m.assetCount})</div><ul class="assets">${m.assets.map((a) => `<li>${esc(a.title)}${a.from ? ` · ${esc(a.from)}` : ''}</li>`).join('')}</ul>` : ''}
    <div class="row2"><span>${m.actionsOpen ? `${m.actionsOpen} open actions` : ''}</span><span>${m.checkpoints ? `${m.checkpoints} build checkpoints` : ''}</span></div>
  </div>`;
}

async function refresh() {
  let data;
  try { data = await (await fetch('/api/lobby', { cache: 'no-store' })).json(); } catch { $('#sum').textContent = 'Cannot reach Edge Conclave Studio. Is it running on the PC?'; return; }
  readonly = !!data.lan?.readonly;
  const ms = data.meetings;
  const live = ms.filter((m) => m.status === 'open').length, working = ms.filter((m) => m.working.length).length;
  $('#sum').textContent = `${ms.length} conclaves · ${live} in session · ${working} working now`;
  $('#grid').innerHTML = ms.map(card).join('') || '<div class="empty">No conclaves yet.</div>';
  if (readonly) { $('#lan').textContent = 'Read-only view'; return; }
  if (data.lan?.remote) { $('#lan').textContent = ''; return; } // a paired iPad or iPhone: the PC owns this setting
  const l = data.lan || {};
  $('#lan').innerHTML = `<label class="lan" style="margin:0"><input type="checkbox" id="lanOn" ${l.on ? 'checked' : ''}>Show this lobby on my home network (read-only)</label>${l.url ? ` <a href="${esc(l.url)}">${esc(l.url)}</a>` : ''}`;
  $('#lanOn').onchange = async (e) => {
    if (e.target.checked && !confirm('Anyone on your home network will be able to see meeting titles, progress, status and asset names (not the conversation). Turn it on?')) { e.target.checked = false; return; }
    await fetch('/api/config', { method: 'POST', headers: { 'content-type': 'application/json', 'x-conclave': '1' }, body: JSON.stringify({ lanLobby: e.target.checked }) });
    refresh();
  };
}

refresh();
setInterval(() => { if (!document.activeElement || document.activeElement.id !== 'lanOn') refresh(); }, 3000);
