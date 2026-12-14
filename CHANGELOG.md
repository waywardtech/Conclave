# Changelog

## Unreleased

Nothing yet.

## 2.3.0 (14 December 2026): a room that keeps working

- **Conclave is now Edge Conclave Studio,** part of The Far Edge's Edge suite of tools. The room,
  lobby, home-screen app, launcher (`Edge Conclave Studio.cmd`), release ZIP
  (`edge-conclave-studio-<version>.zip`), package and diagnostics log (`edge-conclave-studio.log`)
  use the new name. Settings (`CONCLAVE_*`), the data folder, the save folder and `.conclave.json`
  files keep their names, so existing meetings, pairings and scripts carry on working.
- **Switch a seat's AI app at any time.** Every seat card has an app picker. Apps that are not
  connected (not installed or not signed in) are shown greyed out and cannot be picked; the status
  bar names them, with how to connect each one, and **Check again** re-tests them. A moved seat keeps
  its name, role, lists and files. Before it moves, its old app writes a handoff note that the new
  app reads as its memory; if the old app is failing, the note is built from the meeting record
  (its work line, open actions, files it changed and last words). The room gets a notice.
- **Dismiss a seat.** **Dismiss** removes a seat from the meeting with an official notice to the
  room: no more turns or votes, and the others stop seeing it in their briefings. **Mute** still
  keeps a seat in the room, following along without speaking. A dismissed seat can be
  **Readmitted**, and the minutes mark it as dismissed.
- **Roles without rebriefing.** **Role…** changes a seat's role or stance, makes it the facilitator
  (the previous one steps out), or swaps roles with another seat, so the same seats can try
  opposite sides of an argument without adding more. The seat keeps its app and memory; **Back to
  usual role** returns it. Each change posts a notice.
- **A flipchart instead of one whiteboard.** One page per major subject, with the current one on
  top. The facilitator turns pages with `[[PAGE: subject]]`; moving the agenda on opens a page for
  the next item. You can page back and forth, edit any page, put one on top, add or tear off pages.
  Seats see the page on top and a short summary of the others. Minutes keep every page.
