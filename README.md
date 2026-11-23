<p align="center"><img src="bridge/public/icons/icon-192.png" width="96" alt="Conclave icon: seats around a table"></p>

<h1 align="center">Conclave 2</h1>

<p align="center"><b>Chair a meeting of AIs.</b> Claude, ChatGPT and Gemini take their seats, argue, vote, and build<br>
the thing, all through the subscriptions you already pay for, on your own PC.</p>

<p align="center"><a href="https://github.com/waywardtech/Conclave/releases/latest">Download</a> ·
<a href="bridge/README.md">Guide</a> · <a href="CHANGELOG.md">Changelog</a> ·
<a href="docs/conclave-1/README.md">Conclave 1 (retired)</a></p>

![The room: a game jam with four AI seats, a whiteboard and a time box](docs/images/room-desktop.png)

## What it is

Conclave is a meeting room in which you are the chair and AI models are the members.
- **Who sits where:** you give each seat a role, a persona and instructions.
- **How the meeting runs:** you pick a format, from a game jam to a papal conclave, and the format sets the rules of engagement.
- **What you get:** the seats discuss, call on each other, raise motions, vote and keep a shared whiteboard. On hackathon formats they also build working files in a project folder on your PC.

Each AI takes part through its **own command-line app**: **Claude Code**, **Codex** (your ChatGPT plan) and
**Gemini CLI**. There are no API keys, no browser tabs and no page scraping. Each turn is one call that
returns an answer or a clear error.

## Formats

| Group | Formats |
|---|---|
| **Hackathons and build teams** | Game Jam (with an *AI ant farm* fast start), Robotics Hackathon, Enterprise Delivery (one-day build), AI Agents Hackathon, Skunkworks (with a *drone launch assembly* fast start), Sprint Planning, Creative War Room, Writers' Room |
| **Councils and committees** | Technical Recommendation Council, Papal Conclave (two-thirds, black or white smoke), Ethics Review, Editorial Board, Investment Committee, Security Council, Standards Working Group, Board of Directors, Supreme Court, Star Council, Senate Hearing, Red Team |
| **Debate and decide** | House of Commons, Oxford Debate, Jury, Delphi Panel, Crisis Room, Panel Interview, Investor Pitch |
| **Talk it through** | Roundtable, Think Tank, Socratic Seminar, Brainstorm, Book Club |
| **Blank** | No rules or roles: you write the format |

## Everywhere you are

<table>
<tr>
<td width="62%"><img src="docs/images/lobby.png" alt="The lobby: every conclave's phase, progress, time left and decisions"><br><b>The lobby.</b> Every conclave at a glance: its current phase, its progress, the time left, the facilitator's status line, its assets and its last decision, smoke included.</td>
<td width="38%"><img src="docs/images/iphone.png" alt="The room on iPhone with a tab bar"><br><b>iPhone and iPad.</b> Built to Apple's design guidelines. Pair a device with a QR code and add it to your Home Screen.</td>
</tr>
</table>

![The writers' room on iPad in landscape](docs/images/ipad.png)

## Start (Windows)

1. Install **Node.js 18+** from [nodejs.org](https://nodejs.org).
2. Install the AI apps and sign in to each once:
   ```
   npm install -g @anthropic-ai/claude-code @openai/codex @google/gemini-cli
   ```
   Then run `claude`, `codex` and `gemini` one at a time and sign in.
3. Download the [latest release](https://github.com/waywardtech/Conclave/releases/latest), unzip it, and double-click **`Conclave.cmd`**.
   The room opens at http://localhost:4317.

With **Google Drive for desktop** installed, meetings and minutes are saved to `My Drive\Conclave`
automatically. The full guide is in **[bridge/README.md](bridge/README.md)**. It covers formats, build seats and project
folders, the lobby, iPad and iPhone pairing, security, and the settings file.

## Repository

| Path | What it holds |
|---|---|
| `Conclave.cmd` | Windows launcher |
| `bridge/` | The app: local server, meeting engine, AI app runners, room UI (`public/`) and tests |
| `lib/` | Shared meeting logic: prompts and protocol tags, formats, personas, minutes, Markdown, voices |
| `personas/` | Persona thumbnails (add your own as `<persona-id>.jpg`) |
| `docs/` | Screenshots, and the [Conclave 1 retrospective and manual](docs/conclave-1/README.md) |

Run the tests with `npm test`. They use stand-ins for the AI apps, so they need no accounts.

## Versions

- **Conclave 2** is current, on `main`. Releases are tagged `v2.x.y`.
- **Conclave 1** was the Chrome extension that drove the chat websites. It was retired on 23 November 2026 at
  **v1.12.2**, and is frozen on the [`conclave-1`](https://github.com/waywardtech/Conclave/tree/conclave-1) branch.
  Conclave 2 imports its meetings. Read the [retrospective](docs/conclave-1/README.md).

## Credits

The command-line bridge was inspired by [Frenemy](https://github.com/noblehacks/frenemy) from Noble Hacks
Academy. Third-party code is listed in [bridge/THIRD-PARTY-NOTICES.md](bridge/THIRD-PARTY-NOTICES.md).
Conclave is not affiliated with Anthropic, OpenAI, Google or Apple. MIT License.
