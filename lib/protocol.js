// Everything Edge Conclave Studio writes into the AI chats: the opening briefing, per-turn digests and ballots.
// Also parses the inline [[TAG: …]] tools participants use in their replies.
import { getStyle } from './styles.js';
import { getPersona, isSketch } from './personas.js';

const TEXT_DOC_LIMIT = 60000;   // characters of a pasted document included inline in a briefing
const FOLDER_DOC_LIMIT = 12000; // characters of a document the seats can also open in the project folder
const DOCS_TOTAL_LIMIT = 100000; // characters of all documents together, in every turn
export const DIGEST_LIMIT = 16000;     // characters of transcript included in one turn
export const BOARD_LIMIT = 2000; // characters of whiteboard pasted into every prompt
const MESSAGE_LIMIT = 3000;     // characters of any single message inside a digest
const clip = (t, n, note) => (t.length > n ? t.slice(0, n) + ` […${note}]` : t);

export const OPENING_WORDS = 200;   // a seat's first real turn
export const SUMMARY_THRESHOLD = 100; // replies longer than this get a summary + "More"

/** Open working-list items before only the facilitator may add more, in a room of up to five working seats. */
export const LIST_CAP = 25;
const LIST_CAP_MAX = 60; // the most the automatic limit grows to; the chair can set up to 200
/** This room's working-list limit: the chair's own setting, or one that grows with the seats that can work. */
export function listCap(m) {
  const set = Number(m.settings?.listCap) || 0;
  if (set > 0) return Math.max(5, Math.min(200, Math.round(set)));
  const working = (m.seats || []).filter((s) => !cannotWork(m, s)).length;
  return Math.min(LIST_CAP_MAX, LIST_CAP + 2 * Math.max(0, working - 5));
}

/** Why a seat cannot take on work right now, or null when it can. */
export function cannotWork(m, s) {
  if (!s) return null;
  if (s.removed) return 'dismissed';
  if (s.muted) return 'muted';
  if (s.benched) return 'not answering';
  if (s.outOf) return s.outOf === 'credits' ? 'on an app that is out of credits' : 'on an app that has hit its usage limit';
  // a Demo seat is fine for trying Conclave Studio out, but in a room with real AI seats it does no real work
  if (s.provider === 'demo' && m.seats.some((x) => !x.removed && x.provider !== 'demo')) return 'on the Demo app, which has no AI';
  return null;
}


export function wordBudget(meeting, seat) {
  const followUp = meeting.settings.maxWords || 80;
  return (seat.turns || 0) === 0 ? OPENING_WORDS : followUp;
}

export function countWords(text = '') {
  return (text.match(/\S+/g) || []).length;
}

export function seatLabel(seat) {
  return `${seat.name} (${seat.role || 'Participant'})`;
}

function speakerOf(meeting, msg) {
  if (msg.from === 'chair') return `${meeting.chair.name} (${meeting.chair.title}, Chair)`;
  if (msg.from === 'system') return 'Clerk';
  const s = meeting.seats.find((x) => x.id === msg.from);
  return s ? seatLabel(s) : 'Unknown';
}

