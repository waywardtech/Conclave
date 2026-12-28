# Article notes and evidence

For writers and editors preparing a feature about Edge Conclave Studio (called Conclave until 13 December 2026). Every claim in the README can be traced
to an entry here. Nothing in this repository is a quotation from the maintainer unless it is marked
as one; no quotations have been recorded yet. Request interviews and quotes through the maintainer.

## Fact sheet

| Fact | Source |
|---|---|
| Created by Daniel Teixeira-Gomes (GitHub: waywardtech) | Repository history |
| First commit: 12 November 2026 | `git log` |
| Conclave 1, a Chrome extension driving chat websites, final release v1.12.2 | Tag `v1.12.2`, branch `conclave-1` |
| Conclave 2 (the command-line bridge): 23 November 2026 | Tag `v2.0.0`, [release notes](docs/releases/2.0.0.md) |
| Conclave 2.1 (quality pass against the real apps): 6 December 2026; point release 2.1.1 the same day | [Release notes](docs/releases/2.1.0.md), [2.1.1](docs/releases/2.1.1.md) |
| Conclave 2.2 (Antigravity CLI seats, talk-only): 7 December 2026 | [Release notes](docs/releases/2.2.0.md) |
| Edge Conclave Studio 2.3, renamed from Conclave (app switching, dismiss, roles, flipchart, facilitator lists and files, work lines, 30 personas with sigils): 14 December 2026 | [Release notes](docs/releases/2.3.0.md) |
| Edge Conclave Studio 2.3.1 (project folders on Google Drive, app checks before a meeting, deliveries as files, chair's vote controls): 22 December 2026 | [Release notes](docs/releases/2.3.1.md) |
| Edge Conclave Studio 2.3.3, which includes the unpublished 2.3.2 (pause and resume, numbered rulings, moving seats off an app that has run out, one live copy of each delivery, unlisted changes held for the chair): 28 December 2026 | [Release notes](docs/releases/2.3.3.md), [2.3.2](docs/releases/2.3.2.md) |
| 33 meeting formats in five groups (8 build, 12 councils, 7 debate, 5 discussion, 1 blank); 12 fast starts | `lib/styles.js`, `lib/styles-more.js` |
| AI apps supported: Claude Code, Codex (ChatGPT plan), Gemini CLI, Antigravity CLI (talk seats only), plus a built-in demo seat | `bridge/providers.mjs` |
| No API keys, accounts, server or analytics | [PRIVACY.md](PRIVACY.md), source |
| Claude Code overhead per call: about 32,400 tokens with the default tool set; about 3,000 in Conclave Studio's talk-turn configuration | Measured live, 6 December 2026, [TESTING.md](TESTING.md) |
| 482 automated checks, run on every commit | [TESTING.md](TESTING.md), GitHub Actions |
| Inspired by Frenemy, by Zakariya Syed of Noble Hacks Academy, and its video "Stop Copy-Pasting Between AIs. Let Them Talk" | [THIRD-PARTY-NOTICES](bridge/THIRD-PARTY-NOTICES.md), README credits |
| Open source, MIT License | [LICENSE](LICENSE) |

## Timeline

| Date | Event |
|---|---|
| 2026-11-12 | Repository created; Conclave begins as a Chrome extension that seats open ChatGPT, Claude and Gemini tabs |
| 2026-11-13 | Anti-stall work on the extension's turn engine: bounded waits, a repeat circuit breaker, prompt-size caps |
| 2026-11-20 | MIT license added |
| 2026-11-23 | The tab-driving approach is retired. Conclave 2 runs each seat through the AI's own command-line app; hackathon formats, councils, the lobby, and iPad and iPhone support follow the same day |
| 2026-11-28 | Continuous integration added |
| 2026-12-06 | Conclave 2.1: verified against the real apps; lighter turns, Stop, Undo, seats that sit out, a calmer room |

## What the record does and does not show

The [Testing](TESTING.md) page lists what has been validated against the real apps and what has
not. At the time of writing, a signed-in Gemini CLI turn and a physical iPhone or iPad session are **not** yet
in the evidence. Please describe them accordingly.

## Images

| ID | File | What it shows | Provenance |
|---|---|---|---|
| E-001 | `docs/images/room-desktop.png` | A game jam in session on a desktop browser | Staged 2026-12-22 with version 2.3.1. Real app, layout and controls; seat replies come from scripted stand-ins, not live AI output |
| E-002 | `docs/images/lobby.png` | The lobby with three conclaves | Staged as E-001 |
| E-003 | `docs/images/iphone.png` | The room on an iPhone 15 Pro | Staged as E-001, rendered in Chromium device emulation, not a physical phone |
| E-004 | `docs/images/ipad.png` | A writers' room on an iPad Pro 11 in landscape | Staged as E-003 |
| E-005 | `docs/images/home.png` | The home screen and format gallery | Staged as E-001 |

Persona names in the screenshots (St Jane Smythe, Nyx, Charlie) come from the maintainer's own
character sheets. The papal conclave scene is a simulation format; the cardinals' names used in it
are illustrative ballot options. Before publication, consider replacing staged images with a
recorded live session and note the change here.

For any new evidence record: date, creator, app versions and commit, what it shows, whether replies
are live or staged, consent for any people shown, and publication status.
