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
