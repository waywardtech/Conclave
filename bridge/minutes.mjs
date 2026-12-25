// Minutes as Markdown: written to the save folder on adjourn and on request. The layout is the one
// lib/minutes.js reads back, so minutes (plus pickups) can rebuild a meeting on another computer.
import { getStyle } from '../lib/styles.js';
import { resultText } from '../lib/protocol.js';

const APP_LABEL = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini', agy: 'Antigravity', demo: 'Demo' };
const oneLine = (s = '') => String(s).replace(/\s*\n\s*/g, ' ').trim();

/** `short` leaves the transcript out, for people: the full one is what lib/minutes.js can rebuild a meeting from. */
export function minutesMarkdown(m, { short = false } = {}) {
  const name = (id) => (id === 'chair' ? m.chair.name : id === 'system' ? 'Clerk' : m.seats.find((s) => s.id === id)?.name || 'Unknown');
  const roleOf = (id) => (id === 'chair' ? m.chair.title : m.seats.find((s) => s.id === id)?.role || 'Participant');
  const when = new Date(m.createdAt).toLocaleString();
  const style = getStyle(m.styleId);
  const L = [`# ${oneLine(m.title)}`, '', `*${style?.name || 'Meeting'} · ${when} · chaired by ${m.chair.name} (${m.chair.title})*`, ''];
  if (m.objective) L.push(`**Objective:** ${oneLine(m.objective)}`, '');
  L.push('## Attendees');
  L.push(`- ${m.chair.name}: ${m.chair.title} (chair)`);
  for (const s of m.seats) {
    const label = APP_LABEL[s.provider] ? ` (${APP_LABEL[s.provider]})` : '';
    L.push(`- ${s.name}: ${oneLine(s.role)}${s.specialization ? `, ${oneLine(s.specialization)}` : ''}${label}${s.facilitator ? ' · facilitator' : ''}${s.removed ? ' · dismissed' : ''}`);
  }
  L.push('');
  if (m.agenda.length) { L.push('## Agenda'); m.agenda.forEach((a, i) => L.push(`${i + 1}. ${a.done ? `~~${oneLine(a.text)}~~ ✓` : oneLine(a.text)}`)); L.push(''); }
  // the page on top stays under "Whiteboard", which older importers read back
  if (m.board) L.push('## Whiteboard', '', m.board, '');
  const pages = (m.pages || []).map((p, i) => ({ p, n: i + 1 })).filter(({ p }) => (p.text || '').trim());
  if (pages.length > 1 || (pages.length === 1 && pages[0].p.id !== m.page)) {
    L.push('## Flipchart', '');
    pages.forEach(({ p, n }) => L.push(`### ${n}. ${oneLine(p.title)}${p.id === m.page ? ' (on top)' : ''}`, '', p.text, ''));
  }
  const closed = m.votes.filter((v) => v.result);
  if (closed.length) { L.push('## Decisions & votes'); closed.forEach((v) => L.push(`- ${oneLine(v.text || resultText(v))}${m.settings.testRun ? ' (Test run: hypothetical.)' : ''}`)); L.push(''); }
  if (m.motions.length) { L.push('## Motions'); m.motions.forEach((o) => L.push(`- ${oneLine(o.text)} (${name(o.by)}, ${o.status})`)); L.push(''); }
  // an open item the chair set aside was never finished, so it is not ticked
  const item = (it) => `- [${it.done && !it.archivedOpen ? 'x' : ' '}] ${oneLine(it.text)}${it.archivedOpen ? ' (set aside)' : ''} (proposed by ${name(it.by)})`;
  if (m.actions.length) { L.push('## Action items'); m.actions.forEach((t) => L.push(item(t))); L.push(''); }
  if (m.list.length) { L.push('## Working list'); m.list.forEach((i) => L.push(item(i))); L.push(''); }
  if (m.assets.length) { L.push('## Asset log'); m.assets.forEach((a) => L.push(`- ${oneLine(a.title)} (${name(a.from)}, ${a.words || 0} words)${a.versions?.length > 1 ? ` · version ${a.versions.length}` : ''}`)); L.push(''); }
  const picks = m.seats.filter((s) => s.pickup);
  if (picks.length) { L.push('## Participant pickup notes'); picks.forEach((s) => L.push(`### ${s.name}`, '', s.pickup, '')); }
  if (short) { L.push('The full transcript is in transcript.md. Import that file to rebuild this meeting.', ''); return L.join('\n'); }
  L.push('## Transcript', '');
  for (const x of m.transcript) {
    if (x.private || x.kind === 'error') continue;
    const t = new Date(x.ts).toLocaleTimeString();
    if (x.from === 'system') L.push(`*[${t}] ${oneLine(x.text)}*`, '');
    else L.push(`**${name(x.from)}** (${roleOf(x.from)}) · ${t}${x.late ? ' · finished after adjourning' : ''}`, '', x.text || '', '');
  }
  return L.join('\n');
}
