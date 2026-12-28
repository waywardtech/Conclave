# Roadmap

Plans, not promises. Each item ships only with tests and an honest entry in [TESTING.md](TESTING.md).

## Latest release: 2.3.3 (28 December 2026)

From the third production run: 10 seats on 2.3.2, a 73-entry test log and a 12-item handoff, checked against the
saved meeting, the diagnostics log and the code. In this order:

1. **One live copy of each delivery.** A title is one delivery, whoever delivers it. A file a building seat saves
   itself is the same delivery, not a second copy. The chair can retire a file, and the manifest is rewritten each
   time.
2. **A warning before an app reaches its limit.** Count the calls to each app, and warn as the count nears the point
   where that app last stopped on this PC. When one seat meets a limit, every seat on that app shows it.
3. **Compare every redelivery with the last version.** Seats are asked to change only what was asked and to list
   every line. When the chair asked for an edit, a version with a change the seat did not list waits for the chair.
4. **Sign-offs name the versions they cover,** and show as out of date when one of those files changes.
5. **Smaller fixes:** "Answer in chat, no file" and "No discussion afterwards" on Assign; a question before the
   agenda moves twice or leaves work behind; an app that is not recognised is named; whole rulings in the room;
   seats close their finished actions when the meeting adjourns.

Left for 2.4.0: the consistency check across files (named facts need more than word matching to be worth trusting)
and Google Docs export (it needs the maintainer's decision about sending meeting data to Google).

## Before that: 2.3.2 (not published on its own, included in 2.3.3)

From two full production runs with 18 seats, checked against the meeting record and the code.

- **Keep going when an app fails.** Say when an app is out of credits or over a limit, and move all its seats to
  another app in one action. Pause a meeting, and resume it with only the seats needed. A retry after a
  timeout gets more time and is asked to work in parts.
- **Files you can trust.** Show what each seat can do with files, and record every change to it. Tell seats
  where each saved delivery is. Log a delivery once, split a message that holds several, and list the current
  version of each in a manifest. The folder check cleans up after itself.
- **Decisions that hold.** Number the chair's rulings, give them to every seat on every turn, and answer a
  repeated question from them. Label decisions made in a test run as hypothetical. Do not adjourn over assigned
  work that never arrived unless the chair says so.
- **Small fixes** to pasted text, spoiled ballots, busy seats, copied rules, minutes and the agenda.

## Next release: 2.4.0

- **Export to Google Docs.** Needs a Google sign-in, and a decision on the rule that meeting data goes only to
  each seat's own AI app.
- **A consistency check before a lock,** comparing dates, props and names across deliveries.
- **Adopted amendments as tracked conditions,** each with an owner and a status.
- **Carry-over between meetings:** rulings and approved deliveries go into the next meeting as labelled inputs.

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
