// Meetings persist in chrome.storage.local (unlimitedStorage, so attached files fit).
const KEY = (id) => `meeting:${id}`;

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

export async function saveMeeting(m) {
  m.updatedAt = Date.now();
  await chrome.storage.local.set({ [KEY(m.id)]: m });
  const { index = [] } = await chrome.storage.local.get('index');
  const entry = { id: m.id, title: m.title, styleId: m.styleId, createdAt: m.createdAt, updatedAt: m.updatedAt, seats: m.seats.length, status: m.status };
  const next = [entry, ...index.filter((e) => e.id !== m.id)].slice(0, 50);
  await chrome.storage.local.set({ index: next });
}

export async function getMeeting(id) {
  const r = await chrome.storage.local.get(KEY(id));
  return r[KEY(id)] || null;
}

export async function listMeetings() {
  const { index = [] } = await chrome.storage.local.get('index');
  return index;
}

export async function deleteMeeting(id) {
  await chrome.storage.local.remove(KEY(id));
  const { index = [] } = await chrome.storage.local.get('index');
  await chrome.storage.local.set({ index: index.filter((e) => e.id !== id) });
}

export async function getPrefs() {
  const { prefs = {} } = await chrome.storage.local.get('prefs');
  return prefs;
}
export async function setPrefs(p) {
  const prefs = { ...(await getPrefs()), ...p };
  await chrome.storage.local.set({ prefs });
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve({ name: file.name, type: file.type || 'application/octet-stream', size: file.size, dataUrl: r.result });
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}
