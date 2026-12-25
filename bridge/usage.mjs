// How many calls each AI app has answered lately, and how many it answered before it last hit a usage limit on
// this PC. The apps do not say how much is left, so this is an estimate, and it only sees Conclave Studio's calls.
const WINDOW = 5 * 3600000; // the apps' session limits run over about five hours
const NEAR = 0.8;           // warn from this share of the calls that reached the limit last time
const FEWEST = 5;           // a limit met after fewer calls than this was reached by other use of the app

export class Usage {
  constructor() { this.apps = new Map(); }

  add(provider, { ok, reason = null, ts = Date.now() } = {}) {
    if (!provider || provider === 'demo') return;
    let a = this.apps.get(provider);
    if (!a) this.apps.set(provider, a = { calls: [], from: 0, stop: null });
    if (ok) { a.calls.push(ts); if (a.calls.length > 4000) a.calls.splice(0, 1000); return; }
    if (reason !== 'limit') return;
    const calls = this.since(a, ts);
    if (calls >= FEWEST) a.stop = { calls, at: ts };
    a.from = ts; // a new allowance starts once the app answers again
  }

  since(a, now) { const from = Math.max(now - WINDOW, a.from); return a.calls.filter((t) => t > from && t <= now).length; }

  /** Read back from the diagnostics log, so a restart does not forget. */
  load(text) {
    for (const line of String(text).split('\n')) {
      if (!line.includes('"event":"call"')) continue;
      try { const x = JSON.parse(line); this.add(x.provider, { ok: x.ok, reason: x.reason, ts: Date.parse(x.t) }); } catch { /* a cut-off line */ }
    }
  }

  /** {calls, stop: {calls, at} | null, near}. `next` is how many calls are about to be made. */
  of(provider, next = 0, now = Date.now()) {
    const a = this.apps.get(provider);
    if (!a) return { calls: 0, stop: null, near: false };
    const calls = this.since(a, now);
    return { calls, stop: a.stop, near: !!a.stop && calls > 0 && calls + next >= a.stop.calls * NEAR };
  }
}
