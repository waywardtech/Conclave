// Stand-in for the claude, codex and gemini command-line apps, for tests. FAKE_KIND picks which.
// Reads the prompt on stdin and answers in that app's output format.
//   HANGTEST in the prompt -> never answers (tests the time limit)
//   FAILTEST in the prompt -> exits 1 with an error (tests error + Retry)
//   LONGTEST in the prompt -> a long reply (tests facilitator summaries)
import fs from 'node:fs';

const kind = process.env.FAKE_KIND || 'claude';
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log(`9.9.9 (fake ${kind})`); process.exit(0); }
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  const prompt = Buffer.concat(chunks).toString('utf8');
  if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ kind, args, cwd: process.cwd(), prompt }) + '\n');
  const name = (prompt.match(/- Your name: (.+)/) || [])[1] || kind;
  const turn = prompt.split('## Your turn now')[1] || prompt.slice(-600);
  const lastChair = [...prompt.matchAll(/— [^\n:]+Chair\): ([^\n]+)/g)].at(-1)?.[1] || '';
  let text;
  if (/HANGTEST/.test(lastChair) && kind === 'gemini') { setInterval(() => {}, 1000); return; }
  if (/FAILTEST/.test(lastChair) && kind === 'codex') { console.error('Error: usage limit reached for your plan'); process.exit(1); }
  const build = args.includes('acceptEdits') || args.includes('workspace-write') || args.includes('auto_edit');
  if (/## 🗳 BALLOT/.test(prompt)) text = /SPLIT/.test(prompt) ? `${name} votes by conscience. [[VOTE: ${(name.length % 2) + 1}]]` : `${name} backs the first option on balance. [[VOTE: 1]]`;
  else if (/write your pickup note/i.test(prompt)) text = `Pickup: ${name} owes the outline; next question is the deadline.`;
  else if (/summary request/.test(prompt)) text = '- Point one\n- Point two\nAsks the group: pick a direction.';
  else if (/called the meeting to order/.test(turn)) text = `${name}, present.`;
  else if (/LONGTEST/.test(lastChair) && !/## Your job as FACILITATOR/.test(prompt)) text = `${name}'s full read: ` + 'word '.repeat(220) + '[[ASSET: Long read]]';
  else if (/LOOPTEST/.test(prompt) && process.env.FAKE_LOOP_TO) text = `As I said before, @${kind === 'claude' ? 'ChatGPT' : 'Claude'} should weigh in.`;
  else {
    text = `${name} (${kind}) here: my take on "${lastChair.slice(0, 50)}". [[PROPOSE: idea from ${name}]]`;
    if (/Facilitator: end your reply/.test(turn)) text += `\n[[BOARD: Item 1 open. Positions noted by ${name}.]]`;
    if (/Facilitator: end your reply/.test(turn) && /Keep the outside world informed/.test(prompt)) text += ' [[STATUS: Core loop playable, ants forage]] [[PROGRESS: 40]] [[NEXT]]';
    if (build && /Turn: build|BUILDTEST/.test(prompt)) { const f = `${name.replace(/\W+/g, '_')}.txt`; fs.writeFileSync(f, `built by ${name} via ${kind}\n`); text += ` Built ${f}. [[ASSET: ${f}]]`; }
    if (/MOTIONTEST/.test(lastChair)) text += ' [[MOTION: Adopt plan A]]';
  }
  if (kind === 'claude') process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: text, session_id: 'x' }));
  else if (kind === 'codex') {
    const i = args.indexOf('--output-last-message');
    process.stderr.write('[codex] thinking...\n');
    if (i >= 0) fs.writeFileSync(args[i + 1], text);
    process.stdout.write('codex progress noise\n');
  } else process.stdout.write(`Loaded cached credentials.\n${text}\n`);
  process.exit(0);
});
