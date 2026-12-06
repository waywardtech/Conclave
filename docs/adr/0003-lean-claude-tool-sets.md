# ADR 0003: Give Claude Code only the tools a turn needs

- Status: Accepted
- Date: 2026-12-06

## Context

Conclave 2.0 ran Claude Code with its default tool set, minus shell, editing and web tools. A live
measurement on 6 December 2026 showed a one-word reply carried about 32,400 tokens of overhead, almost
all of it Claude Code's own tool definitions. Because every turn is stateless (ADR 0002), that cost
recurred on every turn of every Claude seat, against the user's plan limits.

| Configuration | Overhead per call |
|---|---|
| Default tool set | about 32,400 tokens |
| `--tools Read,Edit,Write,Glob,Grep` | about 6,200 tokens |
| `--tools Read,Glob,Grep` | about 5,600 tokens |
| `--tools ""` | about 3,000 tokens |

## Decision

Choose the tool set per turn: none for talk turns without a project folder; read-only tools when
there is a project folder; editing tools for build turns. Keep Claude Code's own system prompt and
append one sentence that frames the session as a meeting. Keep `--disallowedTools` as a second
barrier. If an older version rejects `--tools`, fall back to long-standing flags.

## Consequences

- Talk turns use roughly a tenth of the previous overhead.
- Seats in a meeting without a project folder cannot read files at all, which is also the safer
  default.
- The configuration depends on a flag added in recent Claude Code versions; the fallback keeps older
  versions working at the old cost.
