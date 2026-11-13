// Drive module against a fake Google API: folder creation, Google Doc conversion, and file info.
import { ensureMeetingFolder, uploadText, fileInfo } from '../lib/drive.js';
const calls = [];
globalThis.chrome = { identity: { getAuthToken: (opts, cb) => cb('fake-token') }, runtime: { lastError: null } };
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), method: opts.method || 'GET', body: typeof opts.body === 'string' ? opts.body : null, auth: opts.headers?.Authorization });
  if (String(url).includes('upload/drive')) return { ok: true, json: async () => ({ id: 'doc1', name: 'Doc', webViewLink: 'https://docs.google.com/document/d/doc1' }) };
  if (opts.method === 'POST') return { ok: true, json: async () => ({ id: 'fold1', webViewLink: 'https://drive.google.com/drive/folders/fold1' }) };
  return { ok: true, json: async () => ({ id: 'f', name: 'x', thumbnailLink: 'https://t', webViewLink: 'w', modifiedTime: 'now' }), text: async () => '' };
};
const fails = [];
const check = (l, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${l}`); if (!ok) fails.push(l); };

const meeting = { title: 'Test meeting', createdAt: Date.UTC(2026, 10, 5) };
const f = await ensureMeetingFolder(meeting);
check('folder is created once and remembered', f.folderId === 'fold1' && (await ensureMeetingFolder(meeting)).folderId === 'fold1');
check('folder request carries the bearer token', calls[0].auth === 'Bearer fake-token');
check('folder is named for the meeting and date', /Conclave · Test meeting · 2026-11-05/.test(calls[0].body));
const d = await uploadText(f.folderId, 'Minutes', '# Hi', { asDoc: true });
const up = calls.find((c) => c.url.includes('upload/drive'));
check('minutes upload converts to a Google Doc in the folder', up.body.includes('application/vnd.google-apps.document') && up.body.includes('"parents":["fold1"]'));
check('upload returns the doc link', d.webViewLink.includes('/document/d/doc1'));
const info = await fileInfo(['abc']);
check('file info returns a thumbnail link for files Conclave made', info[0].thumbnailLink === 'https://t');
console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'ALL PASS');
process.exit(fails.length ? 1 : 0);
