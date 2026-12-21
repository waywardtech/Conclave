// The local working copy: when an AI app's sandbox cannot use the chosen project folder (a cloud drive,
// for example), seats work in a copy on this PC's own disk and this module keeps the two in step.
// Conclave Studio is an ordinary program, so it can read and write the cloud folder like any other.
//
// The project folder stays the source of truth, and nothing is ever lost:
//   - a file changed on one side is copied to the other
//   - a file changed on both sides stays as it is in the project folder, and the seat's version is put
//     beside it under a new name
//   - before a file is removed from or replaced in the project folder, the old one is kept in `keepDir`
// Git stays in the project folder: `.git` is never copied, and checkpoints are made there.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const SKIP_DIRS = /^(\.git|node_modules|\.venv|venv|__pycache__|\.next|dist|build|\.cache)$/i;
// Google's own documents are only links on disk and cannot be read as files; the rest is system clutter
const SKIP_FILES = /^conclave-check-[\w-]+\.txt$|(\.(gdoc|gsheet|gslides|gform|gdraw|gmap|gsite|gtable|glink|gjam|gscript|gshortcut)$)|^(desktop\.ini|thumbs\.db|\.ds_store)$|^~\$|\.tmp$|\.(tmp\.drivedownload|tmp\.driveupload)$/i;
export const MAX_FILE = 100 * 1024 * 1024;  // one file
export const MAX_TOTAL = 500 * 1024 * 1024; // everything copied into one working copy
const MAX_FILES = 5000;

const slash = (p) => p.split(path.sep).join('/');
const sum = async (file) => createHash('sha1').update(await fs.readFile(file)).digest('hex');
const statOf = async (file) => { try { const s = await fs.stat(file); return s.isFile() ? { size: s.size, mtime: s.mtimeMs } : null; } catch { return null; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Every file under a folder: Map of relative path → {size, mtime}. Links are not followed. Throws if the
 * folder cannot be read. `partial` is set when it stopped early, so a file it did not reach is not taken for deleted.
 */
async function scan(root) {
  const out = new Map();
  const walk = async (dir, depth) => {
    if (depth > 12) { out.partial = true; return; }
    const entries = await fs.readdir(dir, { withFileTypes: true }); // a folder that cannot be read must not look empty
    for (const e of entries) {
      if (out.size >= MAX_FILES) { out.partial = true; return; }
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.test(e.name)) await walk(p, depth + 1); continue; }
      if (!e.isFile() || SKIP_FILES.test(e.name)) continue;
      const st = await statOf(p);
      if (st) out.set(slash(path.relative(root, p)), st);
    }
  };
  await walk(root, 0);
  return out;
}