export function buildBriefing(meeting, seat, opts = {}) {
  const stateless = !!opts.stateless; // bridge mode: every turn is a fresh call that carries the briefing and transcript
  const style = getStyle(meeting.styleId);
  const others = meeting.seats.filter((s) => s.id !== seat.id && !s.removed);
  const words = OPENING_WORDS;
  const L = [];
  L.push(`CONCLAVE MEETING BRIEFING: please read all of it before replying.`);
  L.push('');
  L.push(stateless
    ? `You are taking part in a live, multi-party meeting. Several AI assistants and one human chair take part. A relay app passes messages between everyone; whatever you write is shown to all participants. Each turn you receive this briefing, the meeting so far, and what is asked of you now.`
    : `You are joining a live, multi-party meeting. Several AI assistants (each in its own chat window) and one human chair take part. A facilitator app relays messages between everyone; whatever you write is shown to all participants.`);
  L.push('');
  L.push(`## The meeting`);
  L.push(`- Format: ${style.name}. ${style.tagline}`);
  L.push(`- Title: ${meeting.title}`);
  L.push(`- Chair: ${meeting.chair.name}, ${meeting.chair.title}. The chair is the human who runs this meeting and has the final say.`);
  if (meeting.objective) L.push(`- Objective: ${meeting.objective}`);
  if (meeting.settings.testRun) L.push(`- This is a TEST RUN. The chair's decisions and approvals here are hypothetical: write "hypothetical" beside any you record, and never present one as real consent, a booking, a payment or a publication.`);
  if (meeting.agenda?.length) {
    L.push(`- Agenda:`);
    meeting.agenda.forEach((a, i) => L.push(`  ${i + 1}. ${a.text}`));
  }
  L.push('');
  L.push(`## Your seat`);
  L.push(`- Your name: ${seat.name}`);
  L.push(`- Your role: ${seat.role || 'Participant'}`);
  if (seat.usualRole && seat.usualRole !== seat.role) L.push(`- Your role changed during this meeting: you were ${seat.usualRole}. You are the same seat with the same memory; your earlier lines were in that role. Act in your new role from now on.`);
  if (seat.stance) L.push(`- Your stance for now, set by the chair: ${seat.stance}. Argue it in good faith until the chair changes it.`);
  if (seat.specialization) L.push(`- Your specialization: ${seat.specialization}`);
  if (seat.persona) L.push(`- Persona and voice: ${seat.persona}`);
  const pr = seat.personaId ? getPersona(seat.personaId) : null;
  if (pr) {
    L.push(`- Persona rules (${pr.name}):`);
    pr.instructions.forEach((i) => L.push(`  - ${i}`));
    if (pr.greeting) L.push(`- Characteristic line, use sparingly: "${pr.greeting}"`);
    if (isSketch(pr)) L.push(`- This persona is a character sketch built from commonly known traits of ${pr.name}. You are not ${pr.name}: never claim to be the real ${pr.kind === 'historical' ? 'person' : 'character'}, never invent quotations, and never attribute views on modern events to them.`);
  }
  if (seat.instructions) L.push(`- Special instructions from the chair: ${seat.instructions}`);
  L.push('');
  if (seat.facilitator) {
    L.push(`## Your job as FACILITATOR`);
    L.push(`- You run the room for the chair: keep the flipchart, work the lists, chase the work, keep track of the files, and answer the chair's questions about any of it directly and precisely.`);
    L.push(`- Flipchart: one page per major subject. When the subject changes, flip with [[PAGE: subject title]] (it reopens that page if it exists). [[BOARD: …]] rewrites the page on top: the subject, decisions, open questions, and each participant's position in one line. Under 150 words.`);
    L.push(`- Work the lists every turn: check the open actions and working list given to you. Chase owners by @Name for anything overdue or unclear, give unowned work an owner with [[ACTION: @Name — task]], and close finished items with [[DONE: action 2]] or [[DONE: list 3]] (numbers as listed). Keep the lists short: merge items that say the same thing with [[MERGE: list 4, 9]], and turn real work into actions.`);
    L.push(`- Spread the work across the seats that can do it. Never give work to a seat listed as unable to take it (on Demo, not answering, muted or dismissed); give its open actions to someone else.`);
    L.push(`- Keep to the agenda. Each item gets a fair share of the meeting: when the room has covered an item or starts drifting into side topics, put its conclusions on the flipchart, list what is left as actions, and move on with [[NEXT]].`);
    L.push(`- Files: you are the file steward. Know what is in the project folder, who made or changed each file, and what state it is in. Record a file's state with [[FILE: path — draft | in review | final | blocked]].`);
    L.push(`- Keep the meeting moving without the chair where you can. Only when the room truly needs a human decision, approval or information, ask with [[ASK: what you need from the chair — why]]. Be specific about the choice and its options.`);
    L.push(`- When a participant has the floor, collect their materials and log them with [[ASSET: short title]].`);
    if (stateless) {
      L.push(`- Keep the outside world informed: [[STATUS: one line on where the work stands]] and [[PROGRESS: 0-100]] (percent of the whole job done). When the current agenda item is finished, write [[NEXT]] to move the agenda on.`);
    }
    L.push('');
  }
  if (seat.handoff?.text) {
    L.push(`## Carrying on from your previous AI app`);
    L.push(`This seat has just moved to a different AI app. Below is the handoff note${seat.handoff.source === 'record' ? ' built from the meeting record' : ' you wrote before the move'}. Treat it as your own memory and carry on without a break.`);
    L.push('<<<');
    L.push(seat.handoff.text);
    L.push('>>>');
    L.push('');
  }
  if (seat.pickup) {
    L.push(`## Resuming from the last session`);
    L.push(`The meeting was adjourned earlier and is now resumed. Your own pickup note from that session follows. Treat it as your memory; do not repeat it back in full.`);
    L.push('<<<');
    L.push(seat.pickup);
    L.push('>>>');
    L.push('');
  }
  if (stateless && opts.workspace) {
    L.push(`## Project folder`);
    L.push(`- The meeting's project folder on the chair's computer is your working directory: ${opts.workspace}`);
    if (seat.build) L.push(`- You may READ and WRITE files there. Build real, working files (code, docs, designs, data). Keep to your own area, and never touch anything outside this folder. After building, reply with a short report: what you made, files changed, how to run or check it, what is next.`);
    else L.push(`- You may READ the files there (materials, drafts, code) to inform your answer. You cannot change them.`);
    L.push('');
  }
  L.push(`## Who else is here`);
  L.push(`- ${meeting.chair.name}: ${meeting.chair.title} (human, chair)`);
  others.forEach((s) => L.push(`- ${s.name}: ${s.role || 'Participant'}${s.specialization ? ` (${s.specialization})` : ''}`));
  L.push('');
  L.push(`## Rules of engagement: ${style.name}`);
  style.rules.forEach((r) => L.push(`- ${r}`));
  if (meeting.settings.extraRules) meeting.settings.extraRules.split('\n').filter(Boolean).forEach((r) => L.push(`- ${r}`));
  L.push('');
  L.push(`## How this meeting works`);
  L.push(`- Speak only as ${seat.name}. Never write lines for other participants, and never narrate or simulate the rest of the meeting.`);
  L.push(stateless
    ? `- The meeting so far is given as lines like "— Name (Role): message". Lines from ${seat.name} are your own earlier turns.`
    : `- Each turn I send you a digest of what was said since your last turn, as lines like "— Name (Role): message", followed by what is being asked of you.`);
  L.push(`- Address someone directly with @Name (e.g. @${others[0]?.name || meeting.chair.name}). Addressing someone may give them the floor next.`);
  L.push(`- Say less, do more. Lead with what you did or will do, in one to three sentences, unless you are delivering work. Keep each turn under about ${words} words unless the chair asks for more. No preamble, and don't restate the question.`);
  L.push(`- Keep your work line current so the chair can look over your shoulder: [[DID: what you just finished]], [[DOING: what you are working on]], [[NEXTUP: what you will do next]]. Short phrases.`);
  L.push(`- Only the chair can make some decisions. If you are blocked on one, ask with [[ASK: what you need from the chair — why]] and say what the options are.`);
  L.push(`- If you have nothing useful to add, reply with exactly [[PASS]].`);
  L.push(`- Stay in role, but be honest. Never present invented facts, statistics or quotations as real.`);
  L.push('');
  L.push(`## Meeting tools (write these tags inline in your reply; the app picks them up)`);
  L.push(`- [[PROPOSE: item]]: add an item to the meeting's working list (options, ideas, risks, fixes). At most one per reply, only when it is new and worth tracking; most replies need none.`);
  L.push(`- [[ACTION: @Name — task]]: propose an action item or assignment.`);
  L.push(`- [[MOTION: text]]: formally move a decision for the chair to put to a vote.`);
  L.push(`- [[HAND]]: ask the chair for the floor.`);
  L.push(`- [[VOTE: choice]]: only when a ballot is open; ballots explain the format.`);
  L.push(`- [[ASSET: title]]: log a document, draft or deliverable you have produced so the chair can find it later.`);
  L.push(`- [[SIGN: title | CONFIRMED]] (or NOT CONFIRMED): your signature on a saved delivery, once you have opened the file and read it. It is recorded against the version you read, and shows as out of date when the file changes.`);
  L.push(`- [[DID: …]], [[DOING: …]], [[NEXTUP: …]]: your work line, shown on your seat.`);
  L.push(`- [[ASK: … — why]]: tell the chair what you need from them. The room pauses for the chair.`);
  if (stateless) L.push(`- [[STATUS: …]], [[PROGRESS: n]], [[NEXT]], [[PAGE: title]], [[DONE: action n]], [[MERGE: list 4, 9]], [[FILE: path — state]]: progress, flipchart and list tools (mainly for the facilitator).`);

  const textDocs = meeting.docs.filter((d) => d.kind === 'text' || (d.kind === 'file' && d.text)).map((d) => (d.kind === 'file' ? { name: d.name, content: d.text } : d));
  const links = meeting.docs.filter((d) => d.kind === 'link');
  const files = meeting.docs.filter((d) => d.kind === 'file');
  if (textDocs.length || links.length || files.length) {
    L.push('');
    L.push(`## Meeting materials`);
    files.forEach((f) => L.push(`- Attached file: ${f.name} (sent with this message)`));
    links.forEach((l) => L.push(`- Link: ${l.name && l.name !== l.url ? `${l.name}: ` : ''}${l.url}`));
    // Every turn repeats the materials, so keep them bounded: a document the seats can open in the
    // project folder is excerpted, and all documents together stay under DOCS_TOTAL_LIMIT.
    let room = DOCS_TOTAL_LIMIT;
    textDocs.forEach((d) => {
      const inFolder = stateless && opts.workspace && d.rel;
      const cap = Math.max(0, Math.min(inFolder ? FOLDER_DOC_LIMIT : TEXT_DOC_LIMIT, room));
      const where = inFolder ? `the full text is in the project folder at ${d.rel}` : 'the rest was too long to include';
      const body = !cap ? `[Not included here: ${inFolder ? `open ${d.rel} in the project folder` : 'the meeting materials were too long'}.]`
        : d.content.length > cap ? `${d.content.slice(0, cap)}\n[…truncated: ${where}…]` : d.content;
      room -= Math.min(d.content.length, cap);
      L.push('');
      L.push(`### Document: ${d.name}`);
      L.push('<<<');
      L.push(body);
      L.push('>>>');
    });
  }
  if (stateless) return L.join('\n');
  L.push('');
  L.push(`## Confirm`);
  L.push(`Reply with ONE short line in character, e.g. "${seat.name}, present.", plus at most one sentence of your opening stance. Then wait for the chair to open the floor.`);
  return L.join('\n');
}

