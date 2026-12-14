#!/usr/bin/env node
// Edge Conclave Studio bridge: a small local web server. It serves the meeting room at http://localhost:4317
// and runs each AI seat through that AI's own command-line app (Claude Code, Codex, Gemini CLI, Antigravity CLI).
// Nothing listens beyond this computer, and only pages from this server may drive it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import crypto from 'node:crypto';
import { Config, Store, findDriveFolders } from './store.mjs';
import { Engine, projectFiles } from './engine.mjs';
import { checkProviders, providerList, testProvider } from './providers.mjs';
import { parseMinutes, meetingFromMinutes } from '../lib/minutes.js';
import { STYLES } from '../lib/styles.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const STATIC = { '/': path.join(here, 'public'), '/lib/': path.join(root, 'lib'), '/personas/': path.join(root, 'personas') };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch { return '2'; } })();

const config = new Config();
const store = new Store(config);
const clients = new Map(); // meetingId -> Set(res)
const listClients = new Set();
let health = null;

// ---- diagnostics log: one JSON line per AI call and per start/stop, never the prompts themselves
const LOG_MAX = 1024 * 1024;
function log(event, data = {}) {
  try {
    fs.mkdirSync(config.logDir, { recursive: true });
    const file = path.join(config.logDir, 'edge-conclave-studio.log');
    try { if (fs.statSync(file).size > LOG_MAX) fs.renameSync(file, path.join(config.logDir, 'edge-conclave-studio.1.log')); } catch { /* no log yet */ }
    fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), event, ...data }) + '\n');
  } catch { /* logging must never break a meeting */ }
}

// ---- live updates: changes to a meeting are sent at most every 150 ms per meeting
const pending = new Map();
const engine = new Engine({
  store, config,
  onCall(c) {
    log('call', c);
    // the app check only proves an app is installed; a turn that finds it signed out marks it not connected until the next check
    if (!c.ok && / is not signed in on this computer/.test(c.error || '') && health) health[c.provider] = { ...health[c.provider], ok: false, error: c.error };
  },
  onChange(m) {
    if (pending.has(m.id)) return;
    pending.set(m.id, setTimeout(() => {
      pending.delete(m.id);
      const cur = engine.get(m.id);
      if (cur) for (const res of clients.get(m.id) || []) send(res, 'meeting', engine.view(cur));
      for (const res of listClients) send(res, 'list', engine.list());
    }, 150));
  },
});

function send(res, event, data) {
  try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* client gone */ }
}

const port = Number(process.env.CONCLAVE_PORT || config.get().port || 4317);
const HOSTS = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);

function json(res, code, data) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function body(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > 50 * 1024 * 1024) { reject(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('Bad JSON'), { status: 400 })); } });
    req.on('error', reject);
  });
}

