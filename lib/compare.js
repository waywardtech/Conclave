// Compare two versions of a delivery, and say which of the changes the seat did not mention in its own list.
// Pure functions: the bridge uses them when a new version arrives, and the room shows the result.

const STOP = new Set('the and for with from that this was were are has have had not but you your she her his its they them into onto then than when what which who will would can all any one two now new old line lines word words change changed changes changing added removed replaced version section row rows item items text file files only also same still nothing else none touched kept per see via'.split(' '));
const words = (s) => String(s).toLowerCase().normalize('NFKC').replace(/[’‘]/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}'.:-]*[\p{L}\p{N}]|[\p{L}\p{N}]/gu) || [];
const telling = (s) => words(s).filter((w) => !STOP.has(w) && (w.length > 2 || /\d/.test(w)));
const plain = (s) => words(s).join(' ');

// strict on purpose: a heading taken for the seat's list by mistake would hide what changed below it
const LIST_HEAD = /^\s*(?:#{1,6}\s*|\*\*\s*)(?:\d+[.)]\s*)?(?:changes?(?: (?:made|log|list|notes?|in|from|since)\b.*)?|changed(?: lines?)?|lines? (?:i )?(?:touched|changed)|what (?:i )?changed|patch (?:log|list)|edits(?: made)?|revision (?:log|notes?))\b[^\n|]{0,60}$/i;
const isHead = (l) => /^\s*#{1,6}\s+\S/.test(l) || /^\s*\*\*[^*]{2,120}\*\*:?\s*$/.test(l);

/** Split a delivery into its body and the seat's own list of what it changed ("" when there is none). */
export function changeList(text = '') {
  const lines = String(text).split('\n'), body = [], list = [];
  let inList = false, level = 0;
  for (const l of lines) {
    if (isHead(l)) {
      const lv = (l.match(/^\s*(#+)/) || [])[1]?.length || 7;
      if (LIST_HEAD.test(l.replace(/[*:]+\s*$/, ''))) { inList = true; level = lv; list.push(l); continue; }
      if (inList && isHead(l) && lv <= level) inList = false;
    }
    // "Changed: …" or "Lines touched: …" on one line is a list too
    if (!inList && /^\s*(?:\*\*)?(?:changes?(?: made)?|changed|lines? (?:i )?touched|touched)(?:\*\*)?:(?:\*\*)?\s*\S/i.test(l)) { list.push(l); continue; }
    (inList ? list : body).push(l);
  }
  return { body: body.join('\n'), list: list.join('\n').trim() };
}

/** Lines worth comparing: no blank lines or rules, and not the version line under the title. */
const units = (text) => String(text).split('\n').map((l) => l.trim()).filter((l) => l && !/^[-*_=\s|:]+$/.test(l)).filter((l, i) => !(i < 4 && /^[*_#>]/.test(l) && /\bversion\s*\d|\bv\d+\b/i.test(l)));

/** Longest common subsequence of lines, trimmed at both ends first so long documents stay quick. */
function hunks(a, b) {
  let s = 0, ea = a.length, eb = b.length;
  const A = a.map(plain), B = b.map(plain);
  while (s < ea && s < eb && A[s] === B[s]) s++;
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  const n = ea - s, k = eb - s, w = k + 1;
  if (n * k > 2e7) { // two very long texts with little in common: compare them as sets of lines
    const inA = new Set(A), inB = new Set(B);
    return [{ before: a.slice(s, ea).filter((_, i) => !inB.has(A[s + i])), after: b.slice(s, eb).filter((_, i) => !inA.has(B[s + i])), at: s }];
  }
  const t = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = k - 1; j >= 0; j--) t[i * w + j] = A[s + i] === B[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const out = [];
  let i = 0, j = 0, cur = null;
  const open = () => (cur ||= { before: [], after: [], at: s + j });
  while (i < n || j < k) {
    if (i < n && j < k && A[s + i] === B[s + j]) { if (cur) out.push(cur); cur = null; i++; j++; }
    else if (j >= k || (i < n && t[(i + 1) * w + j] >= t[i * w + j + 1])) open().before.push(a[s + i++]);
    else open().after.push(b[s + j++]);
  }
  if (cur) out.push(cur);
  return out;
}

/** In a block of changed lines, pair each old line with the new line most like it, so one edit is one change. */
function pairs(h) {
  if (h.before.length * h.after.length > 250000) return [...h.before.map((x) => ({ before: x, after: '' })), ...h.after.map((x) => ({ before: '', after: x }))];
  const left = h.before.map((x) => ({ x, w: new Set(words(x)) })), out = [];
  for (const y of h.after) {
    const wy = new Set(words(y));
    let best = -1, most = 0.35;
    left.forEach((l, i) => { if (!l) return; let n = 0; for (const w of wy) if (l.w.has(w)) n++; const r = n / Math.max(1, Math.min(wy.size, l.w.size)) * Math.min(1, Math.min(wy.size, l.w.size) / 4); if (r > most) { most = r; best = i; } });
    out.push({ before: best < 0 ? '' : left[best].x, after: y });
    if (best >= 0) left[best] = null;
  }
  for (const l of left) if (l) out.push({ before: l.x, after: '' });
  return out;
}

/** Each separate edit inside one line, as the words it took out and put in. A long line can hold several. */
const edits = (before, after) => hunks(words(before), words(after));

/** The words of `text` in order, as [{ text, changed }], marked where they differ from `other`. */
export function markChanges(other, text) {
  const a = String(other).split(/\s+/).filter(Boolean), b = String(text).split(/\s+/).filter(Boolean), hit = new Set();
  for (const h of hunks(a, b)) h.after.forEach((_, i) => hit.add(h.at + i));
  const out = [];
  b.forEach((w, i) => { const changed = hit.has(i), last = out.at(-1); if (last && last.changed === changed) last.text += ` ${w}`; else out.push({ text: w, changed }); });
  return out;
}

/**
 * What changed between two versions. Each change is {before, after, listed}: `listed` is false when the seat's own
 * list says nothing recognisable about it. A judgement made from the words, so the chair always sees the text itself.
 */
export function compareVersions(oldText, newText, note = '') {
  const was = changeList(oldText), now = changeList(newText);
  const list = [now.list, note].filter(Boolean).join('\n');
  const said = new Set(words(list));
  const changes = hunks(units(was.body), units(now.body)).flatMap(pairs).map((c) => {
    const runs = edits(c.before, c.after);
    if (!runs.length) return null; // punctuation or spacing only
    // Every edit in the line has to be on the list, so a silent one cannot hide beside a listed one. Small words
    // ("not", "is") are in every list, so an edit of those alone counts only when the list is about the same line.
    const about = telling(`${c.before} ${c.after}`);
    const half = (list) => list.length > 0 && list.filter((w) => said.has(w)).length / list.length >= 0.5;
    // The words put in have to be on the list themselves: naming only the word they replaced says nothing about them,
    // and that word may be there for another change.
    const onList = (run) => {
      const put = telling(run.after.join(' ')), all = [...telling(run.before.join(' ')), ...put];
      return all.length ? half(all) && (!put.length || half(put)) : half(about);
    };
    return { ...c, listed: runs.every(onList) };
  }).filter(Boolean);
  return { changes, unlisted: changes.filter((c) => !c.listed).length, hasList: !!list };
}
