# Harness changelog: anti-stall work

Invariants the turn engine holds. Each one has a test that fails without it.

## Cycle 1: no wait is unbounded
**Stall vector:** a chat that stays "generating" forever, or never replies, held its turn open with no end. Convene briefs one seat at a time, so one stuck chat blocked the whole meeting.

**Guardrails (meeting.js):**
- Send: waiting for a busy chat stops after 60 s (`busyLimitMs`), and the send is abandoned.
- Send failures: at most 3 attempts with backoff (`MAX_SEND_ATTEMPTS`), then the turn ends in an error with Retry.
- Reply: after the reply time limit (`timeoutSec`, default 600 s at setup), a turn with no change for a full stall window is abandoned. A reply that is still growing is never cut off.
- Briefing retries: at most 2 per seat.
- A seat counts as briefed only when it has answered its briefing, not when the briefing was sent.
- Every abandonment is logged (`send-abandoned`, `turn-abandoned`) and shows on the seat's card.
- Limits can be overridden through `prefs.tuning` (used by tests).

**Test:** `test/e2e-hang.mjs`. One chat hangs during convene.
**Before:** convene never finished (test timed out at 240 s). **After:** convene finishes in about 78 s with test limits, reports "2 of 3 present", and the meeting keeps working.

## Cycle 2: a repeated reply breaks the loop
**Stall vector:** two participants bouncing the same reply back and forth. The only limit was the exchange cap, so a loop always ran to the cap.

**Guardrails:**
- `meeting.js`: each reply is reduced to a signature (lowercase, letters and digits only). The same signature twice in a row from one seat trips the breaker. That reply cannot call on anyone, the room posts a notice, and `loop-breaker` is logged.
- `lib/protocol.js`: the seat's next prompt says it repeated itself and must add something new or pass.
- The breaker resets as soon as the seat gives a different reply.

**Test:** `test/e2e-loop.mjs`. Two chats give the same reply every time, each calling on the other, with the cap set to 10.
**Before:** 11 identical replies (ran to the cap). **After:** 3, then the chair has the floor, and the seat recovers on its next turn.

## Cycle 3: prompts have a size ceiling
**Stall vector:** the whiteboard had no size limit and is pasted into every prompt for every participant. One very long message could also crowd out the rest of a digest. Oversized prompts are slow to send and make chats stall or time out.

**Guardrails:**
- `lib/protocol.js`: the whiteboard is clipped to 2,000 characters per prompt (`BOARD_LIMIT`), and any single message inside a digest to 3,000 (`MESSAGE_LIMIT`), each with a visible note. The existing 16,000-character digest limit still keeps the newest messages.
- `meeting.js`: a whiteboard update over 4,000 characters is trimmed when stored.

**Test:** `test/unit-digest.mjs`. 62 messages, one of 54,000 characters, and an 81,000-character whiteboard.
**Before:** a 97,295-character prompt. **After:** 18,311 characters, with the newest message and the reply instruction intact.

## Invariants
1. No wait in the turn engine is unbounded: send, busy chat, reply, briefing.
2. An abandoned turn ends in a visible error with Retry, is logged, and never blocks other seats.
3. A seat is "briefed" only after it answers.
4. The same reply twice in a row from one seat stops the chain it would start.
5. A prompt never carries more than 2,000 characters of whiteboard, 3,000 of any one message, or 16,000 of transcript.

Run everything with `bash test/run-all.sh`.