/** Copy one file, retrying while Google Drive or antivirus holds it. */
async function copy(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  for (let i = 0; ; i++) {
    try { await fs.copyFile(from, to); return; } catch (e) {
      if (i >= 4 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      await sleep(80 * (i + 1));
    }
  }
}

/** A free name beside `rel`: "Scene 3 (Bo's version).md", then "… 2" and so on. */
async function besideName(root, rel, tag) {
  const { dir, name, ext } = path.posix.parse(rel);
  for (let n = 1; ; n++) {
    const cand = path.posix.join(dir, `${name} (${tag}${n > 1 ? ` ${n}` : ''})${ext}`);
    if (!(await statOf(path.join(root, cand)))) return cand;
  }
}

const same = (st, was) => !!st && !!was && st.size === was.size && st.mtime === was.mtime;

/**
 * Bring the project folder (`home`) and the working copy (`work`) into step.
 * `state` is what both sides looked like after the last sync ({files: {rel: {home, work, sum}}}); it is
 * updated in place, so the caller can save it. Resolves what happened; one bad file never stops the rest.
 */
export async function syncFolders({ home, work, state, keepDir, seatTag = "the seat's version", limits = {} }) {
  const maxFile = limits.maxFile ?? MAX_FILE, maxTotal = limits.maxTotal ?? MAX_TOTAL;
  const r = { in: [], out: [], removed: [], conflicts: [], tooBig: [], errors: [], refilled: false };
  const known = (state.files ||= {});
  const H = await scan(home);
  let W;
  try { W = await scan(work); } catch { W = new Map(); }
  const names = Object.keys(known);
  // a cloud drive that has dropped out can show an empty folder: stop rather than empty the working copy too
  if (names.length > 1 && !names.some((n) => H.has(n))) throw Object.assign(new Error('the project folder looks empty'), { code: 'EMPTIED' });
  // A working copy that has been emptied (a clean-up tool, a deleted temp folder) is filled again;
  // it must never look like a seat deleting the project.
  const goneHere = names.filter((n) => !W.has(n) && H.has(n));
  if (names.length && goneHere.length === names.filter((n) => H.has(n)).length && goneHere.length > 1) {
    for (const n of goneHere) delete known[n];
    r.refilled = true;
  }
  await fs.mkdir(work, { recursive: true });
  const at = (root, rel) => path.join(root, ...rel.split('/'));
  // `from` is the side just copied and how it looked before the copy: if a seat saves the file again while
  // it is being copied, the next sync sees a newer file than the one noted here and copies it once more
  const settle = async (rel, digest, from = null, seen = null) => {
    const h = from === 'home' ? seen : await statOf(at(home, rel)), w = from === 'work' ? seen : await statOf(at(work, rel));
    if (h && w) known[rel] = { home: h, work: w, sum: digest || await sum(at(from === 'work' ? home : work, rel)) };
    else delete known[rel];
  };
  const keep = async (rel) => { if (keepDir) await copy(at(home, rel), at(path.join(keepDir, new Date().toISOString().replace(/[:.]/g, '-')), rel)); };
  // a file whose time changed but whose content did not (Drive does this after an upload) has not changed
  const changed = async (root, rel, st, was, digest) => {
    if (!st) return !!was;
    if (!was) return true;
    if (same(st, was)) return false;
    return st.size !== was.size || (await sum(at(root, rel))) !== digest;
  };

  let total = 0;
  for (const st of W.values()) total += st.size;
  // small files first, so a few large ones cannot crowd out the scripts and briefs
  const all = [...new Set([...H.keys(), ...W.keys(), ...Object.keys(known)])]
    .sort((a, b) => (H.get(a)?.size ?? 0) - (H.get(b)?.size ?? 0) || a.localeCompare(b));
  for (const rel of all) {
    const h = H.get(rel) || null, w = W.get(rel) || null, was = known[rel];
    try {
      if (h && w && was && same(h, was.home) && same(w, was.work)) continue; // the usual case: nothing to do
      if (was && ((!h && H.partial) || (!w && W.partial))) continue;
      const hc = await changed(home, rel, h, was?.home, was?.sum);
      const wc = await changed(work, rel, w, was?.work, was?.sum);
      if (!hc && !wc) { if (h && w) await settle(rel, was?.sum); continue; }
      if (hc && !wc) {
        if (!h) { await fs.rm(at(work, rel), { force: true }); delete known[rel]; r.in.push({ path: rel, st: 'D' }); continue; }
        if (h.size > maxFile || total - (w?.size || 0) + h.size > maxTotal) { r.tooBig.push({ path: rel, size: h.size }); continue; }
        await copy(at(home, rel), at(work, rel));
        total += h.size - (w?.size || 0);
        await settle(rel, null, 'home', h);
        r.in.push({ path: rel, st: was ? 'M' : 'A' });
        continue;
      }
      if (wc && !hc) {
        if (!w) { await keep(rel); await fs.rm(at(home, rel), { force: true }); delete known[rel]; r.removed.push(rel); r.out.push({ path: rel, st: 'D' }); continue; }
        if (h) await keep(rel);
        await copy(at(work, rel), at(home, rel));
        await settle(rel, null, 'work', w);
        r.out.push({ path: rel, st: h ? 'M' : 'A' });
        continue;
      }
      // both sides changed since the last sync
      if (!h && !w) { delete known[rel]; continue; }
      if (h && w && h.size === w.size && (await sum(at(home, rel))) === (await sum(at(work, rel)))) { await settle(rel); continue; }
      if (!w) { await copy(at(home, rel), at(work, rel)); await settle(rel, null, 'home', h); r.in.push({ path: rel, st: 'M' }); continue; } // deleted here, edited there: the edit wins
      if (!h) { await copy(at(work, rel), at(home, rel)); await settle(rel, null, 'work', w); r.out.push({ path: rel, st: 'A' }); continue; }
      const beside = await besideName(home, rel, seatTag);
      await copy(at(work, rel), at(home, beside));
      await copy(at(home, rel), at(work, rel));
      await copy(at(home, beside), at(work, beside));
      await settle(rel); await settle(beside);
      r.conflicts.push({ path: rel, kept: beside });
      r.out.push({ path: beside, st: 'A' });
    } catch (e) { r.errors.push({ path: rel, error: e.code || e.message }); } // left as it was: tried again at the next sync
  }
  return r;
}
