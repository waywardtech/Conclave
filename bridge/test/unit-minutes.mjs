// Rebuild from the real Touchfire minutes and pickups, and check the transcript comes back.
import fs from 'node:fs';
import { parseMinutes, meetingFromMinutes, transcriptMarkdown } from '../../lib/minutes.js';
const dir = (process.env.CONCLAVE_SAMPLES || './samples').replace(/\/?$/, '/'); // folder with sample minutes + pickups; tests skip when absent
if (!fs.existsSync(dir + '31e5ff13-final-draft-touchfire-minutes.md')) { console.log('SKIP sample minutes not present on this machine'); process.exit(0); }
const md = fs.readFileSync(dir + '31e5ff13-final-draft-touchfire-minutes.md', 'utf8');
const pj = JSON.parse(fs.readFileSync(dir + 'c185128f-final-draft-touchfire-pickups.json', 'utf8'));
let n = 0; const uid = (p) => p + (++n);
const fails = [];
const check = (l, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${l}${d ? ' · ' + d : ''}`); if (!ok) fails.push(l); };

const P = parseMinutes(md);
check('minutes parse', !!P);
check('title and chair', P.title === 'Final draft: Touchfire' && P.chair.name === 'Dante', `${P.title} / ${P.chair.name}`);
check('attendees with services', P.seats.length >= 5 && P.seats.every((s) => s.name && s.role), `${P.seats.length} seats`);
const msgs = P.messages.filter((m) => m.kind === 'msg');
check('transcript messages recovered', msgs.length > 40, `${msgs.length} messages`);
check('transcript keeps speaker, role and text', msgs.every((m) => m.name && m.role && m.text.length > 0));
check('system notes recovered', P.messages.some((m) => m.kind === 'system' && /called to order/.test(m.text)));
check('agenda recovered', P.agenda.length === 5 && P.agenda[0].done === true);
check('lists and owners recovered', P.lists.some((l) => l.items.some((i) => i.owner === 'Nyx')));
check('assets recovered', P.assets.length >= 2 && P.assets[0].words > 0);
check('pickup notes recovered from minutes', Object.keys(P.pickups).length >= 3);

const M = meetingFromMinutes(P, pj, uid);
check('rebuilt meeting has every transcript message', M.transcript.filter((m) => m.kind === 'msg').length === msgs.length, `${M.transcript.length} entries`);
check('rebuilt messages are history (kept out of digests)', M.transcript.every((m) => m.history));
check('seats carry their pickup notes', M.seats.filter((s) => s.pickup).length >= 3);
check('rebuilt meeting is marked as rebuilt', M.rebuiltFrom === 'minutes' && M.status === 'adjourned');
const md2 = transcriptMarkdown(M, (id) => (M.seats.find((s) => s.id === id) || {}).name || 'Unknown');
check('transcript can be written back out', md2.length > 1000 && /\*\*Nyx\*\*/.test(md2));
console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'ALL PASS');
process.exit(fails.length ? 1 : 0);
