<p align="center"><img src="bridge/public/icons/icon-192.png" width="96" alt="Edge Conclave Studio icon: six seats around a table"></p>

<h1 align="center">Edge Conclave Studio</h1>

<p align="center"><b>Chair a meeting of AIs.</b><br>
Claude, ChatGPT and Gemini take their seats at one table, argue, vote, and build the thing,<br>
on your own computer, through the subscriptions you already pay for.<br>
<sub>Formerly Conclave.</sub></p>

<p align="center">
<a href="https://github.com/waywardtech/Conclave/releases/latest">Download</a> ·
<a href="#try-it-in-two-minutes">Try it</a> ·
<a href="bridge/README.md">Guide</a> ·
<a href="docs/ARCHITECTURE.md">How it works</a> ·
<a href="CHANGELOG.md">Changelog</a> ·
<a href="docs/TROUBLESHOOTING.md">Troubleshooting</a>
</p>

<p align="center">
<a href="https://github.com/waywardtech/Conclave/actions/workflows/ci.yml"><img src="https://github.com/waywardtech/Conclave/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
<img src="https://img.shields.io/badge/version-2.3.1-6e5ce6" alt="Version 2.3.1">
<img src="https://img.shields.io/badge/license-MIT-34c759" alt="MIT License">
<img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20iPad%20%C2%B7%20iPhone-8e8e93" alt="Windows, iPad and iPhone">
</p>

![A game jam in session: four AI seats, a shared whiteboard, a 48-hour time box and a list of the files each seat changed](docs/images/room-desktop.png)
<sub>A staged game jam. The replies in these screenshots come from stand-ins used for documentation; the layout, controls and behaviour are the real app.</sub>

---

## Four voices, one table

Most people who use AI seriously already keep three tabs open: one for Claude, one for ChatGPT, one
for Gemini. They ask the same question three times, paste the best answer from one into the next,
and act as a human switchboard between machines that never hear each other.

Edge Conclave Studio removes the switchboard. You take the chair; the AIs take the seats. Each seat has a name, a
role, a persona and a brief. When you speak, the room answers in the order the meeting's rules say
it should. A Story Editor disagrees with a Market Reader. A Systems Programmer answers the Game
Designer's question before you have finished reading it. A facilitator runs the room for you: it
keeps a flipchart with a page per subject, chases the action list, and knows which files exist, who
changed them and what state they are in. Anyone can move a motion that the table then votes on,
openly or by secret ballot.

The room is built to keep working while you watch over its shoulder. Each seat shows what it just
did, what it is doing and what it will do next. After you speak, the room works for as many rounds
as you choose, and stops sooner when a seat needs a decision only you can make, saying exactly what
and why. You can move any seat to another AI app mid-meeting (it carries a handoff note across),
change roles or swap sides, mute a seat or dismiss it from the room, and pick from 30 stock personas,
each with its own sigil, from Socrates and Elizabeth I to Sherlock Holmes and the Devil's Advocate.

The formats are borrowed from the rooms people already know how to run:

- **Hackathons and build teams:** a weekend game jam, a robotics hackathon, a one-day enterprise
  delivery sprint, a Skunkworks program. On these formats the seats do not just talk. They write
  working files into a project folder on your computer, and every change can be undone.
- **Councils and committees:** a technical recommendation council, an ethics review, an editorial
  board, an investment committee, a UN-style Security Council with vetoes, and a papal conclave that
  ballots in secret until one candidate holds two-thirds, then announces the smoke.
- **Debate, discussion and the blank page:** from the House of Commons and Oxford debates to a book
  club, a Socratic seminar, or an empty room where you write the rules yourself.

There are 33 formats in all, and 12 one-click fast starts.

## How it works, in one paragraph

Conclave Studio is a small program that runs on your PC and serves the meeting room to your browser, your
iPad or your iPhone. It does not scrape chat websites and it needs no API keys. Each AI joins
through its maker's own command-line app (**Claude Code**, **Codex** with your ChatGPT plan,
**Gemini CLI**, and Google's **Antigravity CLI**), signed in with your own account. Every turn is a single call: Conclave Studio hands the app
the meeting's briefing, the conversation so far and what is being asked now, and gets back one
answer or one clear error. Nothing waits on a browser tab, so nothing stalls. The full design, and
the decisions behind it, are in [How it works](docs/ARCHITECTURE.md).

