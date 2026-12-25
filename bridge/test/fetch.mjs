// fetch for the tests, with a new connection for every request. The server closes a connection that has been idle for a
// few seconds. When a slow disk blocks the test for that long, reusing the old connection fails with ECONNRESET.
export const fetch = (url, options = {}) => globalThis.fetch(url, { ...options, headers: { ...options.headers, connection: 'close' } });
