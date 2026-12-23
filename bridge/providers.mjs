// The AI apps Edge Conclave Studio can seat. Each provider turns one prompt into one answer by running the
// app's official command-line program, signed in with your own subscription. No API keys, no browser.
//
// What a seat may do with files is set per turn by `files`:
//   'none'  no project folder: the app runs in an empty work folder and gets no file tools
//   'read'  the app runs in the project folder and may read it, never change it
//   'write' a build turn: the app may create and edit files in the project folder (never run a shell)
// Flags were checked against Claude Code 2.1.302, Codex CLI 0.163, Gemini CLI 0.74 and Antigravity CLI 1.6.
// A provider with canBuild: false only ever gets 'none' or 'read', whatever the seat asks for.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveBin, runCli } from './spawn.mjs';

const tmpFile = (tag) => path.join(os.tmpdir(), `conclave-${tag}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
// lines that are progress chatter, not the reason something failed
const NOISE = /^(connecting\.\.\.|reconnecting\.\.\.|loaded cached credentials\.?|data collection is disabled\.?|\[codex\]|thinking\.\.\.)/i;

// Codex's log lines about the user's own connectors (MCP servers).
// A connector that wants signing in to says nothing about whether Codex is signed in.
const CONNECTOR = /^\S+Z\s+(ERROR|WARN)\s+(rmcp|codex_rmcp\w*|codex_mcp\w*|codex_core::mcp\w*)\b/;

/** The most useful line or two of an app's error output: no colour codes, no progress chatter, no repeats. */
export function cleanError(...texts) {
  for (const t of texts) {
    if (!t || !t.trim()) continue;
    const lines = t.replace(ANSI, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      .map((l) => l.replace(/^(ERROR|Error|error):\s*(Reconnecting\.\.\.\s*\d+\/\d+)?\s*/, (m, a, b) => (b ? '' : m)))
      .filter((l) => l && !NOISE.test(l) && !CONNECTOR.test(l) && !/^(ERROR:\s*)?Reconnecting\.\.\./i.test(l));
    if (!lines.length) continue;
    const uniq = lines.filter((l, i) => lines.indexOf(l) === i);
    const errs = uniq.filter((l) => /error|fail|denied|unauthori|forbidden|invalid|limit|not (found|logged|signed)|please/i.test(l));
    const pick = (errs.length ? errs : uniq).slice(-2).join(' · ');
    return pick.length > 320 ? pick.slice(0, 317) + '…' : pick;
  }
  return '';
}

/** Windows gives a program that crashed an exit code from 0xC0000000 up. Returns that code to show, or null. */
export const crashCode = (code) => (code >= 0xC0000000 && code < 0xD0000000 ? `0x${code.toString(16).toUpperCase()}` : null);

/** Why an app failed, when it is something the chair can put right: 'retired' | 'trust' | 'memory' | 'crash' | 'credits' | 'auth' | 'limit' | null. */
export function failureReason(msg = '', raw = '') {
  // these two come first: their messages mention signing in, which would not help
  if (/no longer supported for Gemini Code Assist|migrate to the Antigravity suite/i.test(raw || msg)) return 'retired';
  if (/not running in a trusted (directory|folder|workspace)|--skip-trust|TRUST_WORKSPACE/i.test(raw || msg)) return 'trust';
  if (/cannot allocate memory|out of memory|not enough memory|ENOMEM/i.test(msg)) return 'memory';
  if (/crashed \(Windows code/.test(msg)) return 'crash';
  // wording from Codex CLI 0.179.0 and Claude Code 2.1.302. Unlike a usage limit, waiting does not clear these
  if (/out of (credits|usage)|credit balance is too low|(credit|spend) limit/i.test(msg)) return 'credits';
  if (/401|unauthori[sz]ed|not logged in|log ?in|sign ?in|auth method|authenticat|credential|api key|missing bearer/i.test(msg)) return 'auth';
  if (/usage limit|rate limit|quota|429|resource.?exhausted|too many requests|limit reached|(hit|reached) your ([\w-]+ ){0,3}limit/i.test(msg)) return 'limit';
  return null;
}

/** Turn an app's error into something a person can act on. `raw` is everything the app printed; `bin` is the program that ran. */
export function explain(p, msg = '', raw = '', bin = '') {
  switch (failureReason(msg, raw)) {
    case 'retired': return `Google no longer accepts personal Google accounts in ${p.app}. Move this seat to Antigravity CLI or another app. (A Google Cloud or Enterprise account still works, with GOOGLE_CLOUD_PROJECT set.)`;
    case 'trust': return `${p.app} does not trust this project folder, so it will not start there. Turn on “Let Gemini CLI trust this folder” (under the project folder at setup, or in Settings during a meeting), or move this seat to another app.`;
    case 'memory': return `${msg} · This computer did not have enough free memory. Close programs you do not need, then try again.`;
    case 'crash': return `${msg} · It stopped before it could answer. That can happen when the computer is short of memory: close programs you do not need, then try again.`;
    // every turn starts the app afresh, so a new sign-in is picked up by the next one
    case 'auth': return `${msg} · ${p.app} is not signed in on this computer: open a terminal, run \`${p.login || p.cmd}\` and sign in, then try again. Conclave Studio does not need a restart.${p.signInNote ? ` ${p.signInNote}` : ''}${bin ? ` (Conclave Studio runs ${bin}.)` : ''}`;
    case 'credits': return `${msg} · The ${p.app} account has run out of credits or reached its spending limit, so every seat on ${p.app} is affected. Add credits or raise the limit, then try again, or switch those seats to another app.`;
    case 'limit': return `${msg} · ${p.app} has hit a usage limit. Try again later, or switch this seat to another app.`;
    default: return msg;
  }
}

