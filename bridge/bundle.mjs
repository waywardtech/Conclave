// A meeting's files: each delivery as Markdown the moment it arrives, and the whole record (minutes,
// decisions, pickup notes, actions and the latest deliveries) at any time. Conclave Studio writes these
// itself, so they land for every app, including ones that cannot write files, and only ever inside the
// meeting's own folder.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { minutesMarkdown } from './minutes.mjs';
import { resultText } from '../lib/protocol.js';

const oneLine = (s = '') => String(s).replace(/\s*\n\s*/g, ' ').trim();
export const digest = (text) => createHash('sha1').update(text).digest('hex');
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A title as a file name that is safe on Windows, macOS and in Google Drive. Accents and apostrophes stay. */
export function safeName(title, max = 80) {
  let s = oneLine(title).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if ([...s].length > max) s = [...s].slice(0, max).join('').replace(/\s+\S*$/, '');
  s = s.replace(/^[. ]+|[. ]+$/g, '');
  return !s ? 'Untitled' : RESERVED.test(s) ? `${s} file` : s;
}

const nameOf = (m, id) => (id === 'chair' ? m.chair.name : m.seats.find((s) => s.id === id)?.name || 'Unknown');
const stamp = (ts) => new Date(ts).toLocaleString();

/** The full delivered text of one version of an asset, never the digest. Null when its message is gone. */
export function assetText(m, asset, version) {
  const v = version ? asset.versions?.[version - 1] : asset.versions?.at(-1);
  const msgId = v ? v.msgId : asset.msgId;
  const x = msgId ? m.transcript.find((t) => t.id === msgId) : null;
  return v?.text || x?.text || null; // one message can deliver several pieces: then each keeps its own part
}

function assetMarkdown(m, asset, n) {
  const text = assetText(m, asset, n);
  if (!text) return null;
  // a few words about a file the seat made itself are not the delivery: that file is, and it is in the project
  if (!asset.versions[n - 1].text && madeFile(m, asset.versions[n - 1]) && text.split(/\s+/).length < REPORT_WORDS) return null;
  const v = asset.versions[n - 1], of = asset.versions.length;
  const by = v.from || asset.from, seat = m.seats.find((s) => s.id === by);
  const made = (m.transcript.find((x) => x.id === v.msgId)?.changed || []).filter((f) => f.st !== 'D');
  const head = text.trimStart().startsWith('# ') ? [] : [`# ${oneLine(asset.title)}`, ''];
  return [...head, `*${nameOf(m, by)}${seat?.role ? ` (${oneLine(seat.role)})` : ''} · version ${n}${n < of ? ', superseded' : asset.retired ? ', retired' : ''} · ${stamp(v.ts)} · from the meeting “${oneLine(m.title)}”*`, '', text.trim(), '', ...(made.length ? ['## Files made in this turn', '', ...made.map((f) => `- ${f.path}`), ''] : [])].join('\n');
}

/** A shorter message than this, from a turn that changed files, is a report on them and not the piece itself. */
export const REPORT_WORDS = 150;
const madeFile = (m, v) => (m.transcript.find((x) => x.id === v.msgId)?.changed || []).some((f) => f.st !== 'D');

const baseName = (m, asset) => (asset.plain ? safeName(asset.title) : `${String(m.assets.indexOf(asset) + 1).padStart(2, '0')}_${safeName(asset.title)}`);
/** The one place in the meeting's folder where a delivery's current version is saved. */
export const livePath = (m, asset) => `assets/${baseName(m, asset)}.md`;
/** Where an older version of it goes. */
export const oldPath = (m, asset, n) => `assets/_superseded/${baseName(m, asset)}_v${n}.md`;

/**
 * Where each version of one asset belongs: the latest in `assets`, older ones (and all of them, once it is
 * retired) in `assets/_superseded`. A current version that is a file the seat made in the project is not repeated.
 */
