// Rebuild a meeting from its exported minutes (.md) and pickups (.json), and write a meeting's transcript
// as Markdown so an AI can read the earlier discussion when a meeting is resumed.
// Pure functions: no Chrome APIs, so they can be tested in Node.

const SECTION = /^## (.+)$/;

/** Split the minutes into its "## " sections: { name -> lines[] }. */
function sections(text) {
  const out = {};
  let cur = null;
  for (const line of text.split('\n')) {
    const m = line.match(SECTION);
    if (m) { cur = m[1].trim(); out[cur] = []; continue; }
    if (cur) out[cur].push(line);
  }
  return out;
}

const clean = (s = '') => s.replace(/~~/g, '').replace(/\s*✓\s*$/, '').trim();

/** Parse minutes markdown into a structured meeting. Returns null when the text isn't minutes. */
export function parseMinutes(text) {
  if (!/^# /m.test(text) || !/## Transcript/.test(text)) return null;
  const title = (text.match(/^# (.+)$/m) || [])[1]?.trim() || 'Rebuilt meeting';
  const chairLine = (text.match(/chaired by (.+?) \((.+?)\)/) || []);
  const chair = { name: chairLine[1] || 'Chair', title: chairLine[2] || 'Chair' };
  // Edge Conclave Studio (and Conclave 2) header: "*Style name · date · chaired by …*" and an optional "**Objective:** …" line
  const styleName = (text.match(/^\*([^*·\n]+?) · .+? · chaired by /m) || [])[1]?.trim() || null;
  const objective = (text.match(/^\*\*Objective:\*\* (.+)$/m) || [])[1]?.trim() || '';
  const S = sections(text);

  const seats = (S['Attendees'] || []).filter((l) => /^- /.test(l) && !/\(chair\)/.test(l)).map((l) => {
    const m = l.match(/^- (.+?): (.+?)(?: \((ChatGPT|Claude|Gemini|Antigravity|Demo)\))?( · facilitator)?( · dismissed)?(?: \(left\))?$/);
    if (!m) return null;
    const [roleRaw, ...spec] = m[2].split(', ');
    return { name: m[1].trim(), role: roleRaw.trim(), specialization: spec.join(', ').trim(), site: (m[3] || '').toLowerCase(), facilitator: !!m[4], removed: !!m[5] };
  }).filter(Boolean);

  const agenda = (S['Agenda'] || []).filter((l) => /^\d+\. /.test(l)).map((l) => {
    const t = l.replace(/^\d+\. /, '');
    return { text: clean(t), done: /~~.*~~/.test(t) || /✓\s*$/.test(t) };
  });

  const votes = (S['Decisions & votes'] || []).filter((l) => /^- /.test(l)).map((l) => clean(l.replace(/^- /, '')));

  const lists = [];
  for (const [name, lines] of Object.entries(S)) {
    if (['Attendees', 'Agenda', 'Decisions & votes', 'Asset log', "Chair's pickup", 'Participant pickup notes', 'Transcript'].includes(name)) continue;
    const items = lines.filter((l) => /^- \[[ x]\] /.test(l)).map((l) => {
      const done = /^- \[x\]/.test(l);
      const body = l.replace(/^- \[[ x]\] /, '');
      const owner = (body.match(/\(owner: (.+?)\)/) || [])[1] || null;
      const by = (body.match(/\(proposed by (.+?)\)/) || [])[1] || null;
      const aside = !done && / \(set aside\) \(proposed by /.test(body);
      return { text: body.replace(/ \(owner: .+?\)/, '').replace(/ \(set aside\)(?= \(proposed by )/, '').replace(/ \(proposed by .+?\)/, '').trim(), done, owner, by, ...(aside ? { aside } : {}) };
    });
    if (items.length) lists.push({ name, items });
  }

  const assets = (S['Asset log'] || []).filter((l) => /^- /.test(l)).map((l) => {
    const m = l.match(/^- (.+) \((.+?), (\d+) words\)(?: · version \d+)?$/);
    return m ? { title: m[1], from: m[2], words: Number(m[3]) } : { title: l.replace(/^- /, ''), from: null, words: 0 };
  });

  const chairPickup = (S["Chair's pickup"] || []).join('\n').trim();

  const pickups = {};
  let who = null;
  for (const l of S['Participant pickup notes'] || []) {
    const h = l.match(/^### (.+?)(?: \(.+\))?$/);
    if (h) { who = h[1].trim(); pickups[who] = []; continue; }
    if (who) pickups[who].push(l);
  }
  for (const k of Object.keys(pickups)) pickups[k] = pickups[k].join('\n').trim();

  // transcript: "**Name** (Role) · time" headers, then the message; "*[time] text*" lines are system notes
  const transcript = [];
  const tLines = S['Transcript'] || [];
  let cur = null;
  for (const raw of tLines) {
    const head = raw.match(/^\*\*(.+?)\*\* \((.+?)\) · (.+)$/);
    const sys = raw.match(/^\*\[(.+?)\] (.*)\*$/);
    if (head) {
      if (cur) transcript.push(cur);
      cur = { name: head[1].trim(), role: head[2].trim(), time: head[3].trim(), kind: 'msg', lines: [] };
      continue;
    }
    if (sys) {
      if (cur) { transcript.push(cur); cur = null; }
      transcript.push({ name: null, kind: 'system', time: sys[1], text: sys[2].trim() });
      continue;
    }
    if (cur) {
      if (/^_Attachments: .*_$/.test(raw.trim())) { cur.attachments = raw.trim().slice(2, -2).replace(/^Attachments: /, '').split(', '); continue; }
      cur.lines.push(raw);
    }
  }
  if (cur) transcript.push(cur);
  const messages = transcript.map((t) => t.kind === 'system' ? t : { ...t, text: t.lines.join('\n').trim(), lines: undefined });

  const board = (S['Whiteboard'] || []).join('\n').trim();
  return { title, chair, styleName, objective, seats, agenda, votes, lists, assets, chairPickup, pickups, messages, board };
}

/** Markdown transcript of a live meeting record, for handing to the AIs when it is resumed. */
export function transcriptMarkdown(M, nameOf) {
  const L = [`# ${M.title} · transcript`, ''];
  for (const m of M.transcript || []) {
    if (m.kind === 'pass' || m.private) continue;
    if (m.from === 'system') { L.push(`*${(m.text || '').replace(/\n/g, ' ')}*`, ''); continue; }
    const who = m.from === 'chair' ? `${M.chair?.name || 'Chair'} (${M.chair?.title || 'Chair'})` : nameOf(m.from);
    L.push(`**${who}** · ${new Date(m.ts || 0).toLocaleTimeString()}`, '', m.text || '', '');
  }
  return L.join('\n');
}

/**
 * Build a meeting record from parsed minutes (and optional pickups JSON).
 * uid(prefix) makes ids. Seats come back with no tab: the resumed room reattaches them to open chats.
 */
export function meetingFromMinutes(parsed, pickupsJson, uid) {
  const seats = parsed.seats.map((s) => ({
    id: uid('s'), tabId: null, site: s.site || 'chatgpt', name: s.name, role: s.role, specialization: s.specialization || '',
    persona: '', personaId: null, instructions: '', facilitator: !!s.facilitator, freshChat: false, cursor: 0, briefed: false, turns: 0,
    pickup: (pickupsJson?.pickups?.[s.name]) || parsed.pickups[s.name] || null, color: '#7c6cff',
  }));
  const byName = Object.fromEntries(seats.map((s) => [s.name, s.id]));
  const idFor = (n) => (!n ? null : n === parsed.chair.name ? 'chair' : byName[n] || null);
  const transcript = [];
  let t = Date.now() - parsed.messages.length * 1000;
  for (const m of parsed.messages) {
    t += 1000;
    if (m.kind === 'system') { transcript.push({ id: uid('x'), ts: t, from: 'system', kind: 'system', text: m.text, history: true, attachments: [] }); continue; }
    const from = idFor(m.name);
    if (!from) continue;
    transcript.push({ id: uid('x'), ts: t, from, kind: 'msg', text: m.text, raw: m.text, tags: [], attachments: [], history: true });
  }
  const lists = parsed.lists.map((l) => ({ id: uid('l'), name: l.name, collecting: false, items: l.items.map((i) => ({ id: uid('i'), text: i.text, by: idFor(i.by) || 'chair', assignee: idFor(i.owner), done: i.done, ...(i.aside ? { aside: true } : {}) })) }));
  const assets = parsed.assets.map((a) => ({ id: uid('f'), from: byName[a.from] || 'chair', title: a.title, words: a.words, msgId: null, ts: t }));
  return {
    id: uid('m'), createdAt: Date.now(), convenedAt: null, status: 'adjourned', styleId: 'roundtable',
    title: parsed.title, objective: parsed.objective || '', agenda: parsed.agenda.map((a) => ({ id: uid('a'), text: a.text, done: a.done, current: false })),
    chair: parsed.chair, seats, docs: [], settings: { floor: 'round', crossCap: 3, maxWords: 80, timeoutSec: 600, stallSec: 75, extraRules: '' },
    transcript, lists, votes: [], assets, board: parsed.board || '', chairPickup: parsed.chairPickup || pickupsJson?.chair || '', diag: [],
    rebuiltFrom: 'minutes', importedAt: Date.now(),
  };
}
