// Stand-in for the claude, codex, gemini and agy command-line apps, for tests. FAKE_KIND picks which.
// Reads the prompt on stdin and answers in that app's output format (Gemini as JSON when asked for it;
// agy reads one stream-json message and answers with stream-json events, as Antigravity CLI 1.5 does).
//   HANGTEST in the chair's last line -> Gemini never answers (tests the time limit)
//   FAILTEST in the chair's last line -> Codex exits 1 with a usage-limit error (tests error + Retry)
//   AUTHTEST in the chair's last line -> each app fails the way it does when it is not signed in
//   CONNECTORTEST in the chair's last line -> Codex exits 1 after repeating the prompt and logging a connector's sign-in error
//   MEMORYTEST in the chair's last line -> the app fails the way Antigravity CLI does when the PC is out of memory
//   SPENTTEST in the chair's last line -> Codex is out of credits, and Claude Code is at its session limit
//   LONGTEST in the chair's last line -> a long reply (tests facilitator summaries)
//   SLOWTEST in the chair's last line -> every app takes 4 seconds (tests Stop)
//   EDITTEST <title> in work assigned to one seat -> the same piece with two changes, and only one of them listed
//   DELIVERTEST <title> in work assigned to one seat -> the piece, in full; HANGTEST there hangs Gemini
// FAKE_FAIL_KIND=<kind> makes that app fail every turn (tests seats that sit out); FAKE_LEAN=1 makes
// every app reject newer flags (tests the fallback to long-standing ones).
// FAKE_STATE=<folder> sets an app's state while tests run, by the files in that folder:
//   <kind>.signedout   the app answers every call the way it does when nobody has signed in
//   <kind>.spent       the same failures as SPENTTEST, on every call
//   <kind>.retired     Gemini CLI refuses a personal account, as Google now does
//   <kind>.badsandbox  holds part of a path: in a folder with that path, Codex's sandbox fails and Codex carries
//                      on regardless, as it does on Google Drive for desktop; the others say they cannot open files
//   gemini.trust       Gemini CLI refuses a folder it was not told to trust
//   gemini.old         this Gemini CLI has no --skip-trust
import fs from 'node:fs';
import path from 'node:path';

