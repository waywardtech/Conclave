// Google Drive for Conclave. Uses the browser's own Google sign-in (chrome.identity), so there's no password
// prompt when the profile is already signed in to Google. Scope is drive.file: Conclave can only see files it
// creates itself, not the rest of your Drive.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export function getToken(interactive = false) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive, scopes: [SCOPE] }, (token) => {
      if (chrome.runtime.lastError || !token) reject(new Error(chrome.runtime.lastError?.message || 'Not signed in to Google'));
      else resolve(token);
    });
  });
}

/** Silent check: is there a Google sign-in for this profile that can be used without a prompt? */
export async function driveStatus() {
  try {
    const token = await getToken(false);
    const r = await fetch(`${API}/about?fields=user(emailAddress)`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) return { connected: false, error: `Drive returned ${r.status}` };
    const j = await r.json();
    return { connected: true, email: j.user?.emailAddress || null };
  } catch (err) {
    return { connected: false, error: err.message };
  }
}

/** Interactive connect: shows Google's account chooser only if the profile isn't signed in. */
export async function connectDrive() {
  await getToken(true);
  return driveStatus();
}

async function authed(url, opts = {}) {
  const token = await getToken(false);
  const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    throw new Error(`Drive ${r.status}: ${body.slice(0, 200)}`);
  }
  return r;
}

/** One folder per meeting, created once and remembered on the meeting record. */
export async function ensureMeetingFolder(meeting) {
  if (meeting.drive?.folderId) return meeting.drive;
  const name = `Conclave · ${meeting.title} · ${new Date(meeting.createdAt || Date.now()).toISOString().slice(0, 10)}`;
  const r = await authed(`${API}/files?fields=id,webViewLink`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }),
  });
  const j = await r.json();
  meeting.drive = { folderId: j.id, url: j.webViewLink || `https://drive.google.com/drive/folders/${j.id}`, name };
  return meeting.drive;
}

/** Upload text as a file in the meeting folder. Pass asDoc to have Drive convert it to a Google Doc. */
export async function uploadText(folderId, name, text, { mime = 'text/markdown', asDoc = false } = {}) {
  const boundary = 'conclave' + Math.random().toString(36).slice(2);
  const meta = { name, parents: [folderId], ...(asDoc ? { mimeType: 'application/vnd.google-apps.document' } : {}) };
  const body = [
    `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(meta),
    `--${boundary}`, `Content-Type: ${mime}; charset=UTF-8`, '', text,
    `--${boundary}--`, '',
  ].join('\r\n');
  const r = await authed(`${UPLOAD}/files?uploadType=multipart&fields=id,webViewLink,name`, {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  });
  return r.json();
}

/** Current name, link, modified time and thumbnail for files Conclave created. */
export async function fileInfo(fileIds) {
  const out = [];
  for (const id of fileIds) {
    try {
      const r = await authed(`${API}/files/${encodeURIComponent(id)}?fields=id,name,mimeType,webViewLink,thumbnailLink,modifiedTime`);
      out.push(await r.json());
    } catch (err) {
      out.push({ id, error: err.message });
    }
  }
  return out;
}

/** The full meeting record, saved as one file in the meeting's folder. Updates the same file each time. */
export async function saveBackup(folderId, meeting, fileId = null) {
  const boundary = 'conclave' + Math.random().toString(36).slice(2);
  const name = `conclave-meeting-${meeting.id}.conclave.json`;
  const meta = fileId ? { name } : { name, parents: [folderId] };
  const content = JSON.stringify({ format: 'conclave-meeting', formatVersion: 1, backedUpAt: new Date().toISOString(), ...meeting });
  const body = [
    `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(meta),
    `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', content,
    `--${boundary}--`, '',
  ].join('\r\n');
  const url = fileId
    ? `${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,modifiedTime`
    : `${UPLOAD}/files?uploadType=multipart&fields=id,modifiedTime`;
  const r = await authed(url, { method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  return r.json();
}

/** Every meeting backup this extension has written, found by name. */
export async function listBackups() {
  const q = encodeURIComponent("name contains '.conclave.json' and trashed = false and mimeType != 'application/vnd.google-apps.folder'");
  const r = await authed(`${API}/files?q=${q}&fields=files(id,name,modifiedTime)&pageSize=200`);
  return (await r.json()).files || [];
}

export async function downloadFile(fileId) {
  const r = await authed(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  return r.text();
}