export function assetFiles(m, asset) {
  return (asset.versions || []).map((v, i, all) => {
    const n = i + 1;
    const live = n === all.length && !asset.retired;
    if (live && v.file) return null;
    const text = assetMarkdown(m, asset, n);
    return text && { path: live ? livePath(m, asset) : oldPath(m, asset, n), text };
  }).filter(Boolean);
}

/** The version of each delivery a vote was taken on, and which have changed since. */
const coversText = (m, v) => v.covers.map((c) => { const a = m.assets.find((x) => x.id === c.assetId), now = a?.versions?.length || c.version; return `${oneLine(a?.title || c.title)} version ${c.version}${a?.retired ? ' (retired since)' : now > c.version ? ` (OUT OF DATE: now version ${now})` : ''}`; }).join('; ') + '.';

function decisionsMarkdown(m) {
  const L = [`# Decisions: ${oneLine(m.title)}`, ''];
  if (m.settings.testRun) L.push('**This was a test run. Every decision and approval below is hypothetical: none of it is real consent.**', '');
  const votes = m.votes.filter((v) => v.result);
  L.push('## Votes', '');
  if (!votes.length) L.push('No votes were taken.', '');
  for (const v of votes) {
    L.push(`### ${oneLine(v.question)}${v.round > 1 ? ` (ballot ${v.round})` : ''}`, '', oneLine(v.text || resultText(v)), '');
    if (v.covers?.length) L.push(`Files as they stood when the vote opened: ${coversText(m, v)}`, '');
    v.options.forEach((o, i) => L.push(`- ${oneLine(o)}: ${v.result.scores[i]}${v.method === 'ranked' ? ' points' : ''}`));
    L.push('');
    // a secret ballot keeps no names, so there is nothing to print for it
    const named = v.ballots.filter((b) => b.seatId);
    if (named.length && v.visibility !== 'secret') {
      for (const b of named) L.push(`- **${nameOf(m, b.seatId)}:** ${b.choice ? b.choice.map((i) => oneLine(v.options[i])).join(' > ') : b.absent ? 'absent' : b.abstained ? 'abstained' : 'spoiled (no choice could be read)'}${!b.absent && b.reason ? `. ${oneLine(b.reason)}` : ''}`);
      L.push('');
    }
  }
  if (m.motions.length) { L.push('## Motions', ''); for (const o of m.motions) L.push(`- ${oneLine(o.text)} (${nameOf(m, o.by)}, ${o.status})`); L.push(''); }
  if (m.rulings?.length) {
    L.push("## The chair's rulings", '', "Each one is the chair's own words, with the question it answered and when. A replaced ruling stays here for the record.", '');
    for (const r of m.rulings) {
      const by = m.rulings.find((x) => x.replaces === r.id);
      L.push(`### Ruling ${r.n}${m.settings.testRun ? ' (hypothetical)' : ''}${by ? ` (replaced by ruling ${by.n})` : ''}`, '');
      for (const a of r.asks || []) L.push(`- **${nameOf(m, a.from)} asked:** ${oneLine(a.text)}`);
      L.push(`${r.asks?.length ? '  ' : '- '}**${m.chair.name}:** ${oneLine(r.text)}`, `- ${r.msgId ? 'Said in the room' : 'Recorded by the chair on the Rulings tab'}, ${stamp(r.ts)}`, '');
    }
  }
  return L.join('\n');
}