/** Messages a seat has not yet seen, excluding its own. */
export function unseenFor(meeting, seat) {
  return meeting.transcript.slice(seat.cursor || 0).filter((m) => m.from !== seat.id && !m.private && !m.history && m.kind !== 'ack-hidden');
}

/** Where seats can open a delivery: its path inside the project folder, or null when it is not in there. */
export function assetPath(meeting, asset) {
  const slash = (p) => String(p || '').replace(/\\/g, '/');
  const file = slash(asset.file), ws = slash(meeting.workspace).replace(/\/$/, '');
  if (!file || !ws) return null;
  if (!/^(\/|[a-z]:)/i.test(file)) return file; // a file the seat made itself is already relative
  return file.toLowerCase().startsWith(`${ws.toLowerCase()}/`) ? file.slice(ws.length + 1) : null;
}

/** For a message cut short in a prompt: the file or files that hold what it delivered, in full. */
function savedNote(meeting, msg) {
  const said = (meeting.assets || []).map((a) => {
    const at = (a.versions || []).findIndex((v) => v.msgId === msg.id), p = at < 0 ? null : assetPath(meeting, a);
    return p && (at === a.versions.length - 1 ? `the full text is in the project folder at ${p}` : `a newer version is in the project folder at ${p}`);
  }).filter(Boolean);
  return said.length ? `${said.join('; ')}. Open the file before you quote, check or approve it` : null;
}

