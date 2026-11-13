// Conclave service worker: opens the setup screen. All orchestration lives in the
// meeting page (a long-lived extension tab), so nothing here depends on worker lifetime.
async function openOrFocus(path) {
  const url = chrome.runtime.getURL(path);
  const [existing] = await chrome.tabs.query({ url });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

chrome.action.onClicked.addListener(() => openOrFocus('setup.html'));

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') openOrFocus('setup.html');
});