const kind = process.env.FAKE_KIND || 'claude';
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log(`9.9.9 (fake ${kind})`); process.exit(0); }
const NEW_FLAGS = ['--safe-mode', '--tools', '--output-format=json', '--color'];
if (process.env.FAKE_LEAN && (args.some((a) => NEW_FLAGS.includes(a)) || (kind === 'gemini' && args.includes('--output-format')))) {
  console.error(kind === 'codex' ? "error: unexpected argument '--color' found" : kind === 'gemini' ? 'Unknown argument: output-format' : "error: unknown option '--safe-mode'");
  process.exit(2);
}
const state = (what) => { try { return process.env.FAKE_STATE ? fs.readFileSync(path.join(process.env.FAKE_STATE, `${kind}.${what}`), 'utf8').trim() || 'yes' : null; } catch { return null; } };
if (state('old') && args.includes('--skip-trust')) { console.error('Unknown arguments: skip-trust, skipTrust'); process.exit(1); }
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', async () => {
  let prompt = Buffer.concat(chunks).toString('utf8');
  if (kind === 'agy') {
    // agy rejects stream-json input that is not {"event":"user","message":{"role":"user","content":...}}
    const msg = (() => { try { return JSON.parse(prompt.trim().split('\n')[0]); } catch { return null; } })();
    const bad = !args.includes('--input-format') || !args.includes('stream-json') ? 'stream-json input expected'
      : !msg ? 'failed to decode stream input' : msg.event !== 'user' ? 'stream input message is missing the "event" field'
      : typeof msg.message?.content !== 'string' || !msg.message.content ? 'stream input "user" message has no content' : null;
    if (bad) { process.stdout.write(JSON.stringify({ event: 'result', result: { status: 'ERROR', response: '', error: bad } }) + '\n'); console.error(`error: ${bad}`); process.exit(1); }
    prompt = msg.message.content;
  }
  if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ pid: process.pid, kind, args, cwd: process.cwd(), prompt }) + '\n');
  if (state('signedout')) {
    if (kind === 'claude') { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' })); process.exit(1); }
    console.error('ERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header'); process.exit(1);
  }
  if (state('retired')) { console.error('This client is no longer supported for Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity suite of products: https://antigravity.google/authentication'); process.exit(1); }
  if (state('trust') && !args.includes('--skip-trust')) { console.error('Gemini CLI is not running in a trusted directory. To proceed, either use `--skip-trust`, set the `GEMINI_CLI_TRUST_WORKSPACE=true` environment variable, or trust this directory in interactive mode.'); process.exit(55); }
  const badFolder = state('badsandbox') && process.cwd().includes(state('badsandbox'));
  if (badFolder && kind === 'codex') {
    process.stderr.write('codex\nI’ll read the file.\nexec\n"powershell.exe" -Command "Get-Content" in X:\\folder\n exited -1 in 0ms:\nFailed to create unified exec process: helper_unknown_error: setup refresh had errors\n');
    process.stderr.write('2026-12-21T00:21:02.393976Z ERROR codex_core::tools::router: error=exec_command failed: CreateProcess { message: "Rejected(\\"Failed to create unified exec process: helper_unknown_error: setup refresh had errors\\")" }\n');
    setInterval(() => {}, 1000); return; // the real one tries for minutes more
  }
  const name = (prompt.match(/- Your name: (.+)/) || [])[1] || kind;
  const turn = prompt.split('## Your turn now')[1] || prompt.slice(-600);
  const lastChair = [...prompt.matchAll(/— [^\n:]+Chair\): ([^\n]+)/g)].at(-1)?.[1] || '';
  const json = kind === 'gemini' && args.includes('--output-format');
  if ((/HANGTEST/.test(lastChair) || /HANGTEST/.test(turn)) && kind === 'gemini') { setInterval(() => {}, 1000); return; }
  if (/SLOWTEST/.test(lastChair)) await new Promise((r) => setTimeout(r, 4000));
  if (/FAILTEST/.test(lastChair) && kind === 'codex') { console.error('Error: usage limit reached for your plan'); process.exit(1); }
  if (process.env.FAKE_FAIL_KIND === kind && !/called the meeting to order/.test(turn)) { console.error('ERROR: stream disconnected before completion'); process.exit(1); }
  if (/CONNECTORTEST/.test(lastChair) && kind === 'codex') {
    // Codex repeats the prompt, then logs trouble with the user's own connectors (log line captured on 21 December 2026)
    process.stderr.write(`OpenAI Codex v0.163.0\n--------\nuser\n${prompt.trim()}\n2026-12-21T18:34:21.642845Z ERROR rmcp::transport::worker: worker quit with fatal: Transport channel closed, when AuthRequired(AuthRequiredError { www_authenticate_header: "Bearer realm=\\"OAuth\\", error=\\"invalid_token\\"" })\n`);
    process.exit(1);
  }
  if (/MEMORYTEST/.test(lastChair)) { console.error('fatal error: runtime: cannot allocate memory'); process.exit(2); }
  if (/SPENTTEST/.test(lastChair) || state('spent')) {
    // captured from Codex CLI 0.179.0 and Claude Code 2.1.302 on 22 December 2026
    if (kind === 'claude') process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: "You've hit your session limit · resets 8:40pm (America/Denver)" }));
    else console.error('ERROR: Your workspace is out of credits. Ask your workspace owner to refill in order to continue.');
    process.exit(1);
  }
  if (/AUTHTEST/.test(lastChair)) {
    // captured from the real apps when they are not signed in
    if (kind === 'claude') { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: 'Invalid API key · Please run /login' })); process.exit(1); }
    if (kind === 'codex') { process.stderr.write('connecting... 3/5\nERROR: Reconnecting... 4/5\nERROR: Reconnecting... 5/5\nERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header\nERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header\n'); process.exit(1); }
    process.stderr.write(JSON.stringify({ session_id: 'x', error: { type: 'Error', message: 'Please set an Auth method in your settings.json or specify one of the following environment variables before running: GEMINI_API_KEY', code: 41 } }, null, 2));
    process.exit(41);
  }
  const build = args.includes('acceptEdits') || args.includes('workspace-write') || args.includes('auto_edit');
  let text;
  const given = /Open the file (conclave-check-\w+\.txt)/.exec(prompt), wanted = /Create a new file named (conclave-check-[\w-]+\.txt)/.exec(prompt);
  if (given) {
    try { text = badFolder ? 'cannot' : fs.readFileSync(given[1], 'utf8').trim(); } catch { text = 'cannot'; }
    if (wanted && build && !badFolder) fs.writeFileSync(wanted[1], text);
  }
  else if (/EDITTEST/.test(turn)) {
    const title = /EDITTEST ([^\n]+)/.exec(turn)[1].trim();
    text = `[[ASSET: ${title}]]\n# ${title}\n\n${Array.from({ length: 120 }, (_, i) => (i === 7 ? 'drum 7' : i === 50 ? 'silence 50' : `beat ${i}`)).join('. ')}.\n\n## Changes\n- beat 7 is now drum 7`;
  }
  else if (/DELIVERTEST/.test(turn)) {
    const title = /DELIVERTEST ([^\n]+)/.exec(turn)[1].trim();
    text = `# ${title}\n\n${Array.from({ length: 120 }, (_, i) => `beat ${i}`).join('. ')}. [[ASSET: ${title}]]`;
  }
  else if (/## 🗳 BALLOT/.test(prompt)) text = /SPLIT/.test(prompt) ? `${name} votes by conscience. [[VOTE: ${(name.length % 2) + 1}]]` : `${name} backs the first option on balance. [[VOTE: 1]]`;
  else if (/write your pickup note/i.test(prompt)) text = `Pickup: ${name} owes the outline; next question is the deadline.`;
  else if (/summary request/.test(prompt)) text = '- Point one\n- Point two\nAsks the group: pick a direction.';
  else if (/called the meeting to order/.test(turn)) text = `${name}, present.`;
  else if (/LONGTEST/.test(lastChair) && !/## Your job as FACILITATOR/.test(prompt)) text = `${name}'s full read: ` + 'word '.repeat(220) + '[[ASSET: Long read]]';
  else if (/LOOPTEST/.test(prompt) && process.env.FAKE_LOOP_TO) text = `As I said before, @${kind === 'claude' ? 'ChatGPT' : 'Claude'} should weigh in.`;
  else {
    text = `${name} (${kind}) here: my take on "${lastChair.slice(0, 50)}". [[PROPOSE: idea from ${name}]]`;
    if (/Facilitator: end your reply/.test(turn)) text += `\n[[BOARD: Item 1 open. Positions noted by ${name}.]]`;
    if (/Facilitator: end your reply/.test(turn) && /Keep the outside world informed/.test(prompt)) text += ' [[STATUS: Core loop playable, ants forage]] [[PROGRESS: 40]] [[NEXT]] [[NEXT]]';
    if (build && /Turn: build|BUILDTEST/.test(prompt)) { const f = `${name.replace(/\W+/g, '_')}.txt`; fs.writeFileSync(f, `built by ${name} via ${kind}\n`); text += ` Built ${f}. [[ASSET: ${f}]]`; }
    if (/MOTIONTEST/.test(lastChair)) text += ' [[MOTION: Adopt plan A]]';
  }
  if (kind === 'claude') process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: text, session_id: 'x' }));
  else if (kind === 'codex') {
    const i = args.indexOf('--output-last-message');
    process.stderr.write('[codex] thinking...\n');
    if (i >= 0) fs.writeFileSync(args[i + 1], text);
    process.stdout.write('codex progress noise\n');
  } else if (kind === 'agy') {
    const conversation_id = 'x';
    process.stdout.write(JSON.stringify({ event: 'init', conversation_id, init: { cwd: process.cwd(), tools: [], permission_mode: 'request-review' } }) + '\n');
    process.stdout.write(JSON.stringify({ event: 'step_update', step_update: { conversation_id, step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: text.slice(0, 20) } }) + '\n');
    process.stdout.write(JSON.stringify({ event: 'result', result: { conversation_id, status: 'SUCCESS', response: text + '\n', num_turns: 1 } }) + '\n');
  } else if (json) process.stdout.write(JSON.stringify({ session_id: 'x', response: text, stats: {} }, null, 2));
  else process.stdout.write(`Loaded cached credentials.\n${text}\n`);
  process.exit(0);
});
