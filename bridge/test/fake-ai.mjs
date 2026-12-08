// Stand-in for the claude, codex, gemini and agy command-line apps, for tests. FAKE_KIND picks which.
// Reads the prompt on stdin and answers in that app's output format (Gemini as JSON when asked for it;
// agy reads one stream-json message and answers with stream-json events, as Antigravity CLI 1.5 does).
//   HANGTEST in the chair's last line -> Gemini never answers (tests the time limit)
//   FAILTEST in the chair's last line -> Codex exits 1 with a usage-limit error (tests error + Retry)
//   AUTHTEST in the chair's last line -> each app fails the way it does when it is not signed in
//   LONGTEST in the chair's last line -> a long reply (tests facilitator summaries)
//   SLOWTEST in the chair's last line -> every app takes 4 seconds (tests Stop)
// FAKE_FAIL_KIND=<kind> makes that app fail every turn (tests seats that sit out); FAKE_LEAN=1 makes
// every app reject newer flags (tests the fallback to long-standing ones).
import fs from 'node:fs';

const kind = process.env.FAKE_KIND || 'claude';
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log(`9.9.9 (fake ${kind})`); process.exit(0); }
const NEW_FLAGS = ['--safe-mode', '--tools', '--output-format=json', '--color'];
if (process.env.FAKE_LEAN && (args.some((a) => NEW_FLAGS.includes(a)) || (kind === 'gemini' && args.includes('--output-format')))) {
  console.error(kind === 'codex' ? "error: unexpected argument '--color' found" : kind === 'gemini' ? 'Unknown argument: output-format' : "error: unknown option '--safe-mode'");
  process.exit(2);
}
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
  if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ kind, args, cwd: process.cwd(), prompt }) + '\n');
  const name = (prompt.match(/- Your name: (.+)/) || [])[1] || kind;
  const turn = prompt.split('## Your turn now')[1] || prompt.slice(-600);
  const lastChair = [...prompt.matchAll(/— [^\n:]+Chair\): ([^\n]+)/g)].at(-1)?.[1] || '';
  const json = kind === 'gemini' && args.includes('--output-format');
  if (/HANGTEST/.test(lastChair) && kind === 'gemini') { setInterval(() => {}, 1000); return; }
  if (/SLOWTEST/.test(lastChair)) await new Promise((r) => setTimeout(r, 4000));
  if (/FAILTEST/.test(lastChair) && kind === 'codex') { console.error('Error: usage limit reached for your plan'); process.exit(1); }
  if (process.env.FAKE_FAIL_KIND === kind && !/called the meeting to order/.test(turn)) { console.error('ERROR: stream disconnected before completion'); process.exit(1); }
  if (/AUTHTEST/.test(lastChair)) {
    // captured from the real apps when they are not signed in
    if (kind === 'claude') { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: 'Invalid API key · Please run /login' })); process.exit(1); }
    if (kind === 'codex') { process.stderr.write('connecting... 3/5\nERROR: Reconnecting... 4/5\nERROR: Reconnecting... 5/5\nERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header\nERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header\n'); process.exit(1); }
    process.stderr.write(JSON.stringify({ session_id: 'x', error: { type: 'Error', message: 'Please set an Auth method in your settings.json or specify one of the following environment variables before running: GEMINI_API_KEY', code: 41 } }, null, 2));
    process.exit(41);
  }
  const build = args.includes('acceptEdits') || args.includes('workspace-write') || args.includes('auto_edit');
  let text;
  if (/## 🗳 BALLOT/.test(prompt)) text = /SPLIT/.test(prompt) ? `${name} votes by conscience. [[VOTE: ${(name.length % 2) + 1}]]` : `${name} backs the first option on balance. [[VOTE: 1]]`;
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
