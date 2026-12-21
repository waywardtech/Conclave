# Edge Conclave Studio: the bridge

Edge Conclave Studio runs your panel without browser tabs. Each AI takes its seat through its own
**command-line app**, signed in with the subscription you already pay for. There are no API keys,
no chat pages to scrape, and no tabs to throttle or stall. Each turn is one call to the app. It
returns an answer or a clear error, and it never hangs: every call has a time limit.

| Seat | App | Subscription |
|---|---|---|
| Claude | Claude Code (`claude`) | Claude Pro or Max |
| ChatGPT | Codex (`codex`) | ChatGPT Plus or Pro |
| Gemini | Gemini CLI (`gemini`) | A Google Cloud or Enterprise account. Google no longer accepts personal accounts here: use Antigravity |
| Antigravity | Antigravity CLI (`agy`) | Google sign-in. Talk seats only: see below |

You can seat the same app more than once, for example two Claude seats with different personas.

## Set up on Windows (once)

1. Install **Node.js 18 or newer** from https://nodejs.org (the LTS installer is fine).
2. In a terminal (PowerShell), install any apps you don't have yet:
   ```
   npm install -g @anthropic-ai/claude-code @openai/codex @google/gemini-cli
   ```
3. Sign in to each app once by running it, finishing its sign-in, then typing `/exit` or pressing Ctrl+C:
   ```
   claude
   codex
   gemini
   ```
   Being signed in to the Claude desktop app does not sign in the `claude` command; `claude auth login` does.
   For an Antigravity seat, install Google's Antigravity CLI (it is not an npm package; it puts an
   `agy` command on your PATH) and run `agy` once to sign in.
4. Optional: install **Google Drive for desktop**. Conclave Studio finds your `My Drive` folder and saves
   meetings to `My Drive\Conclave`, so Drive backs them up and syncs them. You can choose any other
   folder on the home screen.

## Start it

Double-click **`Edge Conclave Studio.cmd`** in the repository folder. The room opens at http://localhost:4317.
Keep the black window open while you meet; close it to stop.

From a terminal, `node bridge/server.mjs --open` does the same thing.

## Use it

- **Home screen:**
  - Pick a template or a meeting style. Its setup scrolls into view.
  - Name the seats and pick each one's app, persona, role and instructions. Tick a facilitator (or none), and use **↑** to change who speaks first.
  - Add materials: files from this PC, pasted drafts or links. Every seat gets them in its briefing.
  - Press **Convene** in the bar at the bottom. **Are the apps ready?** first makes one real call to each app, in the project folder, reading and writing a small test file as its seats will. If an app is signed out, refused or over its limit, the meeting does not start and the card says how to fix it; **Check again** tries once more. Answers are remembered for ten minutes, and what was found about a folder for 30 days. A roll call then confirms who is present and what each app can do with the files.
  - **Let Gemini CLI trust this folder** appears when a Gemini seat and a project folder are chosen. Gemini CLI will not start in a folder it has not been told to trust; this covers only this folder, one call at a time.
  - **Working list limit** sets how many open items the list holds. 0 lets it grow with the room: 25 for up to five working seats, then two more per seat, up to 60.
  - **Deliveries and meeting records** (on the Save folder card) shows where each meeting's files go: a `Meetings` folder inside its project folder, or one folder you choose for every meeting.
  - The setup is remembered if you reload or restart; **Reset** clears it.
  - **Test** next to each app sends it a one-word prompt, so you know it is signed in before a meeting.
- **The room:**
  - Type to the room. `@Name` gives that seat the floor, and `@all` addresses everyone. A half-written message is kept if you leave the room.
  - With no @mention, the floor rule at the top decides who answers: around the table, open floor, or recognized only.
  - **■ Stop** appears while anything is running. It cancels every running turn and everything queued behind it.
  - If you scroll up to read, new replies show a **↓ new messages** button instead of pulling you down.
  - **Notify me** (on the PC) sends a desktop notification when a seat replies while the page is in the background. The tab title also counts unread replies.
  - **Settings** changes the title, objective, words per turn, cross-talk cap, time box, voting rule and **Rounds before checking in** mid-meeting.
  - **The room keeps working.** After you speak to the room, it runs the number of rounds set in **Rounds before checking in** (3 for new meetings from the home screen, 1 to 20). Later rounds ask seats to do the next piece of work rather than discuss it. A question put to one seat by @Name is answered by that seat only.
  - **When the room needs you**, a banner above the message box says who needs what and why: a seat's `[[ASK: … — why]]` (**Answer** puts @Name in the message box; **Not now** closes it), everyone passing, the round limit (**Keep going** runs more rounds), nobody able to answer, or the room staying too long on one agenda item (**Move on** closes it and starts the next; **Stay on it** carries on). Sending any message answers open asks.
  - **The status bar** shows how many replies the room has spent on the current agenda item, names apps that are not connected (hover for how to connect them; click to check again) and seats that are not answering, and warns when the facilitator is on Demo, not answering or muted, with a button to make a stand-in facilitator.
  - **Asking for written work:** when you ask for reports, documents or drafts and no seat can write files, the room says why and how to change it (a project folder, and **Let it build** on a seat whose app can build). Seats deliver their part in full in the room and log it as an asset.
  - **Minutes** opens the minutes in the app, to copy or save to the folder.
  - **Export files** (in the **⋯** menu, and on wide screens in the bar) writes the meeting's folder now: `minutes.md`, `decisions.md` with every ballot and reason, `actions.md`, `pickups.md` and the latest version of each delivery in `assets/`. **Download .zip**, on the Assets tab, gives you the same files on any device.
  - **Reuse setup** starts a new meeting with the same format, seats and settings.
