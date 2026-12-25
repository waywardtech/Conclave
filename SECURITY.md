# Security

Edge Conclave Studio is a personal tool that runs on your own computer. It has no server component, account
system or cloud service of its own. No warranty or security certification is implied.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/waywardtech/Conclave/security/advisories/new)
for this repository, not in a public issue. Include the version, what you did, and what happened.

## What listens, and how it is protected

| Listener | Exposure | Protections |
|---|---|---|
| The room, port 4317 | `127.0.0.1` only | Requests must use a `localhost` Host header (blocks DNS rebinding). Every action requires a custom `x-conclave` header, which other websites cannot send without a preflight that is never allowed, and a matching Origin when one is present. |
| Paired iPad and iPhone access, port 4319 | Home network, **off by default** | Turned on only from the PC. A device pairs by opening a link holding a random 24-byte key (shown as a QR code on the PC); that sets an `HttpOnly`, `SameSite=Strict` cookie. Every request needs the cookie, the key is compared in constant time, and the Host must be a private address or a `.local` name. **Unpair all devices** replaces the key. Paired devices cannot change network access. |
| Read-only lobby, port 4318 | Home network, **off by default** | Serves only the lobby page and its data (titles, progress, status lines, seat names, asset titles). No conversation, no files, no actions: every non-GET request is refused. |

The network listeners use plain HTTP. Use them only on a home network you trust, never on public
Wi-Fi. Anyone who can reach port 4319 with a paired cookie can run meetings, browse folders on the
PC and let seats build in project folders.

## What the AI apps may do

- Talk turns run read-only (see the table in [ARCHITECTURE.md](docs/ARCHITECTURE.md#file-access-by-turn)).
- Build turns may create and edit files in the chosen project folder. They cannot run shell
  commands: Claude Code has no shell tool, Codex runs in its `workspace-write` sandbox, and headless
  Gemini refuses commands that need approval. Each app enforces its own boundary; Conclave Studio chooses
  the most restrictive settings the apps offer.
- Use a git project folder for build work: every build turn becomes a checkpoint you can undo.
- Gemini CLI refuses folders it has not been told to trust. With **Let Gemini CLI trust this folder** on (the
  default), Conclave Studio passes `--skip-trust` for the meeting's folder, one call at a time. Trusting a folder
  lets Gemini CLI use settings it finds there, so turn it off for a folder you did not make yourself.
- Prompts reach the AI apps on stdin, never on a command line, so they are not visible to other
  programs listing processes.

## What Conclave Studio itself writes

Apart from its settings and save folder, Conclave Studio writes in three places, all chosen by you or on this PC:

- **The project folder:** a `Meetings` folder with the meeting's record and deliveries; materials you add; a small
  check file before a meeting, removed straight away; git checkpoints; and, when seats work in a copy, the files they changed there.
  When a delivery that a seat saved itself is replaced, turned down or retired, that file is moved, put back or removed.
  Its text stays in `assets/_superseded` or in the meeting, and a file you have changed since is left alone.
- **The deliveries folder,** if you choose one for all meetings.
- **The working copy,** in `%LOCALAPPDATA%\Conclave\work`. A file that a seat replaces or removes in the project
  folder is kept there first.

File names come from meeting and delivery titles. Anything that could point outside the folder is removed from them.

## Things to keep private

- `config.json` holds the pairing key. Do not share it or commit it.
- Meeting files contain everything said in the meeting and any pasted materials.
