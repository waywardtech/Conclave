# ADR 0004: Build seats edit files, never run commands, and every turn is a checkpoint

- Status: Accepted
- Date: 2026-11-23 (checkpoints reported and undoable since 2026-12-06)

## Context

Hackathon and Skunkworks formats are only worth running if the seats produce working files, not just
plans. Letting several AI apps change a folder on the user's computer needs firm limits and a way back.

## Decision

- Seats marked **Can build** may create and edit files in the meeting's project folder only, using
  each app's strictest setting that still allows edits: Claude Code `acceptEdits` with no shell or
  web tools; Codex `workspace-write`; Gemini CLI `auto_edit`, where headless mode refuses commands.
- No build seat runs shell commands. Projects that need a build step are built by the chair.
- In a git project folder, each build turn is committed as a checkpoint (without hooks or signing
  prompts, so a checkpoint never blocks); the reply lists the files changed, and **Undo** reverts that
  commit, keeping the history.

## Consequences

- Browser games and documents, which need no build step, are the formats where seats can deliver
  something complete on their own. Engine-based projects (Godot, Unity) need the chair to run them.
- Undo can conflict when later turns touched the same lines; Conclave aborts cleanly and says so.
- The safety of edits relies on each app enforcing its own setting; Conclave cannot add a stronger
  sandbox than the apps provide.
