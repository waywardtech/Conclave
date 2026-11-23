// The AI apps Conclave can seat. Each provider turns one prompt into one answer by running the
// app's official command-line program, signed in with your own subscription. No API keys, no browser.
//
// Every provider runs read-only: file-editing and shell tools are turned off, and each seat runs
// in its own empty work folder so it cannot read your projects.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveBin, runCli } from './spawn.mjs';

const tmpFile = (tag) => path.join(os.tmpdir(), `conclave-${tag}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
const firstLine = (s = '') => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join(' ').slice(0, 400);

export const PROVIDERS = {
  claude: {
    id: 'claude', name: 'Claude', app: 'Claude Code', cmd: 'claude', color: '#d97757',
    install: 'npm install -g @anthropic-ai/claude-code   then run: claude   (sign in once)',
    // lean = only long-standing flags, used if this version of the app rejects a newer one
    // build = may create and edit files in its working directory (the project folder); never shell
    args: ({ model, lean, build }) => [
      '-p', '--output-format', 'json',
      ...(lean ? [] : ['--safe-mode', '--strict-mcp-config']),
      ...(build ? ['--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash', 'WebFetch', 'WebSearch']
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
    args: ({ model, outFile, lean, build }) => [
      'exec', '--sandbox', build ? 'workspace-write' : 'read-only', '--skip-git-repo-check', ...(lean ? [] : ['--color', 'never']),
      '--output-last-message', outFile,
      ...(model ? ['-m', model] : []),
      '-',
    ],
    usesOutFile: true,
    parse(res, outFile) {
      let text = '';
      try { text = fs.readFileSync(outFile, 'utf8').trim(); } catch { /* no file written */ }
      if (!text) text = res.stdout.trim();
      return text ? { text } : { error: null };
    },
  },
  gemini: {
    id: 'gemini', name: 'Gemini', app: 'Gemini CLI', cmd: 'gemini', color: '#4f8ef7',
    install: 'npm install -g @google/gemini-cli   then run: gemini   (sign in with Google once)',
    args: ({ model, lean, build }) => [...(build && !lean ? ['--approval-mode', 'auto_edit'] : []), ...(model ? ['-m', model] : [])],
    parse(res) {
      const text = res.stdout
        .split(/\r?\n/)
        .filter((l) => !/^(Loaded cached credentials\.?|Data collection is disabled\.?)$/i.test(l.trim()))
        .join('\n').trim();
      return text ? { text } : { error: null };
    },
  },
  demo: {
    id: 'demo', name: 'Demo', app: 'Built-in demo (no AI)', cmd: null, color: '#9a8cff',
    install: 'Nothing to install. Answers are canned, for trying out the room.',
  },
};

const LEAN = {}; // providers whose installed version rejected an optional flag
const UNKNOWN_FLAG = /unknown (option|argument)|unexpected argument|unrecognized (option|argument)/i;

export const providerList = () => Object.values(PROVIDERS);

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
      ? { ok: true, bin, version: firstLine(r.stdout || r.stderr) }
      : { ok: false, bin, error: `${p.app} did not start (${r.timedOut ? 'timed out' : 'exit ' + r.code}): ${firstLine(r.stderr || r.stdout)}` };
  }));
  return out;
}

/**
 * Ask one provider one prompt.
 * Resolves {ok, text} or {ok:false, error, kind}; kind is 'missing' | 'timeout' | 'cancelled' | 'failed'.
 */
export async function ask({ provider, prompt, model, cwd, timeoutMs, signal, config = {}, demo, build = false }) {
  if (provider === 'demo') return demo ? demo(prompt, signal) : { ok: true, text: 'Demo seat here. [[PASS]]' };
  const p = PROVIDERS[provider];
  if (!p) return { ok: false, kind: 'failed', error: `Unknown provider "${provider}"` };
  const pcfg = config.providers?.[provider] || {};
  const bin = resolveFor(provider, pcfg);
  if (!bin) return { ok: false, kind: 'missing', error: `${p.app} was not found on this computer. Install: ${p.install}` };
  const outFile = p.usesOutFile ? tmpFile(provider) : null;
  fs.mkdirSync(cwd, { recursive: true });
  const run = (lean) => runCli({ bin, args: [...p.args({ model: model || pcfg.model, outFile, lean, build }), ...(pcfg.extraArgs || [])], input: prompt, cwd, timeoutMs, signal });
  let res = await run(!!LEAN[provider]);
  if (res.code !== 0 && !LEAN[provider] && UNKNOWN_FLAG.test(res.stderr + res.stdout)) { LEAN[provider] = true; res = await run(true); }
  try {
    if (res.cancelled) return { ok: false, kind: 'cancelled', error: 'Cancelled by the chair', ms: res.ms };
    if (res.timedOut) return { ok: false, kind: 'timeout', error: `${p.app} did not answer within ${Math.round(timeoutMs / 1000)}s and was stopped`, ms: res.ms };
    if (res.notFound) return { ok: false, kind: 'missing', error: `${p.app} could not be started: ${firstLine(res.stderr)}`, ms: res.ms };
    const parsed = p.parse(res, outFile);
    if (res.code !== 0 || !parsed.text) {
      const why = parsed.error || firstLine(res.stderr) || firstLine(res.stdout) || 'no answer';
      return { ok: false, kind: 'failed', error: `${p.app} failed (exit ${res.code}): ${why}`, ms: res.ms };
    }
    return { ok: true, text: parsed.text, ms: res.ms };
  } finally {
    if (outFile) fs.rm(outFile, { force: true }, () => {});
  }
}
