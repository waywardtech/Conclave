# Troubleshooting

Each entry is a failure that has been observed, either with the real apps or in Edge Conclave Studio's own
tests, with the cause and the fix. Most likely first. The diagnostics log
(`%APPDATA%\Conclave\logs\edge-conclave-studio.log`, linked from the Save folder card) records each call's app,
purpose, time and result, which is usually enough to tell which of these you have hit.

---

## A seat says its app "is not signed in"

**Symptom.** The seat's card and the room show, for example:
`Codex failed (exit 1): ERROR: unexpected status 401 Unauthorized … Codex is not signed in on this computer`.
Gemini CLI reports `Please set an Auth method`; Claude Code reports `Invalid API key · Please run /login`.

**Cause.** The app is installed (so the home screen shows ✓) but has never been signed in for this
Windows user. `--version`, which the home screen runs, does not need a sign-in; a real turn does.
Codex takes about 15 seconds to give up, because it retries the connection five times first.

**Fix.** Open a terminal, run the app (`claude`, `codex` or `gemini`), complete its sign-in, and
exit. Then press **Test** next to the app on the home screen, and **Retry** on the seat.

---

## A seat is "sitting out after failed turns"

**Cause.** Its turn failed twice in a row, or its app could not be found. Conclave Studio stops calling it
in rounds and votes so the room does not fill with the same error.

**Fix.** Fix the underlying error (usually one of the entries here), then press **Retry** or
**Bring back** on its card, switch it to another app, or @mention it.

---

## "has hit a usage limit"

**Cause.** The subscription behind that app has reached its limit for now.

**Fix.** Wait for the limit to reset, or switch the seat to another app from its card. Smaller turns
help: talk turns without a project folder are the cheapest, and **Words per turn** in Settings
shortens replies.

---

## An app "was not found"

**Cause.** It is not installed, or it is installed somewhere Conclave Studio does not search. On Windows
Conclave Studio looks on `PATH`, in `%APPDATA%\npm` and in `%USERPROFILE%\.local\bin`.

**Fix.** Install it with the command shown on the home screen. If it lives elsewhere, set its full
path in `%APPDATA%\Conclave\config.json`:

```json
{ "providers": { "codex": { "bin": "D:\\tools\\codex.exe" } } }
```

---

## A turn "did not answer within 240s and was stopped"

**Cause.** The app was still working at the time limit. Build turns and long documents take longer.

**Fix.** Raise **Time limit per talk turn** or **Per build turn** on the home screen (up to 30 and
120 minutes). Long build tasks usually go better as several smaller **Assign…** requests.

---

## Double-clicking Edge Conclave Studio.cmd says it is "already running"

That is expected: Conclave Studio opens the room that is already running instead of starting a second
copy. If the message instead says the port is used by another program, close that program, or set
`"port"` in `config.json`.

---

## "Could not save to …" in the room's status bar

**Cause.** The save folder is unavailable: Google Drive for desktop is offline or signed out, the
drive letter changed, or another program held the file. Conclave Studio retries a briefly locked file
automatically and tries again every few seconds after any failure, so nothing is lost while the
bridge keeps running.

**Fix.** Bring Google Drive back online, or choose another folder with **Change…** on the home
screen. Conclave Studio writes every meeting to the new folder at once.

---

## An iPad or iPhone cannot connect

- **The pairing page appears instead of the room.** The device is not paired, or **Unpair all
  devices** was pressed. Scan the current code on the PC again.
- **Nothing loads.** Windows Firewall blocked Node.js on the private network. Allow it in Windows
  Security → Firewall → Allow an app, for **Private** networks. Also check that both devices are on
  the same Wi-Fi.
- **Minutes or exports open a page that asks to pair.** A home-screen web app keeps its own cookies,
  separate from Safari. Open minutes from the room's **Minutes** sheet, which stays inside the app.

---

## An older app rejects a flag

**Symptom.** One failed turn mentioning `unknown option` or `unexpected argument`, after which the
seat works.

**Cause.** That app version predates a flag Conclave Studio uses (for example Claude Code's `--tools`).
Conclave Studio retries with long-standing flags and keeps using them until it restarts. Turns may be
larger than usual. Updating the app (`npm install -g <package>`) restores the lighter configuration.

---

## Undo says it "could not undo it cleanly"

**Cause.** Later changes touched the same lines, so `git revert` would conflict. Conclave Studio aborts the
revert and leaves the folder exactly as it was.

**Fix.** Undo the later build turns first (newest first), or resolve it in git yourself.

---

## The room shows "Reconnecting to Conclave Studio…"

The page lost its connection to the bridge: the Conclave Studio window was closed, the PC went to sleep, or
the network dropped. It reconnects on its own when the bridge is back. Turns that were running when
the bridge closed were stopped, and the meeting was saved first.
