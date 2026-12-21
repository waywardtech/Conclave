# Roadmap

Plans, not promises. Each item ships only with tests and an honest entry in [TESTING.md](TESTING.md).

## Now: validation (2.1.x)

- Record a signed-in Gemini CLI meeting, with an account Google still accepts there, and fix anything the live
  output reveals. (Codex was recorded in December 2026.)
- Record a full Windows session from `Edge Conclave Studio.cmd`: launcher, `.cmd` apps, firewall prompt, Google
  Drive save folder, shutdown.
- Record a physical iPhone and iPad session over the home network, including Dynamic Type.
- Run a real multi-hour game jam with the Game Jam fast start and publish its minutes and lessons.

## Next (2.2)

- **Usage awareness:** per-seat token and time totals in the room and the lobby, from each app's own
  usage reports where the app provides them.
- **Per-seat models and effort:** choose a model per seat from what each app reports, not free text.
- **Materials as files first:** offer seats a table of contents of the project folder and let them
  open documents on demand, instead of repeating excerpts each turn.
- **Undo across turns:** revert a range of build checkpoints in one step.

## Later

- More AI apps, where they offer a signed-in, headless command-line mode.
- macOS and Linux launchers alongside `Edge Conclave Studio.cmd` (the bridge already runs there).
- Optional HTTPS for the home-network listeners, so iOS features that need a secure page
  (clipboard, notifications) work on paired devices.
- Shared meetings between two chairs on the same network.

## Not planned

- Driving AI chat websites in browser tabs. That was Conclave 1's approach, and it was retired for
  good reasons (see the [retrospective](docs/conclave-1/README.md)).
- Collecting usage data, accounts, or a hosted service.