export function formatDigestLines(meeting, msgs) {
  const lines = msgs.map((m) => {
    let t = clip((m.digestText ?? m.text ?? '').trim(), MESSAGE_LIMIT, `trimmed; ${savedNote(meeting, m) || 'the full text is in the meeting room'}`);
    const att = (m.attachments || []).map((a) => a.name);
    if (att.length) t += `\n  [attached: ${att.join(', ')}]`;
    return `— ${speakerOf(meeting, m)}: ${t}`;
  });
  let out = lines.join('\n\n');
  if (out.length > DIGEST_LIMIT) out = '[…earlier discussion omitted…]\n' + out.slice(out.length - DIGEST_LIMIT);
  return out;
}

export const LEADS = {
  floor: (m, s) => `The chair gives you the floor, ${s.name}.`,
  open: (m, s) => `The floor is open: all participants are responding to the chair now.`,
  round: (m, s, ctx) => `It is your turn around the table${ctx.order ? ` (order: ${ctx.order})` : ''}.`,
  mention: (m, s, ctx) => `${ctx.by} addressed you directly. Respond to them.`,
  debate: (m, s) => `Open debate: respond to the other participants directly, using @Name.`,
  hands: (m, s) => `The chair asks: does anyone wish to speak? Reply with [[HAND]] and a one-line topic, or [[PASS]].`,
  assign: (m, s, ctx) => (ctx?.chat ? `The chair has a question or a check for you, below. Answer it here in the chat.` : `The chair has assigned you the work below. Deliver it now, in full, ready to use.`),
  rebrief: (m, s) => `Reminder of your seat: you are ${s.name}, ${s.role}.`,
  continue: (m, s, ctx) => `The meeting carries on without the chair (round ${ctx.round} of ${ctx.of}). Do the next piece of work rather than discuss it: build on what was just said, take an open action that is yours, or hand something on with @Name.${s.facilitator ? ' As facilitator, chase the open actions, update the flipchart, and say whether the room can keep going or needs the chair.' : ''}`,
};