// A line added to Claude Code's own instructions so a talk turn reads as a meeting, not a coding task.
const CLAUDE_MEETING = 'In this session you are a participant in a multi-party meeting relayed by an app called Edge Conclave Studio, not a coding assistant. Follow the meeting briefing and instructions in the user message exactly.';
const CLAUDE_TOOLS = { none: '', read: 'Read,Glob,Grep', write: 'Read,Edit,Write,Glob,Grep' };

export const PROVIDERS = {
  claude: {
    id: 'claude', name: 'Claude', app: 'Claude Code', cmd: 'claude', color: '#d97757',
    install: 'npm install -g @anthropic-ai/claude-code   then run: claude   (sign in once)',
    login: 'claude auth login',
    signInNote: 'Being signed in to the Claude desktop app does not count: the command-line app has its own sign-in.',
    // lean = only long-standing flags, used if this version of the app rejects a newer one.
    // --tools keeps each call small: Claude Code's full tool set adds ~30k tokens to every turn.
    args: ({ model, lean, files }) => [
      '-p', '--output-format', 'json',
      ...(lean ? [] : ['--safe-mode', '--strict-mcp-config', '--tools', CLAUDE_TOOLS[files] ?? '']),
      ...(lean || files === 'write' ? [] : ['--append-system-prompt', CLAUDE_MEETING]),
      ...(files === 'write' ? ['--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash', 'WebFetch', 'WebSearch']
        : ['--disallowedTools', 'Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch']),
      ...(model ? ['--model', model] : []),
    ],
    parse(res) {
      const raw = res.stdout.trim();
      try {
        const data = JSON.parse(raw);
        if (data && typeof data === 'object') {
          if (data.is_error || typeof data.result !== 'string' || !data.result.trim()) {
            return { error: typeof data.result === 'string' && data.result.trim() ? data.result.trim() : 'Claude returned no answer' };
          }
          return { text: data.result.trim() };
        }
      } catch { /* older versions may print plain text */ }
      return raw ? { text: raw } : { error: null };
    },
  },
  codex: {
    id: 'codex', name: 'ChatGPT', app: 'Codex', cmd: 'codex', color: '#10a37f',
    install: 'npm install -g @openai/codex   then run: codex   (sign in with ChatGPT once)',
    login: 'codex login',
    // Codex's own log line when its sandbox cannot be set up on a folder (seen on Google Drive for desktop).
    // It then carries on without being able to open or write a single file.
    sandboxFailed: /ERROR codex_core::[\w:]+: error=exec_command failed: [^\n]*(?:helper_\w+_error|sandbox)[^\n]*/i,
    args: ({ model, outFile, lean, files }) => [
      'exec', '--sandbox', files === 'write' ? 'workspace-write' : 'read-only', '--skip-git-repo-check', ...(lean ? [] : ['--color', 'never']),
      '--output-last-message', outFile,
      ...(model ? ['-m', model] : []),
      '-',
    ],
    usesOutFile: true,
    parse(res, outFile) {
      let text = '';
      try { text = fs.readFileSync(outFile, 'utf8').trim(); } catch { /* no file written */ }
      if (!text && res.code === 0) text = res.stdout.trim();
      return text ? { text } : { error: null };
    },
  },
  gemini: {
    id: 'gemini', name: 'Gemini', app: 'Gemini CLI', cmd: 'gemini', color: '#4f8ef7',
    install: 'npm install -g @google/gemini-cli   then run: gemini   (sign in with Google once)',
    // Headless Gemini refuses any tool that needs approval, so talk turns cannot change files;
    // auto_edit lets build turns edit files while shell commands stay refused.
    // Headless Gemini also refuses to start in a folder it has not been told to trust. --skip-trust is for
    // that one run in that one folder: the project folder the chair chose (unless the chair turned it off),
    // or Conclave Studio's own empty work folder.
    args: ({ model, lean, files, trust, noTrustFlag }) => [
      ...(lean ? [] : ['--output-format', 'json']),
      ...(noTrustFlag || (files !== 'none' && trust === false) ? [] : ['--skip-trust']),
      ...(files === 'write' && !lean ? ['--approval-mode', 'auto_edit'] : []),
      ...(model ? ['-m', model] : []),
    ],
    parse(res) {
      // JSON output: {response} on success, {error:{message}} on failure (failures go to stderr)
      for (const out of [res.stdout, res.stderr]) {
        const t = (out || '').trim();
        const start = t.indexOf('{');
        if (start < 0) continue;
        try {
          const data = JSON.parse(t.slice(start));
          if (data && typeof data === 'object' && ('response' in data || 'error' in data)) {
            if (data.error) return { error: String(data.error.message || data.error.type || 'Gemini failed') };
            if (typeof data.response === 'string' && data.response.trim()) return { text: data.response.trim() };
            return { error: 'Gemini returned no answer' };
          }
        } catch { /* not JSON: plain text output from an older version */ }
      }
      const text = (res.stdout || '').split(/\r?\n/).filter((l) => !NOISE.test(l.trim())).join('\n').trim();
      return text ? { text } : { error: null };
    },
  },
  agy: {
    id: 'agy', name: 'Antigravity', app: 'Antigravity CLI', cmd: 'agy', color: '#7b61ff',
    install: 'install Google\'s Antigravity CLI (the agy command)   then run: agy   (sign in with Google once)',
    // Talk only. agy's deny rules win over its allow rules, so its file writes cannot be fenced to
    // the project folder; until they can, an agy seat never builds. Headless agy auto-denies shell
    // commands; the per-session settings below (never saved) also deny writes, URL fetches and MCP
    // tools, and with no project folder, reading files.
    canBuild: false,
    // -p takes the prompt as an argument (command-line length limits), so the prompt goes in on
    // stdin as one stream-json message instead; stream-json input requires stream-json output.
    input: (prompt) => JSON.stringify({ event: 'user', message: { role: 'user', content: prompt } }) + '\n',
    args: ({ model, files }) => [
      '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--settings', JSON.stringify({ permissions: { deny: ['write_file(*)', 'command(*)', 'read_url(*)', 'mcp(*)', ...(files === 'none' ? ['read_file(*)'] : [])] } }),
      ...(model ? ['--model', model] : []),
    ],
    parse(res) {
      // one JSON event per line; the last {"event":"result"} carries {status, response, error}
      const lines = (res.stdout || '').split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
      for (const line of lines.reverse()) {
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev?.event !== 'result' || !ev.result) continue;
        const r = ev.result;
        if (r.status !== 'SUCCESS') return { error: String(r.error || 'Antigravity failed') };
        if (typeof r.response === 'string' && r.response.trim()) return { text: r.response.trim() };
        return { error: r.denied_actions?.length ? 'Antigravity stopped: it tried a tool a meeting seat may not use' : 'Antigravity returned no answer' };
      }
      return { error: null };
    },
  },
  demo: {
    id: 'demo', name: 'Demo', app: 'Built-in demo (no AI)', cmd: null, color: '#9a8cff',
    install: 'Nothing to install. Answers are canned, for trying out the room.',
  },
};

