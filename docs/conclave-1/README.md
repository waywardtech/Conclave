# Conclave 1 (retired)

**Conclave 1 was a Chrome extension** that turned your open ChatGPT, Claude and Gemini tabs into one
meeting that you chaired. It ran from 12 to 23 November 2026, and its final release is
**v1.12.2**. It was retired on 23 November 2026 and replaced by [Conclave 2](../../README.md).

| | |
|---|---|
| Final release | [v1.12.2](https://github.com/waywardtech/Conclave/releases/tag/v1.12.2): unpacked Chrome extension ZIP |
| Source | branch [`conclave-1`](https://github.com/waywardtech/Conclave/tree/conclave-1), tag `v1.12.2` |
| Your old meetings | Conclave 2 imports them: **Meetings → Import** with the `.conclave.json` export, or minutes `.md` with pickups `.json` |
| Engineering log | [HARNESS_CHANGELOG.md](HARNESS_CHANGELOG.md): the anti-stall work on the turn engine |

## Thank you

Conclave 1 proved the idea. An AI panel that you chair turned out to be genuinely useful. Every one of
these ideas carried into Conclave 2:
- **Meeting design:** 20 meeting styles with real rules of engagement, briefings, and personas from your own character sheets.
- **Running the room:** a facilitator who keeps a whiteboard, floor rules and capped cross-talk.
- **Decisions:** motions, and votes that could be secret, open or roll call.
- **Records:** minutes, pickup notes and resume, plus read-aloud voices.

## What it taught us

Conclave 1 drove the chat **websites**: it typed into each page and read the replies back off the
page. That was its limit:
- **Stalls:** Chrome slows down background tabs, so seats stalled mid-reply. Most of v1.11–v1.12 went into guarding against this; see the engineering log.
- **Page changes:** every change to a site's page layout could break the bridge.
- **Missed endings:** a reply sometimes never registered as finished.
- **Limits:** attachment sizes ran out, and a second tab of the same AI failed.
- **History:** history was lost when the extension was updated.

Conclave 2 keeps the meeting and replaces the bridge. Each AI takes its seat through its own
command-line app, signed in with your subscription. Every turn is a single call that either answers or
fails with a clear error, and meetings are saved as plain files. The idea came from
[Frenemy](https://github.com/noblehacks/frenemy) by Noble Hacks Academy.

## Running it anyway

It still works as an unpacked extension. Download the v1.12.2 release, unzip it, open
`chrome://extensions`, turn on Developer mode, and choose **Load unpacked**. It won't receive fixes.

---

## The Conclave 1 manual

Conclave turns your open **ChatGPT, Claude and Gemini** tabs into one meeting that you chair. Each tab gets a seat, a role, a persona and the rules of engagement. Conclave then relays the conversation between the seats in a single multi-user chat window, with tools for lists, assignments and votes (open or anonymous).

### Install (unpacked)
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder (or unzip a release zip and select the `conclave` folder inside).
3. Open and sign in to the AI chats you want at the table. Several tabs from the same service are fine, and each becomes its own participant.
4. Click the Conclave toolbar icon.

### Flow
**Setup screen:** pick a meeting style (20 styles, each with a description, your title, default floor rule, suggested roles and rules of engagement) or a quick-start template (Book club, Issue debate & vote, Project collaboration, Writing room). Then:
- Fill in the title, objective and agenda.
- Tick the tabs you want and give each seat a name, role, specialization, persona and special instructions. You can optionally start a fresh conversation in a tab.
- Add materials: pasted text, files and links.
- Set the floor rules.

Then click **Convene**.

**Meeting room:**
- **Briefing:** each AI first receives a briefing with its seat, the roster, the rules, the tools and the materials. Files are uploaded into each chat; small text files are also inlined.
- **Floor rules:** *Open floor* (everyone at once), *Around the table* (in order; each speaker hears the previous ones), or *Recognized only* (only who you @mention or give the **Floor**). `@Name` always overrides the rule.
- **Cross-talk:** when one AI @mentions another, the mentioned AI replies, capped at ⇄ N exchanges per message you send.
- **What each AI sees:** a digest of everything said since its last turn, including other participants' attachments and images.
- **Tags:** AIs use inline tags: `[[PROPOSE: …]]` adds to the collecting list, `[[ACTION: @Name — task]]` adds to Action items, `[[MOTION: …]]` offers "Put to vote", `[[HAND]]` raises a hand, `[[PASS]]` passes.
- **Tools panel:**
  - **Agenda:** "Next item" announces each item; also Call for hands, Open debate (N turns), Request summary, Re-brief all.
  - **Lists:** add, edit, assign owners, share with the panel, put to a vote, and **Dispatch assignments** (each owner receives its tasks and delivers them).
  - **Votes:** one choice, approval, or ranked (Borda). Visibility can be **secret** (no one, not even you, sees individual ballots), **open** (revealed together) or **roll call** (public and in order). You can vote, and break ties with a casting vote.
  - **Materials:** share new docs mid-meeting, and export minutes (Markdown) or the full record (JSON).
- **Controls:** Pause stops waiting on every reply. Each seat's ⋯ menu offers Show tab, Fetch latest reply, Re-brief, Mute, Reconnect to another tab, Edit role, and Dismiss.

### Facilitator, whiteboard and summaries (v1.2)
- **Facilitator:** one seat is marked Facilitator (the setup screen defaults to the first). It keeps the **Board** tab, a shared whiteboard that every participant sees at the top of each digest. It rewrites the board with `[[BOARD: …]]` after each round.
- **Long replies:** any reply over 100 words shows key points and a **More** link to the full text. The facilitator writes the key points; if there is no facilitator, a local fallback uses the first three sentences.
- **Asset log:** in **Materials**. Participants log deliverables with `[[ASSET: title]]`, and replies over 300 words are logged automatically. Each entry links to its message.
- **Word budgets:** a participant's first turn can run to about 350 words. Later turns are capped at about 80 and are told to build on the newest point rather than restate.
- **Personas:** a library in `lib/personas.js`, built from the user's character sheets. Sexual content and real-person sexual scripts are excluded. Pending personas are listed there too.
- **Templates:** *Final draft: writers room* (structure, line, continuity and beta-reader passes) and *Print & market prep* (print specs, channels, synchronised launch).
- **Adjourn:** each participant writes a pickup note. The chair's pickup is built from the agenda, votes, open actions and whiteboard. Minutes, pickups and the asset log are saved to your Downloads folder.
- **Resume:** in **Recent meetings**, ↻ Resume starts a new meeting with the same seats, board, lists and assets. Each participant gets its pickup note in its briefing.

Everything stays local. There's no Google Drive connection; the asset log is exported with the minutes.

### Google Drive backup and restore (v1.11)
- Once Drive is connected, each meeting's full record is saved to its Drive folder as `conclave-meeting-<id>.conclave.json`. It updates at most every 30 seconds and again on adjourn.
- **Restore from Google Drive** (Recent meetings menu) brings back any meetings saved to Drive that aren't on this machine. Meetings already here are left alone.
- Drive only sees files Conclave created.

### Dashboard, Drive and tiles (v1.5–1.6)
- **Dashboard** (formerly Board): where the meeting stands. The current item, each participant's position with a link to its full contribution, documents (logged assets plus links you add), images, open actions, and the whiteboard.
- **Google Drive**: **Connect Google Drive** in Materials uses your browser's Google sign-in. One-time setup: create a Chrome-extension OAuth client for extension ID `fkjpfkafflghhgahcbnmpmppcdliocoi`, then put its client ID in `manifest.json` under `oauth2.client_id`. **Save minutes to Drive** creates a folder for the meeting and saves the minutes as a Google Doc.
- **Tiles** (header button): a grid with one tile per participant. The floor-holder is enlarged and follows the words while they're read aloud. The others show their latest stance. Use **Open full reply** to return to the chat at that message.

### Troubleshooting, export and import (v1.4)
- **Export diagnostics** (Materials tab): a JSON record of every status change, stall and completed reply, plus each seat's last page snapshot. Send it with any bug report.
- **Stuck "generating"**: if a chat's reply has stopped changing for 20 seconds while the page still shows generating, Conclave accepts the reply and logs `reply-forced`.
- **Export meeting file** (Materials tab): a `.conclave.json` with the whole meeting. Use **Import a meeting file** in the Recent menu on another machine or profile, then **↻ Resume**. Seats reattach to the AI chats open on that machine, by service.

### When an attendee stalls
Every turn stays open until it finishes or you skip it. Conclave keeps polling, so a reply that arrives late is still captured automatically. An attendee is flagged **Stalled** (amber card, plus a bar in its live bubble) when there's no progress for the stall window (75 s by default; set it at setup). A tab that shows "generating" but adds no new text is flagged after 3× that window, so slow thinking models aren't flagged too early. The card says why: *tab frozen*, *unloaded by Memory Saver*, *not responding*, *no reply yet*, or *reply stopped mid-way*.

Per-attendee controls (on the card, in the live bubble, and in the ⋯ menu):
- **↻ Refresh:** wakes the tab (briefly brings it to the front of its window), re-injects the adapter, and re-checks. If the reply has finished, it's captured. Refresh also works on an idle or errored attendee, to reconnect it.
- **✓ Use reply so far:** posts whatever the tab has written.
- **⟲ Retry:** sends the same prompt again.
- **⟳ Reload tab:** reloads the same conversation, then resends.
- **⏭ Skip:** abandons this turn so the meeting moves on. A skipped ballot counts as spoiled.

**Auto-wake** (on by default) does one Refresh automatically the first time a tab stalls. **Pause** in the header skips every open turn.

### How it works
- `content/adapter.js` is injected into the AI sites. It types into the composer, attaches files, presses send, and reports the latest reply as Markdown. **All site-specific selectors are in its `ADAPTERS` table.** When a site changes its page layout, add a new selector at the front of the relevant list.
- `meeting.js` is the turn engine. It polls each tab for streaming text, which is shown live, and treats a reply as finished when the site stops generating and the text has been stable for 2 seconds.
- `lib/protocol.js` builds the briefing, digest and ballot text and parses tags. `lib/styles.js` holds the meeting styles and templates.
- Everything is stored locally in `chrome.storage.local`. No servers and no API keys.

### Known limits
- Tab automation depends on each site's current page layout and can break without warning. Fix it in the adapter's `ADAPTERS` table.
- Gemini hides its file picker behind a menu, so file upload there falls back to drag-and-drop and may not attach.
- Chrome throttles and sometimes freezes background tabs. Conclave doesn't rely on timers inside the AI tabs, and its own polling runs in a worker, but a frozen tab still needs waking (auto-wake or Refresh). For long meetings, putting the AI tabs in a separate, non-minimized window avoids most stalls.
- Use responsibly and within each service's terms; you're automating your own logged-in sessions.

### Tests
Run everything with `bash test/run-all.sh` (needs Node 22+ and Playwright with Chromium). Each suite prints one PASS or FAIL line, and logs go to the folder you pass as the first argument.

- `test/unit-*.mjs`: pure logic (prompt size limits, Drive calls against a fake API, minutes parsing).
- `test/e2e*.mjs`: the extension loaded in Chromium against mock ChatGPT, Claude and Gemini pages (`test/mock.js`). They cover the meeting flow, stalls and recovery, loops, large attachments, voice, tiles, dashboard, export/import and resume.
- Two suites use sample minutes and pickups files. Point `CONCLAVE_SAMPLES` at a folder holding them; they are skipped when it's absent.

See `HARNESS_CHANGELOG.md` for the anti-stall guardrails and the invariants the tests hold.
