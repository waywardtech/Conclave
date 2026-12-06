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
| `bridge/test/run.mjs` | 38 | App output formats, multi-line prompts, time limit, cancel, errors with Retry, roll call, floor rules, @mentions, summaries, whiteboard, tags, votes, the loop cap, adjourn, minutes, resume, restart, Conclave 1 import |
| `bridge/test/build.mjs` | 35 | Formats and fast starts, project folders and the picker, build seats per app, git checkpoints, status and progress tags, the time box, two-thirds votes, the lobby and its network copy, the blank start |
| `bridge/test/ios.mjs` | 42 | iPhone 15 Pro (portrait and landscape) and iPad Pro 11 (portrait and landscape): layout, 44-point touch targets, 16-pixel fields, tab bar, sheets, dark mode; pairing security |
| `bridge/test/qa.mjs` | 51 | Real error formats and sign-in hints, Claude's tool sets per turn, the flag fallback, Stop, seats that sit out, deleting a running meeting, Undo, minutes round trip, two-thirds edge cases, time-box reminders, the diagnostics log, a second launch, clean shutdown, and a room that keeps selections and half-typed fields while seats reply |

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

## Not yet validated

Stated plainly so that nobody mistakes the automated record for more than it is:

- A signed-in **Codex** or **Gemini CLI** turn. Their parsing is tested against their documented
  output formats, not against a live answer.
- A **Windows** run is not recorded in this repository's evidence. The launcher, the `.cmd`
  launcher handling, `taskkill` and the Windows paths are written for Windows; the automated suites
  run on Linux.
- A **physical iPhone or iPad**. Layouts are tested in Chromium's device emulation, not Safari on
  a device; Dynamic Type sizing (`-apple-system-body`) is a WebKit feature the emulation does not
  exercise.
- **Codex on native Windows** in `workspace-write`: its sandbox there is the app's own concern.
- **Long meetings** (hundreds of turns, multi-day time boxes) beyond the automated scenarios.

Add results to the table above as they are observed, with the date and the app versions.