function serveStatic(req, res, url) {
  const prefix = ['/lib/', '/personas/'].find((p) => url.pathname.startsWith(p)) || '/';
  const base = STATIC[prefix];
  let rel;
  try { rel = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { return json(res, 400, { error: 'Bad path' }); }
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(base, rel);
  if (!file.startsWith(base + path.sep) && file !== base) return json(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
}

/** Start a program that should outlive nothing and fail quietly (file manager, browser). */
function launch(cmd, args) {
  try {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', () => { /* no file manager or browser here: the page still works */ });
    p.unref();
  } catch { /* nothing to launch with */ }
}
const openWith = (target) => (process.platform === 'win32' ? launch('explorer.exe', [target]) : launch(process.platform === 'darwin' ? 'open' : 'xdg-open', [target]));
const openBrowser = (link) => (process.platform === 'win32' ? launch('cmd.exe', ['/c', 'start', '', link]) : openWith(link));

// Persona thumbnails that exist, so the room never asks for missing images.
function thumbs() {
  try { return fs.readdirSync(STATIC['/personas/']).filter((f) => /\.jpg$/i.test(f)).map((f) => f.replace(/\.jpg$/i, '')); } catch { return []; }
}

// Long-running chair actions run in the background; the room follows along through events.
const background = (p) => p.catch((e) => { console.error('[conclave]', e); log('error', { message: String(e?.message || e) }); });

async function api(req, res, url, ctx = { remote: false }) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  const method = req.method;
  if (method !== 'GET') {
    // Only this server's own pages may act: a custom header cannot be sent cross-site without a preflight we never allow.
    if (req.headers['x-conclave'] !== '1') return json(res, 403, { error: 'Forbidden' });
    const origin = req.headers.origin;
    const originHost = origin && origin.replace(/^https?:\/\//, '');
    if (origin && (ctx.remote ? originHost !== req.headers.host : !HOSTS.has(originHost))) return json(res, 403, { error: 'Forbidden origin' });
  }
  const b = method === 'GET' ? {} : await body(req);

  if (parts[0] === 'remote' && method === 'POST') {
    if (ctx.remote) return json(res, 403, { error: 'Remote access can only be changed on the PC itself' });
    if (b.rotate) { config.set({ remoteKey: newKey() }); }
    if ('on' in b) { config.set({ remoteAccess: !!b.on }); setRemote(!!b.on); }
    return json(res, 200, remoteInfo());
  }
  if (parts[0] === 'state' && method === 'GET') {
    const { remoteKey, ...safeConfig } = config.get();
    return json(res, 200, {
      version: VERSION, remote: ctx.remote, remoteInfo: ctx.remote ? null : remoteInfo(), config: safeConfig, drives: findDriveFolders(), thumbs: thumbs(),
      logFile: ctx.remote ? null : path.join(config.logDir, 'edge-conclave-studio.log'),
      providers: providerList().map(({ id, name, app, color, install, canBuild }) => ({ id, name, app, color, install, canBuild: canBuild !== false })), health, meetings: engine.list(), saveError: store.lastError || null,
    });
  }
  if (parts[0] === 'lobby' && method === 'GET') return json(res, 200, { meetings: engine.lobby(), lan: ctx.remote ? { remote: true } : lanInfo() });
  if (parts[0] === 'fs' && method === 'POST') return json(res, 200, browse(b));
  if (parts[0] === 'check' && method === 'POST') { health = await checkProviders(config.get()); return json(res, 200, health); }
  if (parts[0] === 'test-app' && method === 'POST') {
    const r = await testProvider(String(b.provider || ''), config.get());
    log('test-app', { provider: b.provider, ...r });
    return json(res, 200, r);
  }
  if (parts[0] === 'config' && method === 'POST') {
    if (ctx.remote) { delete b.lanLobby; delete b.remoteAccess; }
    delete b.remoteKey; delete b.recentFolders;
    if (b.dataDir) { try { fs.mkdirSync(b.dataDir, { recursive: true }); } catch (e) { return json(res, 400, { error: `Cannot use that folder: ${e.message}` }); } }
    store.flush(engine.meetings.values());
    config.set(b);
    if ('lanLobby' in b) setLanLobby(!!b.lanLobby);
    if (b.dataDir) for (const m of engine.meetings.values()) store.saveNow(m);
    const { remoteKey, ...safe } = config.get();
    return json(res, 200, safe);
  }
  if (parts[0] === 'open-folder' && method === 'POST') {
    if (ctx.remote) return json(res, 400, { error: 'Folders open on the PC, not on this device' });
    const dir = b.which === 'logs' ? config.logDir : (b.meeting && engine.get(b.meeting)?.workspace) || config.get().dataDir;
    fs.mkdirSync(dir, { recursive: true });
    openWith(dir);
    return json(res, 200, { ok: true, dir });
  }
  if (parts[0] === 'events' && method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    const id = url.searchParams.get('meeting');
    if (id) {
      if (!clients.has(id)) clients.set(id, new Set());
      clients.get(id).add(res);
      const m = engine.get(id);
      if (m) send(res, 'meeting', engine.view(m));
      else send(res, 'gone', { id });
    } else { listClients.add(res); send(res, 'list', engine.list()); }
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* gone */ } }, 20000);
    req.on('close', () => { clearInterval(ping); clients.get(id)?.delete(res); listClients.delete(res); });
    return;
  }
  if (parts[0] === 'import' && method === 'POST') {
    let data = b.meeting;
    if (!data && b.minutes) {
      const parsed = parseMinutes(b.minutes);
      if (!parsed) return json(res, 400, { error: 'That is not an Edge Conclave Studio or Conclave minutes file' });
      data = meetingFromMinutes(parsed, b.pickups || null, (p) => `${p}${Math.random().toString(36).slice(2, 9)}`);
      data.styleId = STYLES.find((s) => s.name === parsed.styleName)?.id || 'roundtable';
    }
    const m = engine.importMeeting(data);
    return json(res, 200, { id: m.id });
  }
  if (parts[0] !== 'meetings') return json(res, 404, { error: 'Unknown endpoint' });

  if (parts.length === 1) {
    if (method === 'GET') return json(res, 200, engine.list());
    if (method === 'POST') {
      const m = engine.create(b);
      if (m.workspace) config.rememberFolder(m.workspace);
      if (b.convene !== false) background(engine.convene(m.id));
      return json(res, 200, { id: m.id });
    }
  }
  const id = parts[1];
  const action = parts[2];
  if (!action) {
    if (method === 'GET') { const m = engine.get(id); return m ? json(res, 200, engine.view(m)) : json(res, 404, { error: 'Meeting not found' }); }
    if (method === 'DELETE') { engine.remove(id); return json(res, 200, { ok: true }); }
    if (method === 'PATCH') { engine.patchMeeting(id, b); return json(res, 200, { ok: true }); }
  }
  engine.need(id);
  switch (action) {
    case 'say': background(engine.say(id, b.text)); return json(res, 200, { ok: true });
    case 'convene': background(engine.convene(id)); return json(res, 200, { ok: true });
    case 'floor': background(engine.giveFloor(id, b.seatId, b.extra)); return json(res, 200, { ok: true });
    case 'retry': background(engine.retry(id, b.msgId)); return json(res, 200, { ok: true });
    case 'cancel': engine.cancel(id, b.seatId); return json(res, 200, { ok: true });
    case 'stop': return json(res, 200, { cancelled: engine.stop(id) });
    case 'revert': await engine.revert(id, b.msgId); return json(res, 200, { ok: true });
    case 'vote': engine.vote(id, b).catch((e) => engine.note(engine.get(id), `Vote failed: ${e.message}`)); return json(res, 200, { ok: true });
    case 'adjourn': background(engine.adjourn(id)); return json(res, 200, { ok: true });
    case 'seat': engine.patchSeat(id, b.seatId, b); return json(res, 200, { ok: true });
    case 'switch-app': background(engine.switchApp(id, b.seatId, b.provider, b.model)); return json(res, 200, { ok: true });
    case 'dismiss': engine.dismiss(id, b.seatId); return json(res, 200, { ok: true });
    case 'readmit': engine.readmit(id, b.seatId); return json(res, 200, { ok: true });
    case 'role': engine.changeRole(id, b.seatId, b); return json(res, 200, { ok: true });
    case 'keep-going': background(engine.keepGoing(id)); return json(res, 200, { ok: true });
    case 'files': return json(res, 200, { workspace: engine.get(id).workspace || null, files: projectFiles(engine.get(id)) });
    case 'add-seat': { const s = engine.addSeat(id, b); return json(res, 200, { ok: true, seatId: s.id }); }
    case 'minutes': {
      if (method === 'POST') return json(res, 200, { file: engine.saveMinutes(id) });
      const { minutesMarkdown } = await import('./minutes.mjs');
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(minutesMarkdown(engine.get(id)));
    }
    case 'export': {
      const m = engine.get(id);
      res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="${(m.title || 'meeting').replace(/[^\w-]+/g, '-')}.conclave.json"` });
      return res.end(JSON.stringify({ ...m, format: 'conclave2-meeting' }, null, 2));
    }
    default: return json(res, 404, { error: 'Unknown action' });
  }
}

// ---- this PC's files: a folder picker for the project folder and materials
function roots() {
  if (process.platform !== 'win32') return ['/'];
  const out = [];
  for (const l of 'CDEFGHIJKLMNOPQRSTUVWXYZ') { try { fs.statSync(`${l}:\\`); out.push(`${l}:\\`); } catch { /* no drive */ } }
  return out;
}
function browse({ path: p, op = 'list', name, git }) {
  if (op === 'mkdir') {
    const dir = path.resolve(String(p || os.homedir()), String(name || '').replace(/[<>:"/\\|?*]+/g, '-').trim() || 'New project');
    fs.mkdirSync(dir, { recursive: true });
    let gitOk = false, gitMissing = false;
    if (git && !fs.existsSync(path.join(dir, '.git'))) {
      const r = spawnSync('git', ['init', '-q'], { cwd: dir, windowsHide: true });
      gitOk = r.status === 0;
      gitMissing = !!r.error;
    }
    return { path: dir, git: gitOk || fs.existsSync(path.join(dir, '.git')), gitMissing };
  }
  if (!p) {
    const home = os.homedir();
    const recent = (config.get().recentFolders || []).map((d) => [`↺ ${path.basename(d) || d}`, d]);
    const quick = [...recent, ['Home', home], ['Documents', path.join(home, 'Documents')], ['Desktop', path.join(home, 'Desktop')], ['Downloads', path.join(home, 'Downloads')], ...findDriveFolders().map((d) => ['Google Drive', d])]
      .filter(([, d]) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
    return { path: '', parent: null, quick, dirs: roots().map((r) => ({ name: r, path: r })), files: [] };
  }
  const dir = path.resolve(String(p));
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { throw Object.assign(new Error(`Cannot open ${dir}: ${e.code || e.message}`), { status: 400 }); }
  const visible = entries.filter((e) => !e.name.startsWith('.') && !/^(node_modules|\$Recycle\.Bin|System Volume Information)$/i.test(e.name));
  const parent = path.dirname(dir) === dir ? '' : path.dirname(dir);
  return {
    path: dir, parent, git: fs.existsSync(path.join(dir, '.git')),
    dirs: visible.filter((e) => e.isDirectory()).map((e) => ({ name: e.name, path: path.join(dir, e.name) })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500),
    files: visible.filter((e) => e.isFile()).map((e) => { let size = 0; try { size = fs.statSync(path.join(dir, e.name)).size; } catch { /* unreadable */ } return { name: e.name, path: path.join(dir, e.name), size }; }).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 1000),
  };
}

// ---- optional read-only lobby on the home network (off unless the chair turns it on)
let lanServer = null;
const lanPort = () => port + 1;
function lanAddress() {
  if (process.env.CONCLAVE_LAN_HOST) return process.env.CONCLAVE_LAN_HOST;
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) return a.address;
  return null;
}
function lanInfo() { const ip = lanAddress(); return { on: !!lanServer, url: lanServer && ip ? `http://${ip}:${lanPort()}/` : null }; }
function setLanLobby(on) {
  if (!on) { lanServer?.close(); lanServer = null; return; }
  if (lanServer) return;
  const pub = path.join(here, 'public');
  lanServer = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    if (u.pathname === '/api/lobby') return json(res, 200, { meetings: engine.lobby(), lan: { on: true, readonly: true } });
    const file = { '/': 'lobby.html', '/lobby.html': 'lobby.html', '/app.css': 'app.css', '/lobby.js': 'lobby.js', '/icons/apple-touch-icon.png': 'icons/apple-touch-icon.png' }[u.pathname];
    if (!file) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'text/plain', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(pub, file)));
  });
  lanServer.on('error', (e) => { console.error(`  Network lobby could not start: ${e.message}`); lanServer = null; });
  lanServer.listen(lanPort(), '0.0.0.0', () => console.log(`  Read-only lobby on your network: ${lanInfo().url || `port ${lanPort()}`}`));
}

