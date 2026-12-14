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
| `bridge/test/unit-room.mjs` | 93 | The engine with a scripted stand-in: switching a seat's app with a handoff note (from the old app, or from the record when it is failing), refusals while a seat is mid-turn, dismissing and readmitting, role changes, facilitator hand-over, stance, swaps and Back to usual role, flipchart pages ([[PAGE]], [[NEXT]] opening a page, the chair's page controls, older whiteboards), work lines, action owners and [[DONE]], the facilitator's numbered lists and file list, [[FILE]] states, rounds without the chair, pauses for [[ASK]], passes and the round limit, @mention answers that stop there, the persona library, sigils and the disclaimer, minutes with pages and dismissed seats; then a room set up like a real review panel: a facilitator on Demo flagged once with a stand-in, `@Briar Patch` not taken as `@Briar`, actions for a seat that cannot work left unowned with a note, one list item per reply, repeats backing the item there, the full list, `[[MERGE]]`, dismissed seats' actions handed back, the workload line, time on an agenda item (roll calls not counted), the facilitator's nudge, the pause with Move on and Stay on it, and the notice when written work is asked of a room that cannot write files |
| `bridge/test/run.mjs` | 42 | App output formats (including Antigravity CLI's stream-json), multi-line prompts, the Antigravity seat's deny rules and that it never builds, time limit, cancel, errors with Retry, roll call, the three-round default, floor rules, @mentions, summaries, whiteboard, tags, votes, the loop cap, adjourn, minutes, resume, restart, Conclave 1 import |
| `bridge/test/build.mjs` | 35 | Formats and fast starts, project folders and the picker, build seats per app, git checkpoints, status and progress tags, the time box, two-thirds votes, the lobby and its network copy, the blank start |
| `bridge/test/ios.mjs` | 42 | iPhone 15 Pro (portrait and landscape) and iPad Pro 11 (portrait and landscape): layout, 44-point touch targets, 16-pixel fields, tab bar, sheets, dark mode; pairing security |
| `bridge/test/qa.mjs` | 52 | Real error formats and sign-in hints, Claude's tool sets per turn, the flag fallback, Stop, seats that sit out, deleting a running meeting, Undo, minutes round trip, two-thirds edge cases, time-box reminders, the diagnostics log, a second launch, clean shutdown, and a room that keeps selections and half-typed fields while seats reply |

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

## Not yet validated

Stated plainly so that nobody mistakes the automated record for more than it is:

- A signed-in **Codex** or **Gemini CLI** turn. Their parsing is tested against their documented
  output formats, not against a live answer.
- An **Antigravity CLI** seat in a full meeting (roll call, rounds, votes) through the room. The
  provider is checked live through `ask()`; the room is tested with the stand-in.
- A **Windows** run of the automated suites: their stand-in apps are shell scripts, so they run on
  Linux (CI, or WSL). The Antigravity checks above were made on Windows; otherwise the launcher, the
  `.cmd` launcher handling, `taskkill` and the Windows paths are written for Windows but a Windows
  run is not recorded in this repository's evidence.
- A **physical iPhone or iPad**. Layouts are tested in Chromium's device emulation, not Safari on
  a device; Dynamic Type sizing (`-apple-system-body`) is a WebKit feature the emulation does not
  exercise.
- **Codex on native Windows** in `workspace-write`: its sandbox there is the app's own concern.
- **Long meetings** (hundreds of turns, multi-day time boxes) beyond the automated scenarios.
- **The 2.3.0 room features with real AI apps:** whether real seats use [[DID]], [[DOING]],
  [[NEXTUP]], [[ASK]], [[PAGE]], [[DONE]] and [[FILE]] as briefed; the quality of a real app's
  handoff note; how many rounds real meetings run before pausing; and the token cost of the
  facilitator's longer prompt (open lists and up to 80 file lines); whether real seats keep to one
  list item per reply, use [[MERGE]], and close an agenda item when nudged; and whether the drift
  limit (four rounds, at least 12 replies) suits real meetings. The Dismiss and Back to usual
  role confirmations were exercised by the engine checks, not by clicking in a browser.

Add results to the table above as they are observed, with the date and the app versions.
