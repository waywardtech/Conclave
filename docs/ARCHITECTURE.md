# How Edge Conclave Studio works

Edge Conclave Studio is a local web server (the **bridge**) and a browser page (the **room**). The bridge runs the
meeting; the room shows it. Each AI seat is one call to that AI's own command-line app per turn.

```mermaid
flowchart LR
  subgraph Devices
    PC[Browser on the PC<br/>localhost:4317]
    iOS[Paired iPad / iPhone<br/>home network, port 4319]
    Lobby[Read-only lobby<br/>home network, port 4318]
  end
  subgraph Bridge["Bridge (Node.js, bridge/)"]
    S[server.mjs<br/>HTTP API + live events]
    E[engine.mjs<br/>meetings, turns, votes]
    P[providers.mjs + spawn.mjs<br/>run the AI apps]
    St[store.mjs<br/>meetings, minutes, config]
  end
  PC <--> S
  iOS <--> S
  Lobby --> S
  S <--> E
  E --> P
  E --> St
  P -->|prompt on stdin| C[claude -p]
  P -->|prompt on stdin| X[codex exec]
  P -->|prompt on stdin| G[gemini]
  St --> F[(Save folder<br/>e.g. My Drive\Conclave)]
  P -.->|build turns write here| W[(Project folder<br/>optional, with git)]
```

## Components

| File | Responsibility |
|---|---|
| `bridge/server.mjs` | The HTTP API, live updates (server-sent events, coalesced to one per 150 ms per meeting), the static room, the optional network listeners, the diagnostics log, start-up and shutdown |
| `bridge/engine.mjs` | Meetings: creating and importing them, turns, floor rules, cross-talk, protocol tags, votes, summaries, adjourn, Stop, seats that sit out, git checkpoints and Undo, time-box reminders |
| `bridge/providers.mjs` | One adapter per AI app: the exact flags for each kind of turn, how to read each app's output, and how to explain its failures |
| `bridge/spawn.mjs` | Starts a program with the prompt on stdin, enforces the time limit, and stops the program and everything it started; reads npm's Windows `.cmd` launchers so multi-line prompts never pass through `cmd.exe` |
| `bridge/store.mjs` | Configuration, one JSON file per meeting (written atomically, retried while Google Drive holds a lock), Markdown minutes |
| `bridge/minutes.mjs` | Minutes in a layout that `lib/minutes.js` can read back |
| `bridge/bundle.mjs` | A meeting's own folder: each delivery as a Markdown file, the decisions, actions and pickup notes, and the .zip |
| `bridge/usage.mjs` | Counts calls to each app, read back from the diagnostics log, to warn before a limit |
| `bridge/worksync.mjs` | The working copy: keeps a copy on this PC in step with a project folder that an app's sandbox cannot use |
| `bridge/public/` | The room and the lobby: plain HTML, CSS and JavaScript modules, no build step |
| `lib/` | Shared meeting logic: the briefing and prompts (`protocol.js`), formats (`styles.js`, `styles-more.js`), personas, minutes parsing, Markdown rendering, voices |

## Before a meeting starts

Finding an app on the PC does not show that it is signed in or can use the chosen folder. So `POST /api/ready`
makes one real call per app, all at once. With a project folder, the app is asked to read a small check file there and,
if one of its seats builds, to write one; both are removed afterwards.

- An app that answers is taken as working for ten minutes. What was found about a folder is kept for 30 days in
  `config.json`, and **Check again** forgets both.
- An app that fails with something the chair can fix (signed out, over its limit, out of credits, folder not
  trusted, account no longer accepted) blocks the start: `POST /api/meetings` answers 409 with the same message.
- If the app fails only in the chosen folder, the same check runs in a folder on this PC's own disk. If that
  works, the folder is the problem, and the meeting starts with a working copy.

## The working copy

When an app's sandbox cannot use the project folder, seats run in `%LOCALAPPDATA%\Conclave\work\<meeting id>\files`
instead. Before every turn, and again after every build turn, `worksync.mjs` compares both sides with what it last saw and copies what changed. The
project folder stays the source of truth: a file changed on both sides stays as it is there, with the seat's
version beside it, and a file that is replaced or removed is kept first. `.git` is never copied; checkpoints are
made in the project folder. The copy is also switched on in the middle of a meeting: a turn is stopped at the first line that
matches the app's sandbox error, the copy is made, and the turn runs again there.