// ---- iPad and iPhone: an opt-in listener on the home network for paired devices only.
// A device pairs once by opening the link in the QR code shown on the PC; that sets a long-lived,
// HttpOnly, SameSite=Strict cookie holding the pairing key. Every other request needs that cookie.
let remoteServer = null;
const remotePort = () => port + 2;
const newKey = () => crypto.randomBytes(24).toString('base64url');
const COOKIE = 'conclave_pair';
function remoteInfo() {
  const ip = lanAddress();
  if (!config.get().remoteKey) config.set({ remoteKey: newKey() });
  return { on: !!remoteServer, url: ip ? `http://${ip}:${remotePort()}/` : null, pairUrl: remoteServer && ip ? `http://${ip}:${remotePort()}/pair?key=${config.get().remoteKey}` : null };
}
function keyMatches(given) {
  const want = Buffer.from(String(config.get().remoteKey || ''));
  const got = Buffer.from(String(given || ''));
  return want.length > 0 && got.length === want.length && crypto.timingSafeEqual(got, want);
}
const cookieOf = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x.length === 2))[COOKIE];
// Host must be this PC's own private address or a .local name (blocks DNS rebinding).
const remoteHostOk = (host = '') => {
  const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(host);
  if (!m || Number(m[2]) !== remotePort()) return false;
  const h = m[1];
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d+\.\d+(\.\d+)?$/.test(h) || /\.local$/i.test(h);
};
const PAIR_PAGE = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Edge Conclave Studio</title>
<body style="font:17px -apple-system,system-ui,sans-serif;background:#f2f2f7;color:#000;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center">
<div><h1 style="font-size:22px">Pair this device</h1><p>On the PC running Edge Conclave Studio, open the home screen, find <b>Use on iPad and iPhone</b>, and scan the code with this device's Camera.</p></div></body>`;
function setRemote(on) {
  if (!on) { remoteServer?.close(); remoteServer = null; return; }
  if (remoteServer) return;
  remoteServer = http.createServer(async (req, res) => {
    if (!remoteHostOk(req.headers.host)) { res.writeHead(403); return res.end('Forbidden host'); }
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/pair') {
      if (!keyMatches(url.searchParams.get('key'))) { res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' }); return res.end(PAIR_PAGE); }
      res.writeHead(303, { location: '/', 'set-cookie': `${COOKIE}=${config.get().remoteKey}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`, 'cache-control': 'no-store' });
      return res.end();
    }
    if (!keyMatches(cookieOf(req))) {
      if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'This device is not paired' });
      res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' }); return res.end(PAIR_PAGE);
    }
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, res, url, { remote: true });
      if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
      return serveStatic(req, res, url);
    } catch (e) { if (!res.headersSent) json(res, e.status || 500, { error: e.message || String(e) }); }
  });
  remoteServer.on('error', (e) => { console.error(`  iPad/iPhone access could not start: ${e.message}`); remoteServer = null; });
  remoteServer.listen(remotePort(), '0.0.0.0', () => console.log(`  iPad/iPhone access is on: ${remoteInfo().url || `port ${remotePort()}`} (paired devices only)`));
}

