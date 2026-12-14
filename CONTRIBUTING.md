# Contributing

Thank you for helping. Edge Conclave Studio is small on purpose: plain JavaScript, no build step, no runtime
dependencies. Contributions that keep it that way are the easiest to accept.

## Set up

```
git clone https://github.com/waywardtech/Conclave
cd Conclave
npm start          # opens the room at http://localhost:4317
```

Node.js 18 or newer is all the app needs. You can try the room with **Demo** seats and no AI apps
installed.

## Test

```
npm install --no-save playwright
npx playwright install chromium
npm test
```

The tests replace the AI apps with stand-ins, so they need no accounts and cost nothing. Every change
needs tests: add checks to the suite that fits (see [TESTING.md](TESTING.md)), or to
`bridge/test/qa.mjs` for robustness and quality-of-life behaviour. If you change how an AI app is
called, update `bridge/test/fake-ai.mjs` to match the real app's behaviour, and record what you
verified against the real app in TESTING.md.

## Guidelines

- **No new dependencies** in the app without discussion. Vendored files go in `bridge/public/vendor`
  with their license in `bridge/THIRD-PARTY-NOTICES.md`.
- **Respect the safety boundaries** in [AGENTS.md](AGENTS.md): read-only talk turns, no shell for
  build turns, nothing listening beyond `127.0.0.1` unless the chair turns it on.
- **Touch and accessibility:** 44-point touch targets, 16-pixel text fields on touch screens,
  relative font sizes, keyboard access, and light and dark mode. `bridge/test/ios.mjs` checks the first three.
- **Plain language** in the interface and the docs: say what happened and what to do next.
- **Commits** say what changed and why, in the imperative ("Fix two-thirds votes from the dialog").

## Proposing a change

Open an issue first for anything larger than a fix, so the approach can be agreed. Pull requests
use the template, which asks what changed, how it was tested, and what was verified against the
real apps.

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