function actionsMarkdown(m) {
  const L = [`# Actions: ${oneLine(m.title)}`, ''];
  const row = (a, i) => `- [${a.done && !a.archivedOpen ? 'x' : ' '}] ${i + 1}. ${oneLine(a.text)} (${a.owner ? `owner: ${nameOf(m, a.owner)}` : 'no owner yet'}, raised by ${nameOf(m, a.by)}${a.archivedOpen ? ', set aside by the chair' : ''})`;
  const rows = m.actions.map((a, i) => ({ a, t: row(a, i) }));
  const open = rows.filter(({ a }) => !a.done), done = rows.filter(({ a }) => a.done);
  L.push('## Open', '', ...(open.length ? open.map((r) => r.t) : ['Nothing is open.']), '');
  if (done.length) L.push('## Closed', '', ...done.map((r) => r.t), '');
  const list = m.list.filter((i) => !i.done);
  if (list.length) L.push('## Still on the working list', '', ...list.map((i) => `- ${oneLine(i.text)} (${nameOf(m, i.by)})`), '');
  return L.join('\n');
}

/** One current version of each delivery, and what never arrived: where to look before using any of it. */
export function manifestMarkdown(m) {
  const cell = (s) => oneLine(s).replace(/\|/g, '\\|');
  const L = [`# Manifest: ${oneLine(m.title)}`, '', 'The current version of each delivery. Use these files; anything in assets/_superseded has been replaced.', ''];
  const live = m.assets.filter((a) => !a.retired), gone = m.assets.filter((a) => a.retired), waiting = live.filter((a) => a.pending);
  if (!live.length) L.push('Nothing has been delivered yet.', '');
  else {
    L.push('| # | Delivery | From | Version | Words | Delivered | File | Signed |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const a of live) L.push(`| ${m.assets.indexOf(a) + 1} | ${cell(a.title)} | ${cell(nameOf(m, a.from))} | ${a.versions?.length || 1} | ${a.words || 0} | ${a.ts ? stamp(a.ts) : ''} | ${cell(a.versions?.at(-1)?.file || assetFiles(m, a).find((f) => f.path === livePath(m, a))?.path || a.file || 'in the transcript')} | ${cell(signedBy(m, a).join('; ') || '')} |`);
    L.push('');
  }
  if (waiting.length) L.push('## Newer versions waiting for the chair', '', ...waiting.map((a) => `- ${oneLine(a.title)}: ${a.pending.diff?.unlisted || 0} change${a.pending.diff?.unlisted === 1 ? '' : 's'} not in ${nameOf(m, a.pending.from)}'s own list. Version ${a.versions.length} above is still the current one.`), '');
  if (gone.length) L.push('## Retired', '', 'Do not use these. Every version is in assets/_superseded.', '', ...gone.map((a) => `- ${oneLine(a.title)} (${nameOf(m, a.from)}), retired ${stamp(a.retired)}`), '');
  const late = undelivered(m);
  if (late.length) L.push('## Assigned but not delivered', '', ...late.map((t) => `- ${nameOf(m, t.seatId)}: ${oneLine(t.text).slice(0, 300)} (${oneLine(t.why || 'still in progress')})`), '');
  return L.join('\n');
}

/** Who signed a delivery, for which version, and whether it has changed since. */
export const signedBy = (m, a) => (m.signs || []).filter((s) => s.assetId === a.id).map((s) => `${nameOf(m, s.seatId)}: ${oneLine(s.verdict)}, version ${s.version}${s.version < (a.versions?.length || 1) ? ' (OUT OF DATE)' : ''}`);

/** Work the chair assigned that has not arrived, and that the chair has not dropped. */
export const undelivered = (m) => (m.tasks || []).filter((t) => !['delivered', 'dropped'].includes(t.status));

function pickupsMarkdown(m) {
  const L = [`# Pickup notes: ${oneLine(m.title)}`, '', 'What each seat carries into the next session.', ''];
  const got = m.seats.filter((s) => s.pickup);
  if (!got.length) L.push('No pickup notes yet: seats write them when the meeting is adjourned.', '');
  for (const s of got) L.push(`## ${s.name} (${oneLine(s.role)})`, '', s.pickup, '');
  return L.join('\n');
}

/** Every file of a meeting's record, with paths relative to the meeting's own folder. */
export function bundleFiles(m) {
  return [
    { path: 'manifest.md', text: manifestMarkdown(m) },
    { path: 'minutes.md', text: minutesMarkdown(m, { short: true }) },
    { path: 'transcript.md', text: minutesMarkdown(m) },
    { path: 'decisions.md', text: decisionsMarkdown(m) },
    { path: 'actions.md', text: actionsMarkdown(m) },
    { path: 'pickups.md', text: pickupsMarkdown(m) },
    ...m.assets.flatMap((a) => assetFiles(m, a)),
  ];
}

/** The day something happened where the chair is, as 2026-12-20. */
export function localDay(ts) {
  const d = new Date(ts), two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * The folder one meeting's files go in, under `parent`: "2026-12-20 Story Room". The name is chosen
 * once and kept, so renaming a meeting does not scatter its files over two folders.
 */
export function meetingFolder(m, parent) {
  if (!m.filesFolder) {
    const base = `${localDay(m.createdAt)} ${safeName(m.title, 60)}`;
    let name = base;
    for (let n = 2; fs.existsSync(path.join(parent, name)); n++) name = `${base} ${n}`;
    fs.mkdirSync(path.join(parent, name), { recursive: true }); // taken now, so another meeting cannot choose it too
    m.filesFolder = name;
  }
  return path.join(parent, m.filesFolder);
}

/**
 * Write files into the meeting's folder. A file someone has edited since Conclave Studio wrote it is never
 * overwritten: that copy is kept beside the new one, or with the older versions when it is a delivery. `m.written` remembers what was written. Returns the paths that changed.
 */
export function writeFiles(m, dir, files) {
  const written = (m.written ||= {});
  const changed = [];
  for (const f of files) {
    const file = path.join(dir, ...f.path.split('/'));
    const now = digest(f.text);
    let had = null;
    try { had = digest(fs.readFileSync(file)); } catch { /* not there yet */ }
    if (had === now) { written[f.path] = now; continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (had && had !== written[f.path]) {
      changed.push(keepEdited(dir, f.path));
    }
    fs.writeFileSync(file, f.text);
    written[f.path] = now;
    changed.push(f.path);
  }
  return changed;
}

/** Set aside a file someone has edited. An edited delivery goes with the older versions, so one copy stays live. */
function keepEdited(dir, rel) {
  const file = path.join(dir, ...rel.split('/')), { dir: at, name, ext } = path.parse(file);
  const to = path.basename(at) === 'assets' ? path.join(at, '_superseded') : at;
  fs.mkdirSync(to, { recursive: true });
  let kept;
  for (let n = 1; !kept || fs.existsSync(kept); n++) kept = path.join(to, `${name} (edited${n > 1 ? ` ${n}` : ''})${ext}`);
  fs.renameSync(file, kept);
  return path.relative(dir, kept).split(path.sep).join('/');
}

/** Take away files of Conclave Studio's own that no longer apply. One that someone has edited is set aside instead. */
export function clearFiles(m, dir, rels) {
  const changed = [];
  for (const rel of rels) {
    const file = path.join(dir, ...rel.split('/'));
    let had = null;
    try { had = digest(fs.readFileSync(file)); } catch { continue; }
    if (had === m.written?.[rel]) { fs.rmSync(file); changed.push(rel); } else changed.push(rel, keepEdited(dir, rel));
    if (m.written) delete m.written[rel];
  }
  return changed;
}

// ---- a small .zip writer, so a paired iPad or a browser-driven chair can take the whole record in one file

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Files ({path, text}) as one .zip Buffer. Names are UTF-8. */
export function zip(files, when = new Date()) {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [], dirs = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.path, 'utf8'), raw = Buffer.from(f.text, 'utf8'), data = zlib.deflateRawSync(raw);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc32(raw), 14);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    parts.push(h, name, data); dirs.push(c, name);
    at += h.length + name.length + data.length;
  }
  const dir = Buffer.concat(dirs);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