const server = http.createServer(async (req, res) => {
  // Refuse any other Host name (protects against DNS-rebinding pages reaching this server).
  if (!HOSTS.has(req.headers.host || '')) { res.writeHead(403); return res.end('Forbidden host'); }
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
    return serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) json(res, e.status || 500, { error: e.message || String(e) });
  }
});

server.listen(port, '127.0.0.1', () => {
  const link = `http://localhost:${port}/`;
  console.log(`\n  Edge Conclave Studio ${VERSION} is running: ${link}`);
  console.log(`  Meetings are saved in: ${config.get().dataDir}`);
  console.log('  Keep this window open while you meet. Press Ctrl+C to stop.\n');
  log('start', { version: VERSION, port, dataDir: config.get().dataDir, node: process.version, platform: process.platform });
  if (process.argv.includes('--open')) openBrowser(link);
  if (config.get().lanLobby) setLanLobby(true);
  if (config.get().remoteAccess) setRemote(true);
  setInterval(() => engine.tick(), Number(process.env.CONCLAVE_TICK_MS) || 30000).unref();
  checkProviders(config.get()).then((h) => {
    health = h;
    log('apps', Object.fromEntries(Object.entries(h).map(([k, v]) => [k, v.ok ? v.version : `missing: ${v.error}`])));
    for (const [id, r] of Object.entries(h)) if (id !== 'demo') console.log(`  ${r.ok ? '✓' : '✗'} ${id}: ${r.ok ? r.version : r.error}`);
    console.log('');
  });
});
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') { console.error(e); process.exit(1); }
  // Already running (a second double-click)? Then just open the room that is there.
  const req = http.get({ host: '127.0.0.1', port, path: '/api/state', headers: { host: `localhost:${port}` }, timeout: 3000 }, (res) => {
    let data = '';
    res.on('data', (c) => { data += c; });
    res.on('end', () => {
      let ours = false;
      try { ours = !!JSON.parse(data).providers; } catch { /* something else */ }
      if (ours) {
        console.log(`\n  Edge Conclave Studio is already running: http://localhost:${port}/ (opening it now)\n`);
        if (process.argv.includes('--open')) openBrowser(`http://localhost:${port}/`);
        process.exit(0);
      }
      console.error(`\n  Port ${port} is used by another program. Close it, or set "port" in ${config.file}.\n`);
      process.exit(1);
    });
  });
  req.on('error', () => { console.error(`\n  Port ${port} is busy. Close the program using it, or set "port" in ${config.file}.\n`); process.exit(1); });
});

// Closing the window (Windows sends SIGHUP), Ctrl+C or Ctrl+Break: stop the AI apps, save, exit.
let stopping = false;
const stop = (sig) => {
  if (stopping) return;
  stopping = true;
  engine.abortAll();
  store.flush(engine.meetings.values());
  log('stop', { signal: sig });
  process.exit(0);
};
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => stop(sig)); } catch { /* not on this platform */ } }