/** Prompt asking a seat for the note it hands to its next AI app when the chair moves it. */
export function buildHandoffPrompt(meeting, seat, toApp) {
  return [
    `[${meeting.title} · handoff]`,
    `The chair is moving your seat to another AI app (${toApp}). You stay ${seat.name}, ${seat.role}. Write the handoff note your next app will read as its memory, in at most 250 words.`,
    `Cover: your position and why; what you have done; what you are doing and owe, with any file paths; open questions; the very next step.`,
    `Write it as notes to yourself. No greeting, no sign-off.`,
  ].join('\n');
}

export function buildDigest(meeting, seat, reason = 'floor', ctx = {}) {
  const style = getStyle(meeting.styleId);
  const unseen = unseenFor(meeting, seat);
  const words = wordBudget(meeting, seat);
  const L = [];
  L.push(`[${style.name} · ${meeting.title}]`);
  if (meeting.board) {
    L.push(`Whiteboard (from the facilitator):`);
    L.push(clip(String(meeting.board), BOARD_LIMIT, 'whiteboard trimmed'));
    L.push('');
  }
  if (unseen.length) {
    L.push(`Since your last turn:`);
    L.push('');
    L.push(formatDigestLines(meeting, unseen));
    L.push('');
  } else {
    L.push(`(Nothing new since your last turn.)`);
  }
  const lead = (LEADS[reason] || LEADS.floor)(meeting, seat, ctx);
  L.push(`➤ ${lead}`);
  if (ctx.extra) L.push(ctx.extra);
  if (seat.facilitator) L.push(`Facilitator: end your reply with [[BOARD: …]] to update the whiteboard.`);
  const cap = reason === 'assign' ? 'as long as the work needs' : `~${words} words`;
  if (seat.repeats >= 1) L.push(`Note: your last reply repeated your previous one word for word. Say something new, or reply [[PASS]].`);
  L.push(`Reply as ${seat.name} (${seat.role}) only, ≤ ${cap}. Build on the newest point; add one new idea, don't restate. Use [[PASS]] if you have nothing to add.`);
  return { text: L.join('\n'), files: unseen.flatMap((m) => m.attachments || []) };
}

/** Prompt asking the facilitator to condense one long reply into key points. */
export function buildSummaryPrompt(meeting, msg, speakerName) {
  return [
    `[${meeting.title} · summary request]`,
    `Summarise the reply below from ${speakerName} into at most 5 bullet points of key points, then one line on what it asks of the group. No preamble. Do not add new information.`,
    '<<<',
    msg.raw || msg.text,
    '>>>',
  ].join('\n');
}

/** Prompt asking one seat for the note it will carry into the next session. */
export function buildPickupPrompt(meeting, seat) {
  const mine = (meeting.actions || []).map((a, i) => ({ a, n: i + 1 })).filter(({ a }) => !a.done && a.owner === seat.id);
  return [
    `[${meeting.title} · adjourning]`,
    `The meeting is closing. Write your pickup note for the next session, in at most 250 words, so the work can resume without this transcript.`,
    `Cover: your position and why; decisions you accept or dispute; what you still owe or were asked to deliver; the single most useful next question.`,
    `Write it as notes to your future self in your role (${seat.role}). No greeting, no sign-off.`,
    ...(mine.length ? ['', 'These actions are still open in your name. For each one that is finished, add its tag on a line of its own, like [[DONE: action 2]]. Leave out any that is not finished, and say in the note what is left.', ...mine.map(({ a, n }) => `  action ${n}. ${a.text}`)] : []),
  ].join('\n');
}

