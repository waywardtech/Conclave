// Where meetings live: one JSON file per meeting plus Markdown minutes, in a plain folder.
// Point the folder at Google Drive for desktop (for example G:\My Drive\Conclave) and every
// meeting is backed up and synced by Drive itself, with no sign-in code in Edge Conclave Studio.
// The folder and config names keep "Conclave" so meetings saved before the rename stay where they are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localDay } from './bundle.mjs';

const WIN = process.platform === 'win32';

/** Google Drive for desktop folders on this computer, most likely first. */
export function findDriveFolders() {
  const out = [];
  const home = os.homedir();
  if (WIN) {
    for (const letter of 'GHIJKLMNOPQRSTUVWXYZDEF') {
      for (const sub of ['My Drive', 'Mon Drive', 'Mi unidad', 'Meine Ablage']) {
        const p = `${letter}:\\${sub}`;
        try { if (fs.statSync(p).isDirectory()) out.push(p); } catch { /* not there */ }
      }
    }
  }
  for (const p of [path.join(home, 'My Drive'), path.join(home, 'Google Drive', 'My Drive'), path.join(home, 'Google Drive')]) {
    try { if (fs.statSync(p).isDirectory() && !out.includes(p)) out.push(p); } catch { /* not there */ }
  }
  if (process.platform === 'darwin') {
    const cs = path.join(home, 'Library', 'CloudStorage');
    try { for (const d of fs.readdirSync(cs)) if (/^GoogleDrive/i.test(d)) out.push(path.join(cs, d, 'My Drive')); } catch { /* none */ }
  }
  return out;
}

export function defaultDataDir() {
  const drive = findDriveFolders()[0];
  if (drive) return path.join(drive, 'Conclave');
  return path.join(os.homedir(), 'Documents', 'Conclave');
}

const configPath = () => process.env.CONCLAVE_CONFIG
  || (WIN ? path.join(process.env.APPDATA || os.homedir(), 'Conclave', 'config.json') : path.join(os.homedir(), '.config', 'conclave', 'config.json'));

export class Config {
  constructor() {
    this.file = configPath();
    let data = {};
    try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* first run */ }
    this.data = { port: 4317, timeoutSec: 240, buildTimeoutSec: 1200, providers: {}, lanLobby: false, ...data };
    if (process.env.CONCLAVE_DATA) this.data.dataDir = process.env.CONCLAVE_DATA;
    if (!this.data.dataDir) { this.data.dataDir = defaultDataDir(); this.write(); }
  }
  get() { return this.data; }
  /** Folder for the diagnostics log, next to config.json. */
  get logDir() { return path.join(path.dirname(this.file), 'logs'); }
  /** Remember a project folder for the picker's quick list (most recent first, at most 8). */
  rememberFolder(dir) {
    if (!dir) return;
    const list = [dir, ...(this.data.recentFolders || []).filter((d) => d !== dir)].slice(0, 8);
    this.set({ recentFolders: list });
  }
  set(patch) {
    const allowed = ['dataDir', 'timeoutSec', 'buildTimeoutSec', 'providers', 'chairName', 'lanLobby', 'remoteAccess', 'remoteKey', 'recentFolders', 'filesDir', 'folderChecks'];
    for (const k of allowed) if (k in patch) this.data[k] = patch[k];
    this.data.timeoutSec = Math.max(30, Math.min(1800, Number(this.data.timeoutSec) || 240));
    this.data.buildTimeoutSec = Math.max(60, Math.min(7200, Number(this.data.buildTimeoutSec) || 1200));
    this.write();
    return this.data;
  }
  write() {
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); } catch { /* read-only config */ }
  }
}

const slug = (s) => (s || 'meeting').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'meeting';

export class Store {
  constructor(config) {
    this.config = config;
    this.timers = new Map();
  }
  get dir() { return this.config.get().dataDir; }
  get meetingsDir() { return path.join(this.dir, 'meetings'); }
  get minutesDir() { return path.join(this.dir, 'minutes'); }
  /** Where the files of a meeting without a project folder go. */
  get filesDir() { return path.join(this.dir, 'exports'); }
  /** Empty folder the AI apps run in, so they never see your own files. */
  get workDir() { return path.join(os.tmpdir(), 'conclave-work'); }
  /** Working copies of project folders an app's sandbox cannot use: on this PC's own disk, never a synced one. */
  get copiesDir() {
    return process.env.CONCLAVE_COPIES
      || (WIN ? path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Conclave', 'work') : path.join(os.homedir(), '.cache', 'conclave', 'work'));
  }

  loadAll() {
    const out = [];
    let files = [];
    try { files = fs.readdirSync(this.meetingsDir).filter((f) => f.endsWith('.json')); } catch { return out; }
    for (const f of files) {
      try { const m = JSON.parse(fs.readFileSync(path.join(this.meetingsDir, f), 'utf8')); if (m?.id && Array.isArray(m.seats)) out.push(m); } catch { /* skip a damaged file */ }
    }
    return out;
  }

  /** Debounced, atomic save of one meeting. */
  save(m) {
    clearTimeout(this.timers.get(m.id));
    this.timers.set(m.id, setTimeout(() => this.saveNow(m), 250));
  }
  saveNow(m) {
    this.timers.delete(m.id);
    if (m.deleted) return;
    try {
      fs.mkdirSync(this.meetingsDir, { recursive: true });
      const file = path.join(this.meetingsDir, `${m.id}.json`);
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(m, null, 1));
      // Google Drive for desktop (and antivirus) can hold a file for a moment while it syncs it
      for (let i = 0; ; i++) {
        try { fs.renameSync(tmp, file); break; } catch (e) {
          if (i >= 5 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1));
        }
      }
      this.lastError = null;
    } catch (e) {
      this.lastError = `Could not save to ${this.meetingsDir}: ${e.message}`;
      // try again shortly, so a brief lock or a Drive folder that comes back online does not lose the meeting
      if (!this.timers.has(m.id)) this.timers.set(m.id, setTimeout(() => this.saveNow(m), 5000));
    }
  }
  flush(meetings) { for (const m of meetings) if (this.timers.has(m.id)) { clearTimeout(this.timers.get(m.id)); this.saveNow(m); } }
  remove(id) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    try { fs.rmSync(path.join(this.meetingsDir, `${id}.json`), { force: true }); } catch { /* gone */ }
  }
  writeMinutes(m, md) {
    fs.mkdirSync(this.minutesDir, { recursive: true });
    const file = path.join(this.minutesDir, `${localDay(m.createdAt)}-${slug(m.title)}-${m.id.slice(-5)}.md`);
    fs.writeFileSync(file, md);
    return file;
  }
}
