// Dedicated-worker timers are not subject to Chrome's intensive background-tab throttling,
// so the meeting page keeps polling on time even while you are looking at another tab.
self.onmessage = (e) => { const { id, ms } = e.data; setTimeout(() => self.postMessage(id), ms); };