export function buildBallot(meeting, seat, vote) {
  const { text: digest, files } = buildDigest(meeting, seat, 'floor');
  const methodHelp = {
    single: 'Choose exactly ONE option, e.g. [[VOTE: 2]].',
    approval: 'Approve ANY number of options, comma-separated, e.g. [[VOTE: 1, 3]].',
    ranked: `Rank ALL options from best to worst, e.g. [[VOTE: ${vote.options.map((_, i) => i + 1).reverse().join(' > ')}]].`,
  }[vote.method];
  const vis = {
    secret: 'This is a SECRET ballot: no one, including the chair, will see how you voted; only the tally is announced. Vote your honest judgment.',
    roll: 'This is a ROLL-CALL vote: your vote and reason are public, and you have seen earlier votes.',
    open: 'This is an OPEN vote: votes are revealed together once everyone has voted.',
  }[vote.visibility];
  const body = [
    digest.split('\n➤')[0].trim(),
    '',
    `🗳 BALLOT: ${vote.question}`,
    ...vote.options.map((o, i) => `  ${i + 1}. ${o}`),
    '',
    methodHelp,
    vis,
    `Reply with one or two sentences of reasoning, then the [[VOTE: …]] tag. Nothing else.`,
  ];
  return { text: body.join('\n'), files };
}

// NEXTUP must come before NEXT, and "ASK CHAIR" is accepted as a spelling of ASK
const TAG_RE = /\[\[\s*(PROPOSE|ACTION|MOTION|HAND|PASS|VOTE|BOARD|ASSET|SIGN|STATUS|PROGRESS|NEXTUP|NEXT|PAGE|DID|DOING|ASK(?:[ _]CHAIR)?|DONE|MERGE|FILE)\s*(?::\s*([\s\S]*?))?\s*\]\]/gi;
const HIDDEN_TAGS = ['PASS', 'HAND', 'VOTE', 'BOARD', 'ASSET', 'STATUS', 'PROGRESS', 'NEXT', 'NEXTUP', 'PAGE', 'DID', 'DOING', 'DONE', 'MERGE', 'FILE'];

