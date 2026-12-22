// Start an AI app's command-line program with one prompt, wait for its answer, and always clean up.
// The prompt goes in on standard input (no command-line length or quoting limits). A time limit
// stops the app and everything it started. On Windows, npm installs these apps behind small .cmd
// launchers; Node cannot pass multi-line text through cmd.exe safely, so the launcher is read and
// the real program behind it is started instead.
//
// The .cmd launcher handling follows the approach of Frenemy by Zakariya Syed
// (github.com/noblehacks/frenemy, MIT License). See THIRD-PARTY-NOTICES.md.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const WIN = process.platform === 'win32';
const MAX_OUT = 2 * 1024 * 1024; // bytes of output kept from one run

function runnable(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    if (WIN) return true;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
}

/** Full path of a command, or null. An explicit path (from config) wins when it exists. */
export function resolveBin(name, explicit, env = process.env) {
  if (explicit) return runnable(explicit) ? path.resolve(explicit) : null;
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  // npm's global folder is often missing from PATH for programs started from Explorer
  if (WIN && env.APPDATA) dirs.push(path.join(env.APPDATA, 'npm'));
  if (WIN && env.USERPROFILE) dirs.push(path.join(env.USERPROFILE, '.local', 'bin'));
  const endings = WIN ? ['.exe', '.cmd', '.bat'] : [''];
  for (const ending of endings) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name + ending);
      if (runnable(candidate)) return candidate;
    }
  }
  return null;
}

/** What an npm .cmd launcher really runs: {node, target} or null. */
export function readCmdShim(text, shimPath) {
  const base = path.win32.dirname(shimPath);
  const m = /"%(?:~dp0|dp0%)\\?([^"%]+?\.(?:js|mjs|cjs|exe))"/i.exec(String(text));
  if (!m) return null;
  const target = path.win32.join(base, m[1]);
  return { node: !/\.exe$/i.test(target), target };
}

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
function quoteCmdArg(value) {
  let arg = String(value).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  return ('"' + arg + '"').replace(CMD_META, '^$1');
}

function spawnCli(bin, args, opts) {
  if (!WIN) return spawn(bin, args, { ...opts, detached: true });
  const base = { ...opts, windowsHide: true };
  if (!/\.(cmd|bat)$/i.test(bin)) return spawn(bin, args, base);
  let shim = null;
  try { shim = readCmdShim(fs.readFileSync(bin, 'utf8'), bin); } catch { /* unreadable launcher */ }
  if (shim && fs.existsSync(shim.target)) {
    return shim.node ? spawn(process.execPath, [shim.target, ...args], base) : spawn(shim.target, args, base);
  }
  // Unknown launcher: arguments are single-line flags only (the prompt is on stdin), so cmd.exe is safe.
  const line = [quoteCmdArg(bin), ...args.map(quoteCmdArg)].join(' ');
  return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + line + '"'], { ...base, windowsVerbatimArguments: true });
}

/** Stop a process and everything it started. */
export function killTree(child) {
  if (!child || !child.pid || child.exitCode !== null) return;
  try {
    if (WIN) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 8000, windowsHide: true });
    else {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
      setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, 1500).unref();
    }
  } catch { /* nothing left to stop */ }
}

/**
 * Run one program to completion.
 * `stopOn` is a pattern in its output that means it cannot succeed: the program is stopped at once and the
 * match comes back as `stoppedOn`, instead of waiting for a time limit that may be 20 minutes away.
 * Resolves {code, stdout, stderr, timedOut, cancelled, ms, notFound, stoppedOn}. Never rejects.
 */
export function runCli({ bin, args = [], input = '', cwd, env, timeoutMs = 180000, signal, stopOn = null }) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let child, timer = null, stoppedOn = null, tail = '';
    const look = (d) => {
      if (!stopOn || stoppedOn) return;
      tail = (tail + d.toString('utf8')).slice(-8000);
      const hit = stopOn.exec(tail);
      if (!hit) return;
      stoppedOn = hit[0];
      killTree(child);
      setTimeout(() => finish(125), 2500).unref();
    };
    const out = [], err = [];
    let outLen = 0, errLen = 0, timedOut = false, cancelled = false, done = false;
    const finish = (code, extra = {}) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut, cancelled, stoppedOn, ms: Date.now() - t0, ...extra });
    };
    const onAbort = () => { cancelled = true; killTree(child); setTimeout(() => finish(130), 2500).unref(); };
    try {
      child = spawnCli(bin, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return finish(127, { notFound: true, stderr: String(e.message || e) });
    }
    timer = setTimeout(() => { timedOut = true; killTree(child); setTimeout(() => finish(124), 2500).unref(); }, timeoutMs);
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort); }
    child.on('error', (e) => finish(e.code === 'ENOENT' ? 127 : 126, { notFound: e.code === 'ENOENT', stderr: String(e.message || e) }));
    child.stdout.on('data', (d) => { if (outLen < MAX_OUT) { out.push(d); outLen += d.length; } look(d); });
    child.stderr.on('data', (d) => { if (errLen < MAX_OUT) { err.push(d); errLen += d.length; } look(d); });
    child.on('close', (code, sig) => finish(stoppedOn ? 125 : code === null ? (timedOut ? 124 : cancelled ? 130 : 128) : code, { signal: sig }));
    child.stdin.on('error', () => { /* the app closed its input early */ });
    child.stdin.end(input, 'utf8');
  });
}
