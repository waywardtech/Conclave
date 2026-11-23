# Conclave 2: the bridge

Conclave 2 runs your panel without browser tabs. Each AI takes its seat through its own
**command-line app**, signed in with the subscription you already pay for. There are no API keys,
no chat pages to scrape, and no tabs to throttle or stall. Each turn is one call to the app. It
returns an answer or a clear error, and it never hangs: every call has a time limit.

| Seat | App | Subscription |
|---|---|---|
| Claude | Claude Code (`claude`) | Claude Pro or Max |
| ChatGPT | Codex (`codex`) | ChatGPT Plus or Pro |
| Gemini | Gemini CLI (`gemini`) | Google sign-in (free tier works) |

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
4. Optional: install **Google Drive for desktop**. Conclave finds your `My Drive` folder and saves
   meetings to `My Drive\Conclave`, so Drive backs them up and syncs them. You can choose any other
   folder on the home screen.

## Start it

Double-click **`Conclave.cmd`** in the repository folder. The room opens at http://localhost:4317.
Keep the black window open while you meet; close it to stop.

From a terminal, `node bridge/server.mjs --open` does the same thing.

## Use it

- **Home screen:**
  - Pick a template or a meeting style.
  - Name the seats and pick each one's app, persona, role and instructions. Choose a facilitator.
  - Add materials: text files, pasted drafts or links. Every seat gets them in its briefing.
  - Press **Convene**. A roll call confirms who is present.
- **The room:**
  - Type to the room. `@Name` gives that seat the floor, and `@all` addresses everyone.
  - With no @mention, the floor rule at the top decides who answers: around the table, open floor, or recognized only.
- **Seat cards:**
  - **Give floor** asks a seat to speak, and **Assign…** gives it a piece of work to deliver in full.
  - **Cancel** stops a seat that is still thinking. **Mute** benches a seat.
  - If an app fails, its card shows the app's own error, for example a usage limit. Press **Retry**, or switch the seat to another app.
- **Side panel:**
  - **Whiteboard:** kept by the facilitator. Every seat sees it on every turn.
  - **Agenda, List, Actions, Motions:** filled from the `[[PROPOSE]]`, `[[ACTION]]` and `[[MOTION]]` tags. **Put to vote** opens a ballot.
  - **Assets:** deliverables logged with `[[ASSET]]`.
- **Votes:** one choice, approval or ranked (Borda). Ballots can be open, roll call or secret.
- **Adjourn:**
  - Each seat writes a pickup note, and the minutes are saved as Markdown in the save folder.
  - **Resume** continues the same meeting with its whole history. Nothing is lost between sessions.
- **Import:** brings in a Conclave 1 export (`.conclave.json`), or minutes `.md` together with the pickups `.json`. ChatGPT seats become Codex seats.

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
  - Claude runs with its shell, edit and web tools turned off. Codex runs in its read-only sandbox.
  - Each app runs in an empty work folder, so none of them can see your files.
- **Time limit:** the default is 240 seconds per turn, and you can change it on the home screen.
  When the limit is reached, the app and everything it started are stopped.
- **Security:**
  - The bridge listens only on `127.0.0.1`.
  - It only accepts actions from its own page, so other websites cannot drive it.
- **Settings file:** `%APPDATA%\Conclave\config.json`. Set `providers.<app>.bin` there if an app is
  installed somewhere unusual, or `providers.<app>.extraArgs` to pass extra flags.

## Tests

```
node bridge/test/run.mjs
```

The tests use fake `claude`, `codex` and `gemini` programs, so they need no accounts. They cover:
- each app's output format, multi-line prompts, the time limit, cancel, and app errors with Retry;
- roll call, floor rules, @mentions, facilitator summaries and the whiteboard;
- tags, motions and votes, and the loop cap;
- adjourn, minutes and pickups, resume, restarting the bridge, and importing a Conclave 1 export.

Credits: the Windows launcher handling follows the approach of Frenemy (see THIRD-PARTY-NOTICES.md).