- **Seat cards:**
  - **Give floor** asks a seat to speak, and **Assign…** gives it a piece of work to deliver in full (several lines are fine).
  - Each card shows the seat's **work line**: what it just did (✓), is doing (▶) and will do next (→), from its `[[DID]]`, `[[DOING]]` and `[[NEXTUP]]` tags. A build turn that changed files shows them as what it just did.
  - **The app picker** moves the seat to another AI app at any time. Apps that are not connected are greyed out. The seat keeps its name, role, lists and files; its old app first writes a handoff note that the new app reads as its memory (if the old app is failing, the note is built from the meeting record). The room gets a notice.
  - **Role…** changes the seat's role or stance, makes it the facilitator (the previous facilitator steps out), or swaps roles with another seat. Nothing is rebriefed: the seat keeps its app and memory. **Back to usual role** undoes it.
  - **Mute** keeps a seat in the room, following along, but it does not speak or vote. **Dismiss** removes it from the meeting with an official notice; dismissed seats are listed under the cards with **Readmit**. **Cancel** stops a seat that is still thinking. **+ Add a seat** brings in another one mid-meeting.
  - If an app fails, its card shows the app's own error with what to do, for example "not signed in: run `codex` once". Press **Retry**, or move the seat to another app.
  - A seat whose turn fails twice in a row (or whose app is missing) **sits out**: it is skipped in rounds and votes, so errors do not pile up. **Retry**, **Bring back**, switching its app, or an @mention gives it another go.
- **Side panel:**
  - **Flipchart:** one page per major subject, with the current one on top. Every seat sees the page on top and a short summary of the others on every turn. The facilitator turns pages with `[[PAGE: subject]]` and writes on the top page with `[[BOARD]]`; moving the agenda on opens a page for the next item. Page back and forth with ◀ ▶ or the page list, edit any page and its subject, **Put on top**, **+ Page** or **Tear off**. If a page changes while you are editing it, your edits are kept until you save or discard them.
  - **Work:** every seat's work line and the open actions it owns, and actions with no owner.
  - **Files:** the project folder, newest first, with who changed each file last in this meeting and the state the facilitator recorded with `[[FILE]]`.
  - **Agenda, List, Actions, Motions:** filled from the `[[PROPOSE]]`, `[[ACTION]]` and `[[MOTION]]` tags. An action that names a seat (`[[ACTION: @Name — task]]`) is owned by it, unless that seat cannot take work (on Demo in a room with real AI seats, not answering, muted or dismissed): then it has no owner and the room is told why. Each reply adds at most one list item, a near-verbatim repeat backs the item already there (shown as "also: Name"), and at the working list limit only the facilitator can add more. **Archive** takes an item off the list, one at a time or all the closed ones together; it stays in the record and **Bring back** returns it. **Put to vote** opens a ballot.
- **The facilitator** runs the room for you: it is given the open actions and working list by number with their owners, chases owners by @Name, gives unowned work an owner, closes finished items with `[[DONE: action 2]]`, merges repeats with `[[MERGE: list 4, 9]]`, spreads the work across seats that can do it, keeps to the agenda (after 12 replies on one item, plus two per working seat and 30 at most, it is asked to wrap the item up and move on; at twice that the room pauses for you), sees every file in the project folder with who changed it, and records file states with `[[FILE: path — draft | in review | final | blocked]]`. Ask it directly (@Name) where anything is or who has it.
- **Personas:** 30 stock personas in four groups (archetypes, history, myth and legend, classic fiction) beside your own, each with a small sigil shown as the seat's badge, with a dot in its app's colour. Personas named after real or fictional people are character sketches built from commonly known traits, not those people; each such seat is told never to claim to be them, invent quotations or attribute modern views to them.
- **Assets** (a tab in the side panel): deliverables logged with `[[ASSET]]`, and the meeting's materials. A title opens the message that holds the text, and **Read** opens the full text of any version. Each delivery is saved as Markdown in the meeting's folder as it arrives. When a seat delivers the same title again, the entry gets a new version and the old file moves to `assets/_superseded`. A file you have edited is kept, never overwritten.
- **Build turns:** with a git project folder, each build reply lists the files it added, changed or deleted, and **Undo these changes** reverses that turn with `git revert` (the history is kept).
- **Votes:** one choice, approval or ranked (Borda). Ballots can be open, roll call or secret. "Two-thirds" carries with exactly two-thirds of the ballots.
  - While a vote is open, the banner shows how many ballots are in, who is left and about how long it will take. No build turn starts until it closes.
  - On the **Votes** tab, **Skip** takes a seat's ballot later, **Leave out** records it as absent, **Vote now** cancels what a busy seat is doing and takes its ballot, and **Close vote now** counts the ballots that are in.