## The life of a turn

1. **The chair speaks.** The room sends `POST /api/meetings/:id/say`. The engine records the
   message and decides who answers: anyone @mentioned, otherwise the floor rule (around the table,
   open floor, or recognized only). Seats that are sitting out after repeated failures are skipped.
2. **The prompt is built.** Every turn is *stateless*: the prompt carries the full briefing (format,
   rules, seat, persona, roster, tags, materials), the time box, the flipchart page on top with a
   short summary of the other pages, the transcript so far (the most recent 16,000 characters), and
   what is asked now. The facilitator's prompt also carries the open actions and working list by
   number with owners, open asks for the chair, and up to 80 lines of the project folder's files
   with who changed each one last. A seat that has just moved to another app carries a handoff note;
   a seat whose role changed is told so, without rebriefing anything else. No chat session can go stale,
   and resuming a meeting a week later is just another turn.
3. **The app is run.** `providers.mjs` chooses the flags for the turn's file access (none, read, or
   write for build turns) and `spawn.mjs` runs the app in the project folder, or in an empty work
   folder when there is none. The prompt goes in on stdin (for Antigravity CLI, wrapped as one
   stream-json message, because its `-p` flag takes the prompt as an argument). One turn per seat
   runs at a time; turns for the same seat queue. When every seat is asked together (a roll call, an open
   floor, @everyone, a vote, pickup notes), `Engine.line()` starts four at a time, because each app can need
   most of a gigabyte of memory.
