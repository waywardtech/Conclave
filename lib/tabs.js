import { ALL_PATTERNS, siteForUrl } from './sites.js';

export function tabMsg(tabId, payload, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('No response from tab (timeout)')), timeout);
    try {
      chrome.tabs.sendMessage(tabId, payload, (res) => {
        clearTimeout(t);
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message));
        else resolve(res);
      });
    } catch (e) { clearTimeout(t); reject(e); }
  });
}

export async function listAiTabs() {
  const tabs = await chrome.tabs.query({ url: ALL_PATTERNS });
  return tabs
    .map((t) => ({ tabId: t.id, windowId: t.windowId, title: t.title || t.url, url: t.url, favIconUrl: t.favIconUrl, site: siteForUrl(t.url) }))
    .filter((t) => t.site);
}

const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

/** Make sure the adapter content script is alive in the tab (tabs opened before install need injection). */
export async function ensureAdapter(tabId) {
  try {
    const r = await tabMsg(tabId, { type: 'ping' }, 2500);
    if (r && r.ok) return r;
  } catch { /* inject below */ }
  await withTimeout(chrome.scripting.executeScript({ target: { tabId }, files: ['content/adapter.js'] }), 5000, 'Tab did not respond to injection (frozen or still loading)');
  return tabMsg(tabId, { type: 'ping' }, 4000);
}

/** Why a tab might be unresponsive: closed, discarded by Memory Saver, frozen, still loading, or navigated off-site. */
export async function tabHealth(tabId) {
  try {
    const t = await chrome.tabs.get(tabId);
    return { exists: true, discarded: !!t.discarded, frozen: !!t.frozen, loading: t.status === 'loading', url: t.url, windowId: t.windowId, active: t.active };
  } catch { return { exists: false }; }
}

/** Briefly bring a tab to the front of its own window so Chrome un-freezes and re-renders it, then restore. */
export async function nudgeTab(tabId, returnTabId, ms = 1200) {
  const t = await chrome.tabs.get(tabId);
  const [prev] = await chrome.tabs.query({ active: true, windowId: t.windowId });
  await chrome.tabs.update(tabId, { active: true });
  await new Promise((r) => setTimeout(r, ms));
  const back = prev && prev.id !== tabId ? prev.id : null;
  if (back) await chrome.tabs.update(back, { active: true }).catch(() => {});
  else if (returnTabId && returnTabId !== tabId) await chrome.tabs.update(returnTabId, { active: true }).catch(() => {});
}

export function waitForTabComplete(tabId, timeout = 30000) {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(listener); clearTimeout(t); resolve(); };
    const listener = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, timeout);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

export async function focusTab(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}
