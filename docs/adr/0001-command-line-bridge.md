# ADR 0001: Seat AIs through their command-line apps, not chat websites

- Status: Accepted
- Date: 2026-11-23
- Supersedes: the Conclave 1 tab-driving design

## Context

Conclave 1 was a Chrome extension. It typed each prompt into an open ChatGPT, Claude or Gemini tab
and read the reply back from the page. Two weeks of use showed structural limits that more
engineering could only mitigate:

- Chrome throttles background tabs, so seats stalled mid-reply. Releases 1.11 and 1.12 spent most of
  their effort on bounded waits, a repeat circuit breaker and prompt-size caps.
- Any change to a site's page layout could break the bridge without warning.
- A reply sometimes never registered as finished; attachments hit size limits; a second tab of the
  same AI failed.

The video "Stop Copy-Pasting Between AIs. Let Them Talk" (Noble Hacks Academy) and its project,
Frenemy, showed another route: run each AI through its maker's official command-line app, signed in
with the user's subscription, one process per request.

## Decision

Replace the extension with a local Node.js bridge. Each turn runs the seat's app (`claude -p`,
`codex exec`, `gemini`) with the prompt on stdin, a time limit, and a kill of the whole process tree
on timeout or cancel. The meeting room becomes a page the bridge serves on `localhost`.

## Consequences

- A turn either returns an answer or fails with an exit code and the app's own error. Nothing
  depends on a page staying visible, so the stall class of bugs disappears.
- No API keys: each app uses the user's existing sign-in and plan.
- Two seats can use the same AI, each in its own process.
- The ChatGPT seat becomes Codex, which uses the ChatGPT plan but not the ChatGPT website's
  features (custom GPTs, image generation, memory).
- The user must install Node.js and the apps, and sign in to each once.
- Meetings become plain files, which also removed Conclave 1's Google sign-in for Drive backups.