4. **The answer is read.** Claude Code and Gemini CLI answer in JSON; Antigravity CLI streams JSON
   events and the last `result` event carries the answer; Codex writes its final message to a file. Failures are cleaned of progress noise and explained ("not signed in: run
   `codex` once").
5. **Tags are applied.** The reply's inline tags update the meeting: `[[PROPOSE]]`, `[[ACTION]]`,
   `[[MOTION]]`, `[[HAND]]`, `[[PASS]]`, `[[VOTE]]`, `[[BOARD]]`, `[[ASSET]]`, every seat's work
   line `[[DID]]`, `[[DOING]]`, `[[NEXTUP]]` and `[[ASK]]` for the chair, and the facilitator's
   `[[STATUS]]`, `[[PROGRESS]]`, `[[NEXT]]` (at most one agenda step per reply), `[[PAGE]]` (a
   `[[PAGE]]` is applied before a `[[BOARD]]` in the same reply), `[[DONE]]`, `[[MERGE]]` and `[[FILE]]`.
   A reply adds at most one working-list item, a near-verbatim repeat of an open item backs it
   instead, and at the list limit (25 for up to five working seats, two more per seat after that, 60 at most, or
   the chair's own number) only the facilitator adds more. An action for a seat that cannot
   take work (Demo beside real AI seats, sitting out, muted or dismissed) gets no owner, with a note.
   A mention or owner goes to the longest seat name that matches (`@Briar Patch` is not `@Briar`).
6. **Cross-talk follows.** If the reply @mentions another seat, that seat answers, up to the
   meeting's cross-talk cap for the whole exchange. A reply that repeats the seat's previous reply
   word for word stops the exchange.
   After a message to the room, further rounds run without the chair up to the meeting's
   **Rounds before checking in**. The engine stops early and posts why when a seat asks the chair
   (`[[ASK]]`), when a whole round passes, when nobody can answer, or when the room has spent twice the usual
   number of replies on one agenda item (12 plus two per working seat, 30 at most; past the usual number the
   facilitator is first asked to close the item); with a recognised-only floor,
   only the facilitator takes those rounds.
7. **Build turns are checkpointed.** In a git project folder the engine commits the turn
   (`--no-verify`, signing off) and attaches the changed files to the message; **Undo** runs
   `git revert` for that commit.

**Stop** moves the meeting to a new *epoch*: running calls are aborted, and any queued or looping
turn from the old epoch stands down before it starts. **Adjourn** does the same for queued turns, but lets a
running one finish: its reply is kept and marked late, and its calls on other seats are dropped.

**Votes** hold back build turns until the ballot closes. In a roll call, a seat in the middle of a turn is taken later, so
it does not hold up the rest. A seat the chair leaves out, or that has not voted when the chair closes the
vote, is recorded as absent.

**Pause** moves the epoch on without cancelling anything, so running turns finish and queued ones stand down.

**Rulings** (`m.rulings`) are the chair's answers to `[[ASK]]`, plus any the chair records. Those in force go into every
prompt. A question close to one already answered is met with that ruling instead of going to the chair.

**Deliveries** (`m.assets`) are keyed by title across all seats. `lib/compare.js` compares each new version with the last
one, line by line and then word by word, and checks each change against the seat's own list. After an edit, a version with
an unlisted change is kept in `a.pending` until the chair decides. Signatures (`m.signs`) and votes (`v.covers`) hold the
version numbers the seats had when their turn began.

**Assigned work** is tracked in `m.tasks` until it is delivered or dropped. The adjourn call answers 409 while any is
missing, unless the chair chose to adjourn anyway.

## Keeping turns small

Each turn re-sends the briefing and transcript, so the fixed cost of a call matters.

| Claude Code configuration (measured 6 December 2026, one-word reply) | Overhead per call |
|---|---|
| Default tool set (Conclave 2.0) | about 32,400 tokens |
| Read-only tools: `--tools Read,Glob,Grep` (talk turn with a project folder) | about 5,600 tokens |
| Editing tools: `--tools Read,Edit,Write,Glob,Grep` (build turn) | about 6,200 tokens |
| No tools: `--tools ""` (talk turn without a project folder) | about 3,000 tokens |

Documents are excerpted to 12,000 characters when the seat can open the full file in the project
folder, and all documents together are capped at 100,000 characters per turn. If an older app
version rejects a newer flag, the provider falls back to long-standing flags for the rest of the
session.

## File access by turn

| | No project folder | Talk turn with a project folder | Build turn |
|---|---|---|---|
| Working directory | an empty work folder | the project folder | the project folder |
| Claude Code | no tools | read, search | read, search, edit, write (`acceptEdits`); no shell or web |
| Codex | `--sandbox read-only` | `--sandbox read-only` | `--sandbox workspace-write` |
| Gemini CLI | headless default: tools needing approval are refused | same | `--approval-mode auto_edit`: edits allowed, shell refused |
| Antigravity CLI | `--settings` denies `write_file`, `read_file`, `command`, `read_url` and `mcp` | same, but reading is allowed | never builds: runs as a talk turn |

Antigravity CLI is talk-only because its file writes cannot be fenced to the project folder: by
default it writes anywhere, and a deny rule always wins over an allow rule, so "allow this folder,
deny the rest" denies everything. The per-call `--settings` are for that session only and never
saved. Its web search is not covered by these rules; like Gemini CLI's, it goes to the app's own
maker.

## Persistence

- **Config:** `%APPDATA%\Conclave\config.json` (Windows) or `~/.config/conclave/config.json`.
- **Meetings:** `<save folder>/meetings/<id>.json`, the complete record, written after changes
  settle (250 ms), atomically, retried while another program holds the file.
- **Minutes:** `<save folder>/minutes/<date>-<title>-<id>.md`, written on adjourn or on request.
- **The meeting's folder:** `<project folder>/Meetings/<date> <title>/`, or the same inside one folder the chair
  chose. Deliveries are written to `assets/` as they arrive; the rest on **Export files** and on adjourn. A
  meeting without a project folder uses `<save folder>/exports`.
- **Working copies:** `%LOCALAPPDATA%\Conclave\work\<meeting id>\`, never on a synced drive.
- **Diagnostics log:** `<config folder>/logs/edge-conclave-studio.log`, one JSON line per call (app, purpose,
  time, result, flags, prompt length; never prompt or reply text), rotated at 1 MB.
- **Browser storage** (per device, a convenience only): the home-screen setup draft, unsent
  messages, and the notification preference.

## Network listeners

| Port | Bound to | Who can use it | What it serves |
|---|---|---|---|
| 4317 | 127.0.0.1 | this PC | the room and the full API |
| 4318 (off by default) | all interfaces | anyone on the home network | the lobby, read-only: titles, progress, status, asset names; no conversation, no actions |
| 4319 (off by default) | all interfaces | paired devices only | the room and the API, except settings that only the PC may change |

See [SECURITY.md](../SECURITY.md) for how each is protected.

## Design decisions

The reasoning behind the larger choices is recorded as architecture decision records in
[docs/adr](adr/).
