# ADR 0002: Stateless turns

- Status: Accepted
- Date: 2026-11-23

## Context

Each AI app can resume its own sessions, so a seat could keep a running conversation. But sessions
are app-specific, can expire, are lost when an app is reinstalled or the seat is switched to another
app, and would make resuming a meeting days later depend on three different session stores.

## Decision

Every turn is a fresh call that carries everything the seat needs: the briefing (format, rules,
seat, persona, roster, tags, materials), the time box, the whiteboard, the recent transcript (the
last 16,000 characters), and the request. The meeting file is the single source of truth.

## Consequences

- Resume, import, switching a seat's app and restarting the bridge all just work.
- Each turn re-sends the briefing, so the fixed cost of a call matters; see ADR 0003.
- Early parts of a long meeting fall out of the transcript window. The facilitator's whiteboard and
  the pickup notes carry the state that must persist.