const LEAN = {}; // providers whose installed version rejected an optional flag
const NO_TRUST_FLAG = {}; // providers whose installed version has no --skip-trust, and so no folder trust either
const UNKNOWN_FLAG = /unknown (option|argument)|unexpected argument|unrecognized (option|argument)/i;

export const providerList = () => Object.values(PROVIDERS);
/** Can seats on this app create and edit files in the project folder? */
export const canBuild = (id) => PROVIDERS[id]?.canBuild !== false;

function resolveFor(id, cfg = {}) {
  const p = PROVIDERS[id];
  if (!p || !p.cmd) return null;
  return resolveBin(p.cmd, cfg.bin);
}

/** Is each app installed? Runs `<app> --version` (fast, needs no sign-in). */
export async function checkProviders(config = {}) {
  const out = {};
  await Promise.all(providerList().map(async (p) => {
    if (!p.cmd) { out[p.id] = { ok: true, version: 'built in' }; return; }
    const bin = resolveFor(p.id, config.providers?.[p.id]);
    if (!bin) { out[p.id] = { ok: false, error: `${p.app} was not found. Install: ${p.install}` }; return; }
    const r = await runCli({ bin, args: ['--version'], timeoutMs: 30000 });
    out[p.id] = r.code === 0
      ? { ok: true, bin, version: cleanError(r.stdout, r.stderr).split(' · ')[0] }
      : { ok: false, bin, error: `${p.app} did not start (${r.timedOut ? 'timed out' : 'exit ' + r.code}): ${cleanError(r.stderr, r.stdout)}` };
  }));
  return out;
}

