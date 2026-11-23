# Changelog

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