- **The facilitator runs the room.** It is given the open actions and working list by number, with
  owners, and told to chase them by @Name, give unowned work an owner and close finished items with
  `[[DONE: action 2]]`. It is the file steward: it sees the project folder's files, who changed
  each one last, and records each file's state with `[[FILE: path — draft | in review | final |
  blocked]]`, so you can ask it where anything is. Actions that name a seat now get it as owner.
- **Longer runs, clear stops.** After you speak to the room, it keeps working for a number of
  rounds you choose (**Rounds before checking in**, 1 to 20; 3 for new meetings set up on the home
  screen). It stops sooner, and says why, when a seat asks you for something with
  `[[ASK: what — why]]`, when everyone passes, or when nobody can answer. A banner above the message
  box shows what the room needs from you, with **Answer**, **Not now** and **Keep going**. A
  question to one seat by @Name is answered by that seat only.
- **Less talk, more doing.** Seats are told to lead with what they did or will do, in one to three
  sentences, and keep a work line with `[[DID]]`, `[[DOING]]` and `[[NEXTUP]]`. Each seat card
  shows it, and the new **Work** tab shows every seat's work line and the actions it owns. The
  opening turn is now about 200 words instead of 350. The new **Files** tab lists the project
  folder with who changed each file and its recorded state.
- **30 new personas, each with a sigil.** Archetypes (the Devil's Advocate, the Newcomer), figures
  from history (Socrates, Aristotle, Diogenes, Confucius, Hypatia, Marcus Aurelius, Sun Tzu,
  Machiavelli, Julius Caesar, Cleopatra, Elizabeth I, Catherine the Great, Napoleon, Abraham
  Lincoln, Joan of Arc, Leonardo da Vinci, Ada Lovelace, Marie Curie, Charles Darwin, Benjamin
  Franklin, Florence Nightingale, Galileo), myth (Odysseus, Cassandra, Merlin) and public-domain
  fiction (Sherlock Holmes, Don Quixote, Ebenezer Scrooge). Each persona has a small, colourful
  sigil shown as its seat's badge, with a dot in its app's colour. Persona pickers group them by
  kind. They are character sketches, not the people themselves: the room says so, and each seat is
  told never to claim to be the real person, invent quotations or attribute modern views to them.
- **Lessons from a real panel.** Checked against the minutes of a long review meeting (eight seats,
  1h45m), where the work went to a seat that was not working, the lists ran to 200 items and the
  room never left agenda item 1:
  - **Work only goes to seats that can do it.** An action for a seat that is on the Demo app (in a
    room with real AI seats), not answering, muted or dismissed gets no owner, and the room is told
    why; the facilitator is asked to place it. Every seat is told who cannot take work. Dismissing a
    seat hands its open actions back. The facilitator sees how many open actions each seat carries.
  - **A facilitator who cannot do the job is flagged.** When the facilitator is on Demo, not
    answering or muted, the room says so once and the status bar shows it, with a button to make
    the best stand-in (a seat whose role reads like facilitator, coordinator, producer and so on)
    facilitator.
  - **@Briar Patch is not @Briar.** When one seat's name starts with another's, a mention or an
    action now goes to the longer name only.
  - **Shorter lists.** Each reply adds at most one working-list item. Every seat sees what is
    already on the list. A near-verbatim repeat backs the item that is there. At 25 open items only
    the facilitator can add more, and it merges repeats with `[[MERGE: list 4, 9]]`. The list shows
    who backed each item and what was merged.
  - **Keeping to the agenda.** Everyone is told which agenda item the room is on and how long it
    has been on it; the status bar shows the count. After about four rounds on one item (at least
    12 replies), the facilitator is asked to put the conclusions on the flipchart, list what is
    left as actions, and move on. At twice that, the room pauses and asks you: **Move on** or
    **Stay on it**.
  - **Asking for written work.** When you ask the room to write reports, documents or drafts and no
    seat can write files, the room says why (no project folder, or no seat with building on) and
    how to change it. Seats are told to deliver their part in full in the room, without the usual
    word limit, and log it as an asset.
  - **Ending the agenda.** Once every agenda item is done, seats are told to sum up or pass rather
    than open new threads. A few replies later the room pauses with **Adjourn** and **Keep going**.
  - **Smaller fixes from a second run.** Moving to the next agenda item uses a flipchart page the
    facilitator already opened for it, instead of adding a second one. The "list is full" note
    appears once, not every time the list refills. An app that a turn finds signed out is marked
    not connected until the next app check (the check itself only proves the app is installed).
- New engine checks (`bridge/test/unit-room.mjs`, 93 checks) cover all of the above; the documented
  count is now 264 browser and engine checks.

## 2.2.0 (7 December 2026): Antigravity CLI seats

- **New app: Antigravity CLI.** Google's Antigravity command-line app (`agy`) can take a seat,
  signed in with your Google account. It appears on the home screen with the other apps, with
  **Test**, and in every app picker. Checked live against Antigravity CLI 1.5.22 and 1.5.25.
- **Talk seats only, by design.** An Antigravity seat answers in the room and reads the project
  folder, but never builds: Antigravity's permission rules cannot limit file writes to one folder
  (a deny rule always wins over an allow rule), and Conclave's rule is that build turns never touch
  anything outside it. Its **Can build** option is unavailable, and a build turn for it runs
  read-only. Every call denies file writes, shell commands, URL fetches and MCP tools for that
  session only; with no project folder it cannot read files either. Like Gemini CLI, it can still
  use its own web search.
- **Minutes** label Antigravity seats, and minutes import maps them back to the app.
- The documented check count is now 170 browser and engine checks (three new Antigravity checks).

## 2.1.1 (6 December 2026): point release

- **Fix:** the folder picker no longer replaces a path you typed while its first listing was still
  loading (Enter then opened the wrong folder). Found by CI on GitHub's runners; a new check
  reproduces it.
- **Game jam for any game:** the Game Jam fast start is now a neutral template. You reveal the theme
  and brief at kickoff, instead of every jam starting from the ant farm example.
- **Documentation for a public release:**
  - A rewritten README for a general reader, with an honest validation table and fresh screenshots.
  - New: [How it works](docs/ARCHITECTURE.md), [Troubleshooting](docs/TROUBLESHOOTING.md),
    [Testing](TESTING.md), [Security](SECURITY.md), [Privacy](PRIVACY.md), [Roadmap](ROADMAP.md),
    [Contributing](CONTRIBUTING.md), [Code of Conduct](CODE_OF_CONDUCT.md), [AGENTS.md](AGENTS.md),
    [article notes](ARTICLE_NOTES.md), [architecture decision records](docs/adr/) and
    [per-release notes](docs/releases/).
  - Issue and pull request templates, and a release workflow that tests the tagged code and attaches
    `Conclave-<version>.zip` to each published release automatically.

## 2.1.0 (6 December 2026): quality-of-life and robustness pass

Checked against the real apps (Claude Code 2.1, Codex CLI 0.174, Gemini CLI 0.72).

- **Lighter Claude turns:** Claude Code now gets only the tools a turn needs. Its full tool set
  added about 30,000 tokens to every call; a talk turn is now about 3,000, so meetings use far less
  of your plan. Long documents are excerpted when seats can open the full file in the project folder.
- **Clear errors:** each app's real "not signed in" and usage-limit failures are explained with what
  to do (for example "run `codex` once and sign in"), without progress noise or raw JSON. Gemini is
  read through its JSON output. **Test** on the home screen checks each app's sign-in with a one-word prompt.
- **Stop:** one button cancels every running turn and everything queued, in rounds, votes and cross-talk.
- **Seats that keep failing sit out** after two failed turns in a row (or at once if the app is
  missing), so a round no longer fills with the same error. Retry, **Bring back**, switching app or an @mention brings them back.
- **Build turns** list the files they added, changed or deleted, and **Undo these changes** reverses a turn with `git revert`.
- **A calmer room:** only what changed is redrawn, so a selection, an open file list, a half-typed
  agenda item or an unsaved whiteboard edit is never swept away while seats reply. Scrolled-up
  readers get a **↓ new messages** button; the tab title counts unread replies; optional desktop
  notifications; a banner if the connection to the PC drops.
- **New sheets:** Assign with a multi-line brief, Add a seat (app, name, role, persona), meeting
  Settings mid-meeting (title, time box, words, voting rule), Minutes inside the app, and **Reuse setup**.
- **Home screen:** the setup survives a reload, picking a format scrolls to its setup, Convene stays
  in a bar at the bottom, seats can be reordered, a facilitator is optional, links have their own Add
  button, and recent project folders appear in the folder picker.
- **Fixes:**
  - "Two-thirds" from the vote dialog now carries with exactly two-thirds of the ballots (it needed slightly more).
  - The minutes record each decision as announced, so a failed two-thirds vote is not written as "Carried".
  - Conclave 2 minutes import back with their seats, apps, facilitator, style, whiteboard and conversation.
  - A facilitator can move the agenda on only one step per reply.
  - A meeting deleted while a seat was working no longer comes back after a restart.
  - Adjourn finishes and says so even when the save folder is unavailable; saves retry when Google Drive briefly locks a file.
  - Git checkpoints no longer pause the whole bridge, skip commit hooks and signing prompts, and report what changed.
  - Opening a folder or the browser can no longer crash the bridge on a computer without a handler.
  - Closing the window stops any AI app still running and saves first; starting Conclave twice just opens the room.
  - The cross-talk cap is shared by the whole exchange that follows one message.
  - Text follows the iPhone and iPad text-size setting; iPhone in landscape keeps the tab bar.
  - On a paired iPhone or iPad, PC-only settings (opening folders, the network lobby) are hidden.
- **Diagnostics log** of each call's app, time and result (never prompts or replies), linked from the Save folder card.

## 2.0.0 (23 November 2026): Conclave 2

A new bridge. Seats take part through each AI's own command-line app instead of browser tabs.

- **Command-line seats:**
  - Claude Code, Codex (your ChatGPT plan) and Gemini CLI, signed in with your subscriptions; no API keys.
  - Each turn is a single call with a time limit. A stuck app is stopped, and its own error appears on the seat with **Retry** or **switch app**.
- **Local room:**
  - The bridge serves the room at `http://localhost:4317`, and `Conclave.cmd` starts it on Windows.
  - Meetings and minutes are plain files in a save folder, `My Drive\Conclave` when Google Drive for desktop is found.
  - **Resume** reopens the same meeting with its full history.
