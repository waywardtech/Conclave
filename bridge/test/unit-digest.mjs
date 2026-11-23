// Prompt size guardrails: a runaway whiteboard and very long messages must not blow up the digest,
// and the newest message must always survive trimming.
import { buildDigest } from '../../lib/protocol.js';
const fails = [];
const check = (l, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${l}${d ? ' · ' + d : ''}`); if (!ok) fails.push(l); };
const seats = [{ id: 's1', name: 'Ada', role: 'Editor', cursor: 0, turns: 3 }, { id: 's2', name: 'Bo', role: 'Reader', cursor: 0, turns: 3 }];
const long = (tag, n) => `${tag} ` + 'lorem ipsum dolor sit amet '.repeat(n);
const transcript = [];
for (let i = 0; i < 60; i++) transcript.push({ id: 'x' + i, from: i % 2 ? 's2' : 'chair', kind: 'msg', text: long(`MSG${i}`, 40), attachments: [] });
transcript.push({ id: 'huge', from: 's2', kind: 'msg', text: long('HUGE', 2000), attachments: [] });
transcript.push({ id: 'last', from: 'chair', kind: 'msg', text: 'NEWEST: what is the single next step?', attachments: [] });
const M = { title: 'T', styleId: 'roundtable', chair: { name: 'Dan', title: 'Chair' }, seats, transcript, settings: { maxWords: 80 }, board: long('BOARD', 3000) };
const { text } = buildDigest(M, seats[0], 'floor');
console.log('digest chars:', text.length);
check('the whole prompt stays under 24,000 characters', text.length <= 24000, `${text.length}`);
check('the newest message survives trimming', text.includes('NEWEST: what is the single next step?'));
check('the whiteboard is capped', (text.match(/BOARD/g) || []).length === 1 && text.indexOf('➤') - text.indexOf('BOARD') < 30000 && !text.includes('lorem ipsum dolor sit amet '.repeat(200) + 'lorem ipsum dolor sit amet '.repeat(200)), '');
check('an oversized message is trimmed with a note', /trimmed/.test(text));
check('the instruction line is still present at the end', /Reply as Ada \(Editor\) only/.test(text.slice(-400)));
console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'ALL PASS');
process.exit(fails.length ? 1 : 0);