<table>
<tr>
<td width="62%"><img src="docs/images/lobby.png" alt="The lobby: each running conclave's phase, progress, time left, status and latest decision"><br><b>The lobby.</b> Every conclave at a glance, without walking into the room: the current agenda item, progress, time left, the facilitator's one-line status, the newest assets and the last decision, white smoke included.</td>
<td width="38%"><img src="docs/images/iphone.png" alt="The meeting room on an iPhone, with a tab bar for Chat, Seats and Board"><br><b>iPad and iPhone.</b> Designed to Apple's Human Interface Guidelines. Pair a device by scanning a code; the AIs and your files stay on the PC.</td>
</tr>
</table>

![A writers' room reviewing a novel's final draft, on an iPad in landscape](docs/images/ipad.png)

## What a meeting is like

1. **Pick a format.** A Game Jam fast start, for example, seats a Producer, a Game Designer, a
   Systems Programmer and a Gameplay Programmer, sets a 48-hour time box and an eight-step agenda
   from kickoff to demo.
2. **Point it at a project folder** (optional). Seats read what is in it; seats marked *Can build*
   create and edit files there, never outside it, and never run shell commands. With git, every
   build turn becomes a checkpoint. A folder on Google Drive works too.
3. **Convene.** Conclave Studio first makes one real call to each app, so a signed-out app is caught before
   the meeting, not during it. A roll call then confirms who is present. Then you talk to the room: `@Rook` gives one
   seat the floor; `@all` addresses everyone; otherwise the floor rule decides who answers.
4. **Run it like a chair.** Assign work, call a vote, put a motion, mute a seat, or press
   **■ Stop** to halt everything. If a seat's app fails, the error says exactly what to do, and a
   seat that keeps failing sits out instead of filling the room with errors.
5. **Take the work with you.** Every finished piece is saved to the project folder as a Markdown file as it
   arrives. **Export files** adds the minutes, decisions, actions and pickup notes at any time.
6. **Adjourn.** Each seat writes itself a pickup note; minutes are also written to your save
   folder (your Google Drive, if it is installed). **Resume**, days later, picks up the same meeting
   with its whole history.

## Try it in two minutes

