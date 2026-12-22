# Privacy

Edge Conclave Studio has no server, no account, no telemetry and no analytics. It never sends anything to its
authors.

## What leaves your computer

Each AI seat's prompt (the meeting briefing, the materials, the conversation so far and the current
request) is sent by **that seat's own app** (Claude Code, Codex, Gemini CLI or Antigravity CLI) to
**its maker** (Anthropic, OpenAI, or Google for both Gemini CLI and Antigravity CLI), signed in with
your account, under that service's terms and privacy policy. This is the only way meeting content
leaves your computer. In a meeting with several apps, every one of their makers receives the
meeting's conversation. Choose the seats with that in mind. When you move a seat to another app, its
handoff note (written by the old app, or built from the meeting record) goes to the new app's maker
too. Gemini CLI and Antigravity CLI can also
run their own web searches, which go to Google.

When a project folder is set, seats can read the files in it, and what they read becomes part of
what their app sends to its maker.

## What is stored, and where

| Data | Location | Removed by |
|---|---|---|
| Meetings (full record) | `<save folder>/meetings/` | Deleting the meeting in the app, or the file |
| Minutes | `<save folder>/minutes/` | Deleting the file (deleting a meeting keeps its minutes) |
| Each meeting's record and deliveries, as Markdown | `<project folder>/Meetings/`, or the folder you chose, or `<save folder>/exports/` | Deleting the files (deleting a meeting keeps them) |
| Working copies of project folders, when an app cannot use the original | `%LOCALAPPDATA%\Conclave\work\` | Deleting the meeting removes the copy, once its files are back in the project folder. Files that were replaced stay in `replaced` until you delete them |
| Settings, the pairing key, and what the check before a meeting found about a folder | `%APPDATA%\Conclave\config.json` | Deleting the file |
| Diagnostics log: each call's app, purpose, duration, result, flags and prompt length; never prompts or replies | `%APPDATA%\Conclave\logs\` | Deleting the folder (it also rotates at 1 MB) |
| Home-screen draft, unsent messages, notification preference | Each browser's local storage | **Reset** on the home screen, or clearing site data |

If the save folder or the project folder is in Google Drive, Google stores and syncs those files under your
Drive terms. That includes the meeting's record in the project folder, which anyone you share that folder with can read.

## On your home network

The optional read-only lobby shows meeting titles, progress, facilitator status lines, seat names
and asset titles to anyone on the network while it is on. Paired iPads and iPhones see everything.
Both are off by default.

## Voices

Read-aloud uses the browser's built-in speech voices. Some systems use online voices; that is the
browser's behaviour, not Conclave Studio's.