- **Time box:** reminders at one hour left, ten minutes left, and when time is up.
- **Adjourn:**
  - Queued turns stop. A reply that was already under way is kept and marked "finished after adjourning"; it calls on nobody else. Press **Cancel** on a seat to skip it.
  - Each seat writes a pickup note, the minutes are saved as Markdown in the save folder, and the full record is written to the meeting's folder.
  - **Resume** continues the same meeting with its whole history. Nothing is lost between sessions.
- **Import:** brings in a `.conclave.json` (Conclave 1 or 2), or minutes `.md` with the pickups `.json`. Conclave 2 minutes import back with their seats, apps, facilitator, whiteboard and conversation. ChatGPT seats become Codex seats.

## Formats

The home screen groups the formats. Click a card for a fast start: its template if it has one, otherwise
its roles, agenda, time box and voting rule applied to your seats.

- **Hackathons and build teams:**
  - Game Jam, a fast start for any game: you reveal the theme and brief at kickoff.
  - Robotics Hackathon.
  - Enterprise Delivery Hackathon, a one-day build.
  - AI Agents Hackathon.
  - Skunkworks, including the *drone launch assembly* fast start.
  - Sprint Planning, Creative War Room and Writers' Room.
  - These seats can **build**, and each format has a time box.
- **Councils and committees:**
  - Technical Recommendation Council, Papal Conclave (two-thirds, with black or white smoke), Ethics Review Committee, Editorial Board and Investment Committee.
  - Security Council, Standards Working Group, Board of Directors, Supreme Court, Star Council, Senate Hearing and Red Team.
- **Debate and decide**, and **Talk it through:** the original styles.
- **Blank:** no preset rules, roles or agenda. You write the rules of engagement.

## Project folder and build seats

Pick a **project folder on this PC** when you set up a meeting. **New folder here…** in the picker can also
start it as a git repository.

- **Where seats work:** every seat runs inside that folder, so it can read the drafts, code, art and specs you keep there.
- **What building means:** seats marked **Can build** create and edit files in the folder.
  - Claude Code accepts edits only and can't run shell commands.
  - Codex works in its workspace-write sandbox.
  - Gemini CLI auto-accepts edits.
  - Antigravity CLI never builds: it cannot limit its writes to one folder, so its **Can build**
    option is unavailable and its turns are read-only. Every call also denies its shell commands,
    URL fetches and MCP tools. It can still use its own web search.
  - Nothing outside the folder is touched.
- **Materials:** **Add files from this PC…** copies files into `<project>/materials` so every seat can open them.
- **Google Drive and other cloud folders:** some apps' sandboxes cannot use them (Codex cannot, on Windows). When Conclave Studio finds that out, at setup or during a turn, the seats work in a copy on this PC and the room says why. Files are copied both ways around every turn, so the work still lands in the project folder. If a file changes on both sides, yours stays and the seat's version is put beside it. **Files → Work in a copy on this PC…** switches it on yourself. Google Docs, Sheets and Slides are only links on disk, so seats cannot read them.
- **Checkpoints:** if the folder is a git repository, Conclave Studio commits a checkpoint after every build turn, so any change can be undone.
- **Time limit:** build turns have their own limit, 20 minutes by default.

## Lobby

