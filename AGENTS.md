# Engineering instructions

For people and AI coding agents working on this repository.

- **Run `npm test` before every commit** and report the result honestly. A failing or skipped check
  is reported as such.
- **Never claim validation you do not have.** Results against the real AI apps, Windows, or physical
  iPhones and iPads go in [TESTING.md](TESTING.md) with the date and versions; until then they are
  listed as not yet validated.
- **Keep the safety boundaries:** talk turns are read-only; build turns may edit files only inside
  the project folder and never run shell commands; nothing listens beyond `127.0.0.1` unless the
  chair turns it on from the PC; paired devices cannot change network settings.
- **Never log prompts or replies** in the diagnostics log, and never send meeting data anywhere other
  than the seat's own AI app.
- **Verify app flags against the installed app** (`--help`, and a live call where possible) before
  changing `bridge/providers.mjs`, and update `bridge/test/fake-ai.mjs` to match.
- **No new runtime dependencies or build step** without the maintainer's agreement.
- **Commit secrets nowhere:** `config.json` holds a pairing key; OAuth client secrets and API keys
  never enter the repository.
- **Keep Conclave 1 frozen:** its code lives on the `conclave-1` branch and tag `v1.12.2`; do not
  change them.
- **Follow The Far Edge naming and document standards.** The product is Edge Conclave Studio on
  first mention and Conclave Studio after that, never "Studio" alone. Internal identifiers
  (`CONCLAVE_*`, the data folder, `.conclave.json`) keep "conclave" for compatibility.
- Write in plain language. Interface text says what happened and what to do next.
