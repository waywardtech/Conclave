# Testing

## Automated tests

```
npm test
```

Runs on every push and pull request (GitHub Actions, Ubuntu, Node 22, Chromium through
Playwright). The suites start the real bridge and drive the real room in Chromium; only the AI apps
are replaced, by stand-ins (`bridge/test/fake-ai.mjs`) that reply in each real app's output format,
including the way each fails when it is not signed in.

| Suite | Checks | Covers |
|---|---|---|
| `bridge/test/unit-digest.mjs` | unit | Prompt-size limits: whiteboard, long messages, newest message always kept |
| `bridge/test/unit-minutes.mjs` | unit | Rebuilding a meeting from minutes (skips when the private sample files are absent) |
| `bridge/test/unit-files.mjs` | 80 | Files without a browser: the working copy in step with a folder (both ways, changes on both sides, deletions, a drive that goes away), finding the message a delivery is really in, versions, deliveries and the full record as files, an edited file kept, the .zip, the switch to a copy when a sandbox fails, links into the copy turned into places in the project, minutes read back, one live copy after ten redeliveries from two seats, comparing versions, held edits, and retiring a delivery |
| `bridge/test/unit-room.mjs` | 169 | The engine with a scripted stand-in: switching a seat's app with a handoff note (from the old app, or from the record when it is failing), refusals while a seat is mid-turn, dismissing and readmitting, role changes, facilitator hand-over, stance, swaps and Back to usual role, flipchart pages ([[PAGE]], [[NEXT]] opening a page, the chair's page controls, older whiteboards), work lines, action owners and [[DONE]], the facilitator's numbered lists and file list, [[FILE]] states, rounds without the chair, pauses for [[ASK]], passes and the round limit, @mention answers that stop there, the persona library, sigils and the disclaimer, minutes with pages and dismissed seats; then a room set up like a real review panel: a facilitator on Demo flagged once with a stand-in, `@Briar Patch` not taken as `@Briar`, actions for a seat that cannot work left unowned with a note, one list item per reply, repeats backing the item there, the full list, `[[MERGE]]`, dismissed seats' actions handed back, the workload line, time on an agenda item (roll calls not counted), the facilitator's nudge, the pause with Move on and Stay on it, and the notice when written work is asked of a room that cannot write files; then an 18-seat room: its agenda and list limits, archiving, the chair's vote controls, and an adjourn that stops queued turns and marks late ones; the warning before a limit, signatures, answers in the chat, and the agenda asking before it moves |
| `bridge/test/run.mjs` | 43 | App output formats (including Antigravity CLI's stream-json), multi-line prompts, the Antigravity seat's deny rules and that it never builds, time limit, cancel, errors with Retry, roll call, the three-round default, floor rules, @mentions, summaries, whiteboard, tags, votes, the loop cap, adjourn, minutes, resume, restart, Conclave 1 import |
| `bridge/test/build.mjs` | 35 | Formats and fast starts, project folders and the picker, build seats per app, git checkpoints, status and progress tags, the time box, two-thirds votes, the lobby and its network copy, the blank start |
| `bridge/test/ready.mjs` | 76 | The check before Convene: signed-out and refused apps, an app out of credits, signing in again without a restart, answers remembered, a folder that Codex's sandbox cannot use, Gemini's folder trust; then a meeting in a working copy, deliveries as files, versions, export and .zip, a vote with a busy seat, archiving, adjourn, and an edit that waits for the chair |
| `bridge/test/ios.mjs` | 42 | iPhone 15 Pro (portrait and landscape) and iPad Pro 11 (portrait and landscape): layout, 44-point touch targets, 16-pixel fields, tab bar, sheets, dark mode; pairing security |
| `bridge/test/qa.mjs` | 62 | Real error formats and sign-in hints, credits and usage limits, a connector's sign-in error told apart from the app's own, crashes and running out of memory, no meeting text in an error, Claude's tool sets per turn, the flag fallback, Stop, seats that sit out, deleting a running meeting, Undo, minutes round trip, two-thirds edge cases, time-box reminders, the diagnostics log, a second launch, clean shutdown, and a room that keeps selections and half-typed fields while seats reply |

The check counts are the `check(…)` calls in each file; several run in loops.

## Validation against the real apps

| What | Evidence | Date |
|---|---|---|
| Claude Code 2.1.337 flags (`-p`, `--output-format json`, `--safe-mode`, `--strict-mcp-config`, `--tools`, `--append-system-prompt`, `--disallowedTools`, `--permission-mode acceptEdits`) | Help output and live calls in a Linux container | 2026-12-06 |
| Claude Code token overhead per configuration | Measured `usage` fields of live one-word calls (see [ARCHITECTURE.md](docs/ARCHITECTURE.md#keeping-turns-small)) | 2026-12-06 |
| Claude Code end to end through the bridge | A one-seat Think Tank meeting: roll call (2.4 s) and one turn (3.0 s) that used `[[PROPOSE]]` correctly | 2026-12-06 |
| Codex CLI 0.174.0 flags (`exec`, `--sandbox`, `--skip-git-repo-check`, `--color`, `--output-last-message`, `-m`, `-` for stdin) | Help output | 2026-12-06 |
| Codex not signed in | Exit 1 after about 16 s with a 401 error, captured and used as a test fixture | 2026-12-06 |
| Gemini CLI 0.72.0 flags, headless stdin, `--output-format json`, `--approval-mode` | Help output and source of the installed package | 2026-12-06 |
| Gemini CLI headless approvals | Source confirms tools needing approval are refused, not waited on | 2026-12-06 |
| Gemini not signed in | Exit 41 with a JSON error on stderr, captured and used as a test fixture | 2026-12-06 |
| Antigravity CLI 1.5.22 flags (`--input-format stream-json`, `--output-format stream-json`, `--settings`, `--model`, `--mode`) and the stream-json message shape | Help output and live calls on Windows; `-p` takes the prompt as an argument and does not read stdin, so stdin goes through stream-json | 2026-12-07 |
| Antigravity CLI headless permissions | Live calls on Windows: shell commands are auto-denied in every mode; file writes are allowed by default, including outside the working folder; `--settings` deny rules block `write_file`, `read_url` and `command`; a deny rule wins over an allow rule, so writes cannot be fenced to one folder; `search_web` is not blocked by these rules | 2026-12-07 |
| Conclave 2.3.0 room features with the built-in Demo seats | In the room on Windows (Chromium in the Claude desktop app): persona sigils on seats, work lines, two rounds then the "waiting for you" banner, a not-connected app greyed out in the picker and named in the status bar, a seat moved from Demo to Antigravity CLI with its handoff note and notice, the Flipchart, Work and Files tabs. No real AI app answered a turn in this check | 2026-12-08 |
| Conclave 2.3.0 panel fixes with Demo seats | In the room on Windows (Chromium in the Claude desktop app): two Demo seats with 20 rounds paused after 24 replies on agenda item 1 with the "Time to move on?" banner and the reply count in the status bar; **Move on** closed the item, turned to a page for the next one and carried on. A Demo facilitator beside a Codex seat was flagged in the room and the status bar; its **Make Doer facilitator** button handed the role over and cleared the warning. Codex answered only the roll call | 2026-12-08 |
| Conclave 2.3.0 rerun of the Poudre Trail adviser panel with real apps | On Windows 10, installed copy: four Antigravity CLI 1.5.27 seats, Pavel and Doer on Codex CLI 0.163.0, Briar (facilitator) on the Demo app. The "facilitator is not answering" warning appeared once; after Briar was dismissed, Doer was added and made facilitator. Asking for full reports gave the "nobody can write files" notice. The working list held at 25 with merges by Doer, and all six agenda items were closed by the room after drift notes, with no chair intervention (the original run never left item 1). Briar's handed-back action showed no owner. Not covered: Antigravity hit its usage quota during item 6, so four seats sat out the release decision, and the later chair messages were not replayed. Problems found and fixed afterwards in the repo (not yet run live): two seats trading refinements after the agenda ended, a duplicate flipchart page, a repeated "list is full" note, and Claude Code showing as connected while signed out. | 2026-12-08 |
| Antigravity CLI 1.5.25 through Conclave Studio's `ask()` | Live calls on Windows: connection test (OK, 5.2 s); read turn read a file in the project folder (7.9 s); a build turn was downgraded and its write refused; a shell attempt refused; a multi-line prompt with quotes, `%PATH%` and `^` arrived intact | 2026-12-07 |
| Codex CLI 0.163.0 on a Google Drive folder | Live calls on Windows 10, with the project folder on Google Drive for desktop (`G:`): `workspace-write` could not read or write, failing with `helper_unknown_error: setup refresh had errors` after about 16 s. The same task worked in a folder on the PC's own disk with a curly apostrophe in its name | 2026-12-20 |
| Conclave Studio 2.3.1 on a Google Drive folder, with real apps | On Windows 10, run from the repository: Codex CLI 0.163.0 (builds) and Antigravity CLI 1.6.1, in a temporary Drive folder with spaces, a dash, an accent and a curly apostrophe in its name. The check found that Codex needed a copy and that Antigravity could read the folder (43 s in all, first time). In a meeting started without the copy, Codex's failure was caught about 10 s after the roll call, the copy was made, and the build turn finished; its file appeared on Drive 31 to 34 s after it was asked for. An edit made on Drive between turns reached the next turn. A report from Antigravity was saved to the Drive folder as Markdown, and Adjourn wrote the full record there. Run twice; the second run also confirmed that links into the copy are rewritten | 2026-12-20 |
| Signed-out and refused apps in 2.3.1 | On Windows 10: Claude Code 2.1.302 without a sign-in (`Not logged in`) and Gemini CLI 0.74.1 with a personal Google account (`This client is no longer supported`). Both were caught by the check in 6.7 s with the right advice, and the meeting was refused | 2026-12-20 |
| Gemini CLI 0.74.1 `--skip-trust` | Listed in the help output and accepted. A successful turn with it is not recorded, because Google refused the account | 2026-12-20 |
| 2.3.1 with the record of a real 18-seat meeting | On a copy of the record, on Windows 10 (Chromium in the Claude desktop app). The asset log went from 53 entries to 42, with titles opening the full text, and Export files wrote 53 files. Resumed with Demo seats: a round of 18, a roll call of 18 in 7.4 s, and an adjourn in the middle of a round that marked the one late reply. No real AI app answered in this check | 2026-12-20 |
| The limit of four apps at a time in 2.3.1, with real apps | On a Windows 10 PC with 24 GB, run from the repository: 18 seats with no project folder, eight on Codex CLI 0.179.0, four on Claude Code 2.1.302 and six on Antigravity CLI 1.6.2. The trial started two roll calls together by mistake, so up to eight apps ran at once. All 36 answers arrived in 61 s, and spare memory went from 5.2 GB to 3.3 GB at its lowest. The same mix of apps had lost six seats the day before, when all 18 started in the same second. One short call each used about 760 MB (Codex), 400 MB (Claude Code) and 160 MB (Antigravity CLI) | 2026-12-22 |
| A full 18-seat meeting in 2.3.1, with real apps | On Windows 10, installed copy, with a project folder on the PC's own disk and no seats building: seven seats on Claude Code 2.1.302, five on Codex CLI 0.179.0 and six on Antigravity CLI 1.6.2. Taken from the diagnostics log and the saved meeting. The first sitting made 418 calls in 47 minutes; two failed, both Claude Code turns stopped at the 240 s limit. All 18 seats voted in both votes, all eight agenda items were closed, and Adjourn saved the record. The meeting was resumed three times that evening: first Codex ran out of credits (12 failed calls), then Claude Code reached its session limit (14 failed calls), and the last sitting had no failures. In all, 544 of 572 calls were answered. Neither limit was explained by 2.3.1; both messages were captured and used as test fixtures | 2026-12-22 |
| 2.3.2 with real Claude Code seats | On Windows 10, run from the repository, in a temporary folder on the PC's own disk: two seats on Claude Code 2.1.302, six calls, no failures. A seat allowed to change files for one task created the file, and its next turn was read-only. One reply with two pieces became two files. A seat opened a saved delivery by its path and quoted it, and seats followed a recorded ruling and called it hypothetical. A question about that ruling, which the task told the seat to ask, still went to the chair | 2026-12-23 |

| 2.3.2 in a production run with real apps | On Windows 10, installed copy: 10 seats, four on Claude Code, three on Codex CLI and three on Antigravity CLI, from the run's own test log, the saved meeting and the diagnostics log. No seat was lost at the roll call and no long audit timed out. Claude Code met its usage limit after 39 calls, and Retry worked once it had reset. Rulings, queued work and Adjourn worked. The run found the duplicate files, silent changes and other items fixed in 2.3.3 | 2026-12-23 |
| 2.3.3 with real Claude Code seats | On Windows 10, run from the repository, in a temporary folder: two seats on Claude Code, in two short trials. In the first, a correct edit was held because the seat's opening remarks had been saved as part of the piece. After the fix, the second trial gave one live file, one change shown as listed, and a signature marked out of date | 2026-12-24 |
| 2.3.3 with the record of the 10-seat run | On a copy of the record: every redelivery was compared in under a second. A deletion that the review had found by hand was flagged as unlisted | 2026-12-24 |

## Not yet validated

Stated plainly so that nobody mistakes the automated record for more than it is:

- A signed-in **Gemini CLI** turn. Its parsing is tested against its documented output format, not against
  a live answer. The account used for testing is refused by Google.
- **Claude Code and Gemini CLI on a Google Drive folder,** and other cloud drives such as OneDrive and Dropbox.
  If an app fails there, the check should switch to a copy as it does for Codex; that has not been seen live.
- **Signing in to Claude Code during a meeting and pressing Retry,** with the real app. The stand-in covers it.
- **The vote controls (Skip, Vote now, Close vote now) and archiving, with real AI apps.** They were run with Demo
  seats and stand-ins. The 18-seat meeting above did not need them.
- **2.3.3 in a full meeting with real AI apps,** and with Codex or Antigravity seats: the comparison and held edits,
  signatures, the warning before a limit, building seats that save deliveries themselves, and closing actions at adjourn.
- **Moving seats off an app that has run out, Pause, and resuming with some seats,** with real AI apps.
- **The advice for an app that is out of credits or at its session limit,** with a real app. The stand-in repeats the
  messages captured from the real ones.
- **The new messages for an app that crashes or runs out of memory,** with a real app. The stand-in covers the
  second, and the first is tested on its own.
- A **Windows** run of the full automated suite: most of its stand-in apps are shell scripts, so it runs on
  Linux (CI, or WSL). `unit-files.mjs` and `unit-room.mjs` need no stand-in apps and also pass on Windows 10.
- A **physical iPhone or iPad**. Layouts are tested in Chromium's device emulation, not Safari on
  a device; Dynamic Type sizing (`-apple-system-body`) is a WebKit feature the emulation does not
  exercise.
- **Codex on native Windows** in `workspace-write` beyond the short build turns recorded above.
- **Multi-day meetings and time boxes** beyond the automated scenarios.
- **The 2.3.0 room features with real AI apps:** whether real seats use [[DID]], [[DOING]],
  [[NEXTUP]], [[ASK]], [[PAGE]], [[DONE]] and [[FILE]] as briefed; the quality of a real app's
  handoff note; how many rounds real meetings run before pausing; and the token cost of the
  facilitator's longer prompt (open lists and up to 80 file lines); whether real seats keep to one
  list item per reply, use [[MERGE]], and close an agenda item when nudged; and whether the drift
  limit (four rounds, at least 12 replies) suits real meetings. The Dismiss and Back to usual
  role confirmations were exercised by the engine checks, not by clicking in a browser.

Add results to the table above as they are observed, with the date and the app versions.