Click **Lobby** (http://localhost:4317/lobby.html) to see every conclave at a glance without entering the
room. Each card shows:
- the current agenda item;
- a progress bar, from the facilitator's `[[PROGRESS]]` tag or from the agenda;
- the time left on the time box, or an estimate;
- the facilitator's `[[STATUS]]` line and the last decision (the smoke, for a papal conclave);
- who is working right now, the latest assets and the build checkpoints.

**Show this lobby on my home network** serves a read-only copy on port 4318, so you can check from your
phone. It shows titles, status and asset names, but no conversation, and it accepts no actions. Windows
asks once to allow it through the firewall.

## iPad and iPhone

The room is built to Apple's Human Interface Guidelines, so it works as a full-screen app on iPad and
iPhone. The AI apps and your files stay on the PC; the device is the screen.

1. On the PC's home screen, find **Use on iPad and iPhone** and turn on **Allow paired iPads and
   iPhones on my network**. Windows asks once to let Node.js through the firewall: allow it on
   **Private** networks.
2. Scan the QR code with the iPad or iPhone **Camera** and open the link. That pairs the device. Only
   paired devices can connect, and **Unpair all devices** locks them all out again.
3. In Safari tap **Share → Add to Home Screen**. Conclave Studio then opens full screen with its own icon.

**On iPhone:**
- A tab bar switches between **Chat**, **Seats** and **Board**.
- Room actions live in the **⋯** action sheet.
- Dialogs rise from the bottom as sheets.
- Tap a message to show **read aloud** and **copy**.

**On iPad:**
- The seats sidebar sits beside the chat.
- In landscape the board is a third column. In portrait, Split View or Stage Manager, **Board** slides it over from the right.
- Room actions live in a **⋯** pop-up menu.

**Throughout:**
- Touch targets are at least 44pt, and text fields use 16px so Safari doesn't zoom in.
- Layouts respect the notch, the Dynamic Island and the home indicator.
- It follows the system's light and dark modes, Dynamic Type, Reduce Motion and Increase Contrast.

The connection on your home network is plain http. That's fine on a home Wi-Fi you trust, but don't
turn it on in a café or on hotel Wi-Fi.

## How it works

```
 browser (room UI) ──HTTP + live events──▶ bridge (Node, localhost only)
                                              │  one call per turn, prompt on stdin
                                              ├──▶ claude -p --output-format json …
                                              ├──▶ codex exec --sandbox read-only …
                                              └──▶ gemini …
```

- **Stateless turns:** every call carries the briefing, the whiteboard, the recent transcript and
  what is asked now. No chat session can go stale, and resuming is just reopening the meeting.
- **Read-only seats:**
  - Claude runs with its shell and web tools turned off. Codex runs in its read-only sandbox. Gemini refuses anything that needs approval.
  - Without a project folder, each app runs in an empty work folder, so none of them can see your files.
- **Small turns:** Claude Code gets only the tools a turn needs (none for talk, read-only tools
  with a project folder, file editing for build turns). Its full tool set would add about 30,000
  tokens to every call, so this keeps each turn roughly 5 to 10 times lighter on your plan's usage.
  Long documents are excerpted when the seats can open the full file in the project folder.
- **Time limit:** the default is 240 seconds per turn, and you can change it on the home screen.
  When the limit is reached, the app and everything it started are stopped.
- **Closing the window** (or Ctrl+C) stops any AI app still working and saves every meeting first.
  Starting Conclave Studio when it is already running just opens the room.
- **Diagnostics log:** `%APPDATA%\Conclave\logs\edge-conclave-studio.log` records each call's app, time and
  result (never the prompts or replies). The Save folder card links to it.
- **Security:**
  - The bridge listens only on `127.0.0.1`.
  - It only accepts actions from its own page, so other websites cannot drive it.
- **Settings file:** `%APPDATA%\Conclave\config.json`. Set `providers.<app>.bin` there if an app is
  installed somewhere unusual, or `providers.<app>.extraArgs` to pass extra flags.

## Tests

```
npm test
```

The tests use fake `claude`, `codex` and `gemini` programs that answer in each real app's format
(including how each fails when it is not signed in), so they need no accounts. Four unit suites check the
engine, the prompts, the minutes and the files on their own. Five more drive the real room in a browser:
- `run.mjs`: each app's output format, multi-line prompts, the time limit, cancel, app errors with
  Retry, roll call, floor rules, @mentions, summaries, the whiteboard, tags, votes, the loop cap,
  adjourn, minutes, resume, restarting the bridge, and importing a Conclave 1 export.
- `build.mjs`: formats, project folders and the picker, build seats, git checkpoints, the lobby and
  its network copy, councils with two-thirds votes, and the blank start.
- `ready.mjs`: the check before Convene, signing in again, a folder an app's sandbox cannot use, deliveries
  and versions as files, export and .zip, the chair's vote controls, archiving, and a clean adjourn.
- `ios.mjs`: iPhone (portrait and landscape) and iPad layouts, touch targets, sheets, dark mode and
  pairing security.
- `qa.mjs`: Stop, seats that sit out, deleting a running meeting, Undo, minutes that import back,
  time-box reminders, the diagnostics log, clean shutdown, and a room that keeps your selection and
  half-typed fields while seats reply.

Credits: the Windows launcher handling follows the approach of Frenemy (see THIRD-PARTY-NOTICES.md).
