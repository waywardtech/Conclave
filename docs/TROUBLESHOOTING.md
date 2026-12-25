# Troubleshooting

Each entry is a failure that has been observed, either with the real apps or in Edge Conclave Studio's own
tests, with the cause and the fix. Most likely first. The diagnostics log
(`%APPDATA%\Conclave\logs\edge-conclave-studio.log`, linked from the Save folder card) records each call's app,
purpose, time and result, which is usually enough to tell which of these you have hit.

---

## Convene says an app is not ready

**Symptom.** The home screen says "Not ready yet: fix this before you convene", with ✗ beside an app.

**Cause.** Before a meeting starts, Conclave Studio makes one real call to each app its seats use, in the
project folder. That app did not answer, and the card shows its own error with what to do.

**Fix.** Do what the card says, then press **Check again**. Or give those seats another app. No restart is needed.

---

## Seats cannot read or save files in a Google Drive folder

**Symptom.** Codex reports `helper_unknown_error: setup refresh had errors`, `CreateProcess … Rejected` or
"File access failed". In version 2.3.0 a build turn could run for many minutes before failing.

**Cause.** Google Drive for desktop shows your files on a virtual drive (often `G:`). Codex's Windows sandbox
cannot work there, seen with Codex CLI 0.163.0 on 20 December 2026. The accents, spaces and curly apostrophes
in the path are not the problem: the same names work in a folder on the PC's own disk.

**Fix.** Nothing, usually. Conclave Studio notices, at setup or at the first turn that fails, and the seats work in a copy
on this PC. The room says so and gives the reason. Files are copied both ways around every turn, so the work appears in the
Drive folder. To switch the copy on yourself, open **Files** and press **Work in a copy on this PC…**.

- **Changed on both sides.** If you and a seat change the same file at the same time, yours stays, and the
  seat's version is put beside it under its own name.
- **Not copied:** Google Docs, Sheets and Slides (on disk they are only links), `.git`, `node_modules` and
  other build folders, single files over 100 MB, and anything past 500 MB or 5,000 files in all. To give seats
  a Google Doc, export it as a file first, or paste its text under **Materials**.
- **Where it is:** `%LOCALAPPDATA%\Conclave\work\<meeting id>\files`.

---

## A seat says its app "is not signed in"

**Symptom.** The seat's card and the room show, for example:
`Codex failed (exit 1): ERROR: unexpected status 401 Unauthorized … Codex is not signed in on this computer`.
Gemini CLI reports `Please set an Auth method`; Claude Code reports `Invalid API key · Please run /login` or
`Not logged in · Please run /login`.

**Cause.** The app is installed but not signed in for this Windows user, or its sign-in has expired. **The
Claude desktop app and the `claude` command sign in separately**, so being signed in to one does not count
for the other. Codex takes about 15 seconds to give up, because it retries the connection five times first.

**Fix.** Open a terminal and sign in: `claude auth login` for Claude Code, or run `codex` or `gemini` and
finish the sign-in there. Then press **Check again** on the home screen, or **Retry** on the seat. Conclave
Studio does not need a restart. If it still says the app is not signed in, compare the program named at the
end of the error with the one your terminal runs (`where.exe claude`): there may be two copies.

---

## A seat crashed, or there was "not enough free memory"

**Message.** `Codex crashed (Windows code 0xC0000409)`, or `Antigravity CLI failed (exit 2): fatal error: runtime:
cannot allocate memory`.

**Cause.** Each seat's app runs on this PC for as long as its turn takes. On one PC, a one-line answer took about
760 MB of memory in Codex, 400 MB in Claude Code and 160 MB in Antigravity CLI. Conclave Studio starts four at a
time, but other programs can leave too little for them. A crash can have other causes too.

**Fix.** Close programs you do not need, then press **Retry** on the seat. Windows also needs free space on its own
drive (usually C:) to extend its memory, so clear some if that drive is nearly full.

## Gemini CLI says "This client is no longer supported"

**Cause.** Google has stopped accepting personal Google accounts in Gemini CLI, seen with version 0.74.1 on
20 December 2026. Signing in again does not help.

**Fix.** Move the seat to **Antigravity CLI** or another app from its card. Antigravity seats read the project
folder and deliver text, but do not build. A Google Cloud or Enterprise account still works in Gemini CLI,
with `GOOGLE_CLOUD_PROJECT` set.

---

## Gemini CLI will not run in an untrusted folder

**Symptom.** Gemini CLI exits with code 55 and mentions a trusted folder.

**Cause.** Gemini CLI only works in folders it has been told to trust.

**Fix.** Tick **Let Gemini CLI trust this folder**, on the home screen or in the room's **Settings**. It applies to the
meeting's folder and to each call. Gemini CLI's own list of trusted folders is not changed.

---

## A seat is "sitting out after failed turns"

**Cause.** Its turn failed twice in a row, or its app could not be found. Conclave Studio stops calling it
in rounds and votes so the room does not fill with the same error.

**Fix.** Fix the underlying error (usually one of the entries here), then press **Retry** or
**Bring back** on its card, switch it to another app, or @mention it.

---

## "has run out of credits or reached its spending limit"

**Message.** `Codex failed (exit 1): ERROR: Your workspace is out of credits`, or `Claude Code failed (exit 1): Credit
balance is too low`.

**Cause.** The account behind that app has no credits left, or has reached the spending limit set for it. Every seat
on that app fails until that changes. Waiting does not usually help.

**Fix.** Add credits or raise the limit, or ask whoever manages the workspace to, then press **Retry** on each seat.
To carry on now, choose an app beside **Move seats** above the message box: every seat on the app that ran out moves
at once. You can also switch one seat at a time from its card.

---

## "has hit a usage limit"

**Message.** For example, `Claude Code failed (exit 1): You've hit your session limit · resets 8:40pm`.

**Cause.** The subscription behind that app has reached its limit for now. Every seat on that app shares it.

**Fix.** Wait for the limit to reset, or switch the seat to another app from its card. Smaller turns
help: talk turns without a project folder are the cheapest, and **Words per turn** in Settings
shortens replies.

---

## An app "may be close to its limit"

**Cause.** The app has answered about 80% as many calls in the last five hours as it had when it last met a limit on this
PC. This is an estimate: the app's use outside Conclave Studio is not counted.

**Fix.** Give it the most important work first, or move its seats to another app with **Move seats**.

---

## A new version of a delivery is waiting

**Cause.** You asked for an edit, and the seat changed something that is not in its list of changes. The last version
stays current.

**Fix.** Press **See changes**. **Accept** makes the new version current, and **Turn down** drops it. Whether a change was
listed is judged from the seat's words, so a change described differently can be held too.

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

## A vote is waiting for one seat

**Cause.** The seat is still busy with a turn, or its app is slow.

**Fix.** Open **Votes**. **Vote now** cancels what the seat is doing and takes its ballot. **Skip** takes the
other ballots first, and **Leave out** then records the seat as absent. **Close vote now** counts the ballots
that are in.

---

## Where are the deliveries?

In `Meetings\<date> <title>` inside the project folder, or in the folder chosen under **Deliveries and
meeting records** on the home screen. A meeting without a project folder uses `exports` in the save folder.
Pieces a seat built itself stay where the seat put them. **Export files** writes everything again at any
time. If you have edited a delivery in the meeting's folder, your version is kept in `assets/_superseded` with "(edited)" in its name.
`manifest.md` lists the current version of each delivery and where it is.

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
