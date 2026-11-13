// Backup functions against a fake Google API: first save creates, later saves update the same file,
// listing finds backups by name, and download returns the content.
import { saveBackup, listBackups, downloadFile } from '../lib/drive.js';
const calls = [];
globalThis.chrome = { identity: { getAuthToken: (o, cb) => cb('tok') }, runtime: { lastError: null } };
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), method: opts.method || 'GET', body: typeof opts.body === 'string' ? opts.body : null });
  if (String(url).includes('alt=media')) return { ok: true, text: async () => '{"format":"conclave-meeting"}' };
  if (String(url).includes('/files?q=')) return { ok: true, json: async () => ({ files: [{ id: 'bk1', name: 'conclave-meeting-m1.conclave.json' }] }) };
  return { ok: true, json: async () => ({ id: 'bk1', modifiedTime: 'now' }) };
};
const fails = [];
const check = (l, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${l}`); if (!ok) fails.push(l); };
const M = { id: 'm1', title: 'T' };
await saveBackup('fold', M);
check('first save creates the file in the folder', calls.at(-1).method === 'POST' && calls.at(-1).body.includes('"parents":["fold"]'));
await saveBackup('fold', M, 'bk1');
check('later saves update the same file', calls.at(-1).method === 'PATCH' && calls.at(-1).url.includes('/files/bk1'));
check('backup body carries the meeting id in its name', calls.at(-1).body.includes('conclave-meeting-m1.conclave.json'));
const files = await listBackups();
check('backups are found by name', files[0].id === 'bk1' && /conclave-meeting-m1/.test(files[0].name));
const txt = await downloadFile('bk1');
check('a backup can be downloaded', txt.includes('conclave-meeting'));
console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'ALL PASS');
process.exit(fails.length ? 1 : 0);