- **Formats:** 33 in five groups, with fast starts:
  - hackathons and build teams (game jam, robotics, one-day enterprise delivery, AI agents, Skunkworks);
  - councils and committees (technical recommendation, papal conclave with two-thirds and smoke, ethics, editorial, investment, security council, standards);
  - a **blank** start where you write the rules.
- **Project folders on your PC:**
  - Seats read the folder, and **build seats** create and edit files in it, with no shell access.
  - Materials are copied in, and there are git checkpoints after each build turn.
  - Time boxes, vote thresholds and **Ballot again**.
- **Lobby:** every conclave's phase, progress, time left, status, assets and last decision, with an opt-in read-only copy on your home network.
- **iPad and iPhone:**
  - Designed to Apple's Human Interface Guidelines: a tab bar, sheets, a slide-over board, 44pt targets, safe areas, dark mode and Dynamic Type.
  - Devices pair with a QR code, and you can add Conclave to the Home Screen.
- **Carried over from Conclave 1:** briefings, personas, the facilitator and whiteboard, protocol tags, votes, summaries, minutes, pickup notes and read-aloud voices.
- **Import:** Conclave 1 meetings come in from the `.conclave.json` export, or from minutes and pickups.

## 1.12.2 (14 November 2026): final release of Conclave 1 (retired)

Conclave 1 was a Chrome extension that drove the ChatGPT, Claude and Gemini chat websites. It is frozen
on the [`conclave-1`](https://github.com/waywardtech/Conclave/tree/conclave-1) branch, tag `v1.12.2`. See the
[retrospective](docs/conclave-1/README.md).

- **1.12.x:**
  - Every wait in the turn engine is bounded.
  - A repeat circuit breaker stops reply loops.
  - Prompt size is capped.
  - Google sign-in was set up for Drive.
- **1.11:** Google Drive backup and restore, and resume with history.
- **1.4–1.6:** a dashboard and a tiled view, diagnostics, and export and import.
- **1.2:** a facilitator with a whiteboard, summaries, an asset log, and pickup notes with resume.
- **1.0:** the panel itself. Open AI tabs became seats, with 20 meeting styles, roles and personas, a multi-user chat room, lists, and open or secret votes.