/**
 * Ask one provider one prompt.
 * Resolves {ok, text} or {ok:false, error, kind}; kind is 'missing' | 'timeout' | 'cancelled' | 'sandbox' | 'failed',
 * and a failure the chair can put right also has a `reason` (see failureReason). With `sandboxStop`, an app
 * whose sandbox cannot use the folder is stopped at its first error (kind 'sandbox').
 */
export async function ask({ provider, prompt, model, cwd, timeoutMs, signal, config = {}, demo, files = 'none', trust = true, sandboxStop = false }) {
  if (provider === 'demo') return demo ? demo(prompt, signal) : { ok: true, text: 'Demo seat here. [[PASS]]' };
  const p = PROVIDERS[provider];
  if (!p) return { ok: false, kind: 'failed', error: `Unknown provider "${provider}"` };
  const pcfg = config.providers?.[provider] || {};
  const bin = resolveFor(provider, pcfg);
  if (!bin) return { ok: false, kind: 'missing', error: `${p.app} was not found on this computer. Install: ${p.install}. If you have just installed it, close Conclave Studio's window and start it again so it can find it.` };
  if (files === 'write' && p.canBuild === false) files = 'read';
  const outFile = p.usesOutFile ? tmpFile(provider) : null;
  fs.mkdirSync(cwd, { recursive: true });
  const argsFor = (lean) => [...p.args({ model: model || pcfg.model, outFile, lean, files, trust, noTrustFlag: !!NO_TRUST_FLAG[provider] }), ...(pcfg.extraArgs || [])];
  const run = (lean) => runCli({ bin, args: argsFor(lean), input: p.input ? p.input(prompt) : prompt, cwd, timeoutMs, signal, stopOn: sandboxStop ? p.sandboxFailed : null });
  let lean = !!LEAN[provider];
  let res = await run(lean);
  // too old for --skip-trust: leave out that flag alone, so build turns keep their edit mode
  if (res.code !== 0 && !NO_TRUST_FLAG[provider] && UNKNOWN_FLAG.test(res.stderr + res.stdout) && /skip-?trust/i.test(res.stderr + res.stdout)) { NO_TRUST_FLAG[provider] = true; res = await run(lean); }
  if (res.code !== 0 && !lean && !res.cancelled && !res.timedOut && UNKNOWN_FLAG.test(res.stderr + res.stdout)) { LEAN[provider] = lean = true; res = await run(true); }
  try {
    const base = { ms: res.ms, args: argsFor(lean).filter((a) => a !== CLAUDE_MEETING), code: res.code };
    if (res.cancelled) return { ...base, ok: false, kind: 'cancelled', error: 'Cancelled by the chair' };
    if (res.stoppedOn) {
      const why = (/(helper_\w+_error: [^"\\]+)/i.exec(res.stoppedOn) || [])[1] || cleanError(res.stoppedOn);
      return { ...base, ok: false, kind: 'sandbox', error: `${p.app} cannot use the folder ${cwd}: its sandbox failed there (${why.trim()})` };
    }
    if (res.timedOut) return { ...base, ok: false, kind: 'timeout', error: `${p.app} did not answer within ${Math.round(timeoutMs / 1000)}s and was stopped` };
    if (res.notFound) return { ...base, ok: false, kind: 'missing', error: `${p.app} could not be started: ${cleanError(res.stderr)}` };
    const parsed = p.parse(res, outFile);
    if (res.code !== 0 || !parsed.text) {
      // Codex repeats the whole prompt in its error output: what the meeting said is not why the app failed
      const own = (s) => (prompt.trim() ? s.split(prompt.trim()).join('') : s);
      const why = parsed.error || cleanError(own(res.stderr), own(res.stdout)) || 'no answer', crash = crashCode(res.code);
      const msg = crash ? `${p.app} crashed (Windows code ${crash})${/memory/i.test(why) ? `: ${why}` : ''}` : `${p.app} failed (exit ${res.code}): ${why}`;
      const raw = `${why}\n${own(res.stderr)}`;
      return { ...base, ok: false, kind: 'failed', reason: failureReason(msg, raw), error: explain(p, msg, raw, bin) };
    }
    return { ...base, ok: true, text: parsed.text };
  } finally {
    if (outFile) fs.rm(outFile, { force: true }, () => {});
  }
}

/** A tiny real prompt, to check an app is signed in and answering. Costs a few tokens. */
export async function testProvider(provider, config = {}) {
  const r = await ask({ provider, prompt: 'This is a connection test from Edge Conclave Studio. Reply with exactly the word OK and nothing else.', cwd: path.join(os.tmpdir(), 'conclave-work', provider), timeoutMs: 120000, config });
  return r.ok ? { ok: true, ms: r.ms, reply: r.text.slice(0, 80) } : { ok: false, ms: r.ms, kind: r.kind, reason: r.reason || null, error: r.error };
}

/**
 * Can this app really work in this folder? Through the app's own sandbox, it reads one small file with a random
 * word in it and, for apps that build, writes another. Both files are removed afterwards.
 * Resolves {ok, read, write, ms, kind, reason, error}: `ok` means the app answered; `write` is null when not asked for.
 */
export async function probeFolder(provider, dir, { write = false, trust = true, config = {}, timeoutMs = 120000 } = {}) {
  write = write && canBuild(provider);
  const id = crypto.randomBytes(3).toString('hex'), word = crypto.randomBytes(4).toString('hex');
  const given = path.join(dir, `conclave-check-${id}.txt`), made = path.join(dir, `conclave-check-${id}-reply.txt`);
  const tidy = () => { for (const f of [given, made]) try { fs.rmSync(f, { force: true }); } catch { /* a cloud drive can hold it a moment; it is a few bytes */ } };
  // a full disk creates the file and then fails to fill it, so it is cleared away here too
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(given, `${word}\n`); } catch (e) { tidy(); return { ok: false, read: false, write: write ? false : null, kind: 'folder', error: `Conclave Studio cannot write in ${dir} (${e.code || e.message}). Choose another folder.` }; }
  const has = (file) => { try { return fs.readFileSync(file, 'utf8').includes(word); } catch { return false; } };
  try {
    const r = await ask({
      provider, config, cwd: dir, timeoutMs, files: write ? 'write' : 'read', trust, sandboxStop: true,
      prompt: `This is a folder check from Edge Conclave Studio. Open the file ${path.basename(given)} in the current folder: it holds one word.${write ? ` Create a new file named ${path.basename(made)} in the current folder containing exactly that word.` : ''} Then reply with only the word. If you cannot open the file, reply with only: cannot`,
    });
    let wrote = write ? has(made) : null;
    for (let i = 0; write && r.ok && !wrote && i < 10; i++) { await new Promise((res) => setTimeout(res, 200)); wrote = has(made); }
    return { ok: r.ok, read: !!r.ok && r.text.includes(word), write: wrote, ms: r.ms, kind: r.kind || null, reason: r.reason || null, error: r.error || null };
  } finally { tidy(); }
}