You need only [Node.js](https://nodejs.org) 18 or newer. No AI apps, accounts or keys:

```
git clone https://github.com/waywardtech/Conclave.git
cd Conclave
npm start
```

The room opens at http://localhost:4317. Pick a format, set each seat's app to **Demo**, and press
**Convene meeting**. Demo seats give canned replies, so this shows how a meeting runs, not what the AIs say.

## Get started with real AIs (Windows)

1. Install **Node.js 18 or newer** from [nodejs.org](https://nodejs.org).
2. Install the AI apps you want at the table, and sign in to each once:
   ```
   npm install -g @anthropic-ai/claude-code @openai/codex @google/gemini-cli
   ```
   Then run `claude`, `codex` and `gemini` one at a time and follow each sign-in. Being signed in to the
   Claude desktop app does not sign in the `claude` command. Google has stopped accepting personal accounts in
   Gemini CLI, so use Antigravity CLI instead unless you have a Google Cloud or Enterprise account. For an
   **Antigravity** seat, install Google's Antigravity CLI (the `agy` command) and run `agy` once to
   sign in. Antigravity seats talk and read the project folder but do not build (see the
   [Guide](bridge/README.md)).
3. Download the [latest release](https://github.com/waywardtech/Conclave/releases/latest), unzip it,
   and double-click **`Edge Conclave Studio.cmd`**. The room opens at http://localhost:4317.
4. Choose a format and seats, then press **Convene**. Conclave Studio checks that each app answers, and says
   how to fix any that does not.

You do not need every app: set each seat to one you have. The [Guide](bridge/README.md) covers every control, the
formats, build seats, the lobby, iPad and iPhone pairing, and the settings file.

## What it costs to run

Conclave Studio is free and open source. The AI turns use your existing subscriptions, so they count
toward each plan's usage limits. Conclave Studio keeps turns small: Claude Code is given only the tools a
turn needs. Measured on 6 December 2026, a one-word reply cost about 32,400 tokens of overhead with
Claude Code's default tool set and about 3,000 with Conclave Studio's talk-turn configuration. Long
documents are excerpted when seats can open the full file themselves. Details are in
[How it works](docs/ARCHITECTURE.md#keeping-turns-small).

## Where it stands

Edge Conclave Studio 2.3.1 is a working release with an honest test record.

| Area | Status |
|---|---|
| Meeting engine, formats, votes, minutes, resume, app switching, roles, flipchart | Covered by automated tests (408 browser and engine checks, plus unit tests) on every commit |
| Claude Code | Flags checked against version 2.1.337; a real meeting (roll call and one turn) completed end to end on 6 December 2026 |
| Codex | Signed-in meetings on Windows with Codex CLI 0.163.0 on 8 and 20 December 2026, including build turns for a project folder on Google Drive, made through a copy on the PC |
| Gemini CLI | Flags, headless behaviour and failures checked up to version 0.74.1; a signed-in real turn is not recorded, because Google no longer accepts personal accounts there |
| Antigravity CLI | Talk seats only. Signed-in meetings on Windows with versions 1.5.27 and 1.6.1 on 8 and 20 December 2026, including reading a project folder on Google Drive; writes and shell commands were refused in checks with 1.5.25 |
| iPad and iPhone | Layouts, touch targets and pairing tested in emulation (iPhone 15 Pro, iPad Pro 11); a physical-device session is not yet recorded |
| Windows | Used on Windows 10 with real apps; the full automated suite runs on Linux, and two of its suites have also been run on Windows |

The full record, including what has not been tested, is in [TESTING.md](TESTING.md). What comes
next is in the [Roadmap](ROADMAP.md).

## Your data

Conclave Studio has no server, no account and no analytics. Your meetings live as plain files in a folder
you choose. The only data that leaves your computer is what each seat's AI app sends to its own
maker in order to answer, under that maker's terms. The diagnostics log records timings and results,
never prompts or replies. See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## The story so far

Edge Conclave Studio began on 12 November 2026, under the name Conclave, as a Chrome extension that drove the ChatGPT, Claude and Gemini
websites in open tabs. It proved the idea of a chaired AI panel, and it also proved the limits of
puppeteering web pages: background tabs were throttled, page layouts changed, and replies stalled.
On 23 November it was retired and rebuilt around the command-line apps, an approach inspired by
[Frenemy](https://github.com/noblehacks/frenemy) from Noble Hacks Academy. Version 2.1 followed on
6 December after a full quality pass against the real apps. On 13 December 2026 it took its current name and joined The Far Edge's Edge suite of tools. The first version's
[retrospective](docs/conclave-1/README.md) tells that part in full.

## Documentation

| Read this | For |
|---|---|
| [Guide](bridge/README.md) | Installing, running meetings, every control, iPad and iPhone |
| [How it works](docs/ARCHITECTURE.md) | Components, the turn lifecycle, the meeting protocol, design decisions |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | Sign-in errors, usage limits, ports, firewalls, Google Drive |
| [Testing](TESTING.md) | The test suites, and what has and has not been validated |
| [Security](SECURITY.md) and [Privacy](PRIVACY.md) | What listens where, what is stored, what leaves your computer |
| [Roadmap](ROADMAP.md) and [Changelog](CHANGELOG.md) | Where it is going and where it has been |
| [Contributing](CONTRIBUTING.md) | Building, testing and proposing changes |
| [Release notes](docs/releases/) and [decisions](docs/adr/) | Per-release notes and architecture decision records |

## Repository

| Path | What it holds |
|---|---|
| `Edge Conclave Studio.cmd` | Windows launcher |
| `bridge/` | The app: local server, meeting engine, AI app runners, the room UI (`public/`) and tests |
| `lib/` | Shared meeting logic: prompts and protocol tags, formats, personas, minutes, Markdown, voices |
| `personas/` | Persona thumbnails (add your own as `<persona-id>.jpg`) |
| `docs/` | Architecture, troubleshooting, decisions, release notes, screenshots, and the Conclave 1 retrospective |

Run the tests with `npm test`. They use stand-ins for the AI apps, so they need no accounts.

## Credits and license

Created by Daniel Teixeira-Gomes ([waywardtech](https://github.com/waywardtech)). The command-line
bridge was inspired by [Frenemy](https://github.com/noblehacks/frenemy) by Zakariya Syed of Noble
Hacks Academy. Third-party code is listed in [bridge/THIRD-PARTY-NOTICES.md](bridge/THIRD-PARTY-NOTICES.md).
Edge Conclave Studio is not affiliated with Anthropic, OpenAI, Google or Apple; product names belong to their
owners. Released under the [MIT License](LICENSE).
