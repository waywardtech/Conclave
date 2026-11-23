// Minutes as Markdown: written to the save folder on adjourn and on request.
import { getStyle } from '../lib/styles.js';
import { resultText } from '../lib/protocol.js';

export function minutesMarkdown(m) {
  const name = (id) => (id === 'chair' ? m.chair.name : id === 'system' ? 'Clerk' : m.seats.find((s) => s.id === id)?.name || 'Unknown');
  const when = new Date(m.createdAt).toLocaleString();
  const style = getStyle(m.styleId);
  const L = [`# ${m.title}`, '', `*${style?.name || 'Meeting'} · ${when} · chaired by ${m.chair.name} (${m.chair.title})*`, ''];
  if (m.objective) L.push(`**Objective:** ${m.objective}`, '');
  L.push('## Attendees');
  L.push(`- ${m.chair.name}: ${m.chair.title} (chair)`);
  for (const s of m.seats) L.push(`- ${s.name}: ${s.role}${s.specialization ? ` (${s.specialization})` : ''} · ${s.provider}${s.facilitator ? ' · facilitator' : ''}`);
  L.push('');
  if (m.agenda.length) { L.push('## Agenda'); m.agenda.forEach((a, i) => L.push(`${i + 1}. ${a.done ? '~~' + a.text + '~~ ✓' : a.text}`)); L.push(''); }
  if (m.board) L.push('## Whiteboard', '', m.board, '');
  const closed = m.votes.filter((v) => v.result);
  if (closed.length) { L.push('## Decisions'); closed.forEach((v) => L.push(`- ${resultText(v)}`)); L.push(''); }
  if (m.motions.length) { L.push('## Motions'); m.motions.forEach((o) => L.push(`- ${o.text} (${name(o.by)}, ${o.status})`)); L.push(''); }
  if (m.actions.length) { L.push('## Action items'); m.actions.forEach((t) => L.push(`- [${t.done ? 'x' : ' '}] ${t.text} (raised by ${name(t.by)})`)); L.push(''); }
  if (m.list.length) { L.push('## Working list'); m.list.forEach((i) => L.push(`- [${i.done ? 'x' : ' '}] ${i.text} (${name(i.by)})`)); L.push(''); }
  if (m.assets.length) { L.push('## Assets'); m.assets.forEach((a) => L.push(`- ${a.title} (${name(a.from)}, ${a.words || 0} words)`)); L.push(''); }
  const picks = m.seats.filter((s) => s.pickup);
  if (picks.length) { L.push('## Pickup notes'); picks.forEach((s) => L.push(`### ${s.name}`, '', s.pickup, '')); }
  L.push('## Transcript', '');
  for (const x of m.transcript) {
    if (x.private || x.kind === 'error') continue;
    const t = new Date(x.ts).toLocaleTimeString();
    if (x.from === 'system') L.push(`*${t} · ${(x.text || '').replace(/\n/g, ' ')}*`, '');
    else L.push(`**${name(x.from)}** · ${t}`, '', x.text || '', '');
  }
  return L.join('\n');
}