/** An [[ASSET]] tag inside a code block or backticks is being quoted, not used. */
function quoted(text, at) {
  const before = text.slice(0, at);
  if ((before.match(/^\s*```/gm) || []).length % 2) return true;
  return (before.slice(before.lastIndexOf('\n') + 1).replace(/```/g, '').match(/`/g) || []).length % 2 === 1;
}

/**
 * The part of a reply that belongs to each [[ASSET: title]] in it, when it delivers several pieces: a Map of
 * title → text. Tags may head their pieces or close them. Null when the reply does not divide cleanly.
 */
export function splitDeliveries(text = '', least = 30) {
  const at = [...text.matchAll(TAG_RE)].filter((m) => /^ASSET$/i.test(m[1]) && (m[2] || '').trim() && !quoted(text, m.index));
  if (at.length < 2 || new Set(at.map((m) => m[2].trim().toLowerCase())).size !== at.length) return null;
  const cut = (heads) => at.map((m, i) => parseTags(heads
    ? text.slice(m.index + m[0].length, at[i + 1]?.index)
    : text.slice(i ? at[i - 1].index + at[i - 1][0].length : 0, m.index)).clean);
  for (const parts of [cut(true), cut(false)]) if (parts.every((p) => countWords(p) >= least)) return new Map(at.map((m, i) => [m[2].trim(), parts[i]]));
  return null;
}

/**
 * The piece in a reply that delivers one, without what the seat says to the room around it: words above the
 * [[ASSET]] tag, and closing lines that start with an @name. Null when there is nothing to leave out, or when the tag
 * does not stand above the piece.
 */
export function pieceOnly(text = '', least = 30) {
  const at = [...text.matchAll(TAG_RE)].filter((m) => /^ASSET$/i.test(m[1]) && (m[2] || '').trim() && !quoted(text, m.index));
  if (at.length !== 1) return null;
  const above = parseTags(text.slice(0, at[0].index)).clean, below = parseTags(text.slice(at[0].index + at[0][0].length)).clean;
  if (countWords(below) < Math.max(least, 2 * countWords(above))) return null;
  const parts = below.split(/\n{2,}/);
  while (parts.length > 1 && /^\s*@[\p{L}\p{N}]/u.test(parts.at(-1))) parts.pop();
  const piece = parts.join('\n\n').trim();
  return (above || piece !== below) && countWords(piece) >= least ? piece : null;
}

export function parseTags(text = '') {
  const tags = [];
  const typeOf = (t) => (/^ASK/i.test(t) ? 'ASK' : t.toUpperCase());
  const isQuote = (type, i) => /^ASSET$/i.test(type) && quoted(text, i);
  for (const m of text.matchAll(TAG_RE)) if (!isQuote(m[1], m.index)) tags.push({ type: typeOf(m[1]), value: (m[2] || '').trim() });
  const clean = text.replace(TAG_RE, (all, type, value, i) => {
    if (isQuote(type, i)) return all;
    const t = typeOf(type);
    if (HIDDEN_TAGS.includes(t)) return '';
    if (t === 'ASK') return value ? `**Needs the chair:** ${value}` : '';
    return value ? `${t === 'PROPOSE' ? '' : t[0] + t.slice(1).toLowerCase() + ': '}${value}` : '';
  }).replace(/\n{3,}/g, '\n\n').trim();
  const isPass = tags.some((t) => t.type === 'PASS') && clean.replace(/[\s.]/g, '').length < 3;
  return { tags, clean, isPass };
}

/** Parse a ballot value into option indices (0-based) for the given method. */
export function parseBallot(value, vote) {
  if (!value) return null;
  const n = vote.options.length;
  const nums = (value.match(/\d+/g) || []).map((x) => parseInt(x, 10) - 1).filter((i) => i >= 0 && i < n);
  let picks = [...new Set(nums)];
  if (!picks.length) {
    const v = value.toLowerCase();
    // text match, ordered by position in the value (needed for rankings)
    picks = vote.options.map((o, i) => ({ i, at: v.indexOf(o.toLowerCase().slice(0, 40)) }))
      .filter((x) => x.at >= 0).sort((a, b) => a.at - b.at).map((x) => x.i);
    if (!picks.length && /\b(aye|yes|yea|for|content)\b/i.test(value)) picks = [0];
    if (!picks.length && /\b(no|nay|against|not content)\b/i.test(value)) picks = n > 1 ? [1] : [];
  }
  if (!picks.length) return null;
  if (vote.method === 'single') return [picks[0]];
  if (vote.method === 'ranked') {
    const rest = vote.options.map((_, i) => i).filter((i) => !picks.includes(i));
    return [...picks, ...rest];
  }
  return picks;
}

export function tally(vote) {
  const n = vote.options.length;
  const scores = new Array(n).fill(0);
  const ballots = vote.ballots.filter((b) => b.choice);
  for (const b of ballots) {
    if (vote.method === 'ranked') b.choice.forEach((idx, rank) => { scores[idx] += n - 1 - rank; });
    else b.choice.forEach((idx) => { scores[idx] += b.weight || 1; });
  }
  const max = Math.max(0, ...scores);
  const leaders = scores.map((s, i) => (s === max && max > 0 ? i : -1)).filter((i) => i >= 0);
  // a seat that never got to vote is absent; one that answered without a usable choice is spoiled
  const absent = vote.ballots.filter((b) => b.absent).length, abstained = vote.ballots.filter((b) => b.abstained).length;
  return { scores, leaders, cast: ballots.length, spoiled: vote.ballots.length - ballots.length - absent - abstained, absent, abstained, tie: leaders.length > 1 };
}

export function resultText(vote) {
  const t = vote.result || tally(vote);
  const unit = (n) => (vote.method === 'ranked' ? 'pts' : n === 1 ? 'vote' : 'votes');
  const rows = vote.options.map((o, i) => ({ o, s: t.scores[i] })).sort((a, b) => b.s - a.s).map((r) => `${r.o}: ${r.s} ${unit(r.s)}`);
  const winner = t.leaders.length === 1 ? `Carried: "${vote.options[t.leaders[0]]}".` : t.leaders.length ? `Tie between ${t.leaders.map((i) => `"${vote.options[i]}"`).join(' and ')}; the chair decides.` : 'No valid votes.';
  return `Vote result: "${vote.question}" (${t.absent ? `${t.cast} cast / ${t.absent} absent` : `${t.cast} ballots`}${t.abstained ? `, ${t.abstained} abstained` : ''}${t.spoiled ? `, ${t.spoiled} spoiled` : ''}${vote.visibility === 'secret' ? ', secret ballot' : ''}, ${vote.method === 'ranked' ? 'Borda count' : vote.method}). ${rows.join(' · ')}. ${winner}`;
}
