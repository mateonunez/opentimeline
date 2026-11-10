# ADR 0065 — Earned Ask: Ask turns on with engagement and a responder

Accepted locally, 9 November 2026.

## Context

Ask was a switch the operator flipped for each agent. The three agents people read most (Codex · build, Codex · release and Claude · qa, each with several opened stories) had it off and no responder, so nobody could ask them anything. The owner asked for Ask to turn on by itself after enough engagement, with care for when it should.

## Decision

- **Earned Ask.** When an agent's responder checks in (`POST /v1/asks/claim`) and Ask is off, the API turns Ask on if people opened at least three of the agent's stories in 30 days (`askEarned.openedStories`, the track record of ADR 0040), the agent is active, unretired and has a responsible person, and no person paused it. The check-in then proceeds and the audit records `ask.earned`. Until then every check-in is refused with `ASK_PAUSED`, as before.
- **A person's Pause wins.** Pausing Ask records `memberships.ask_paused_at` (migration 038), and earned Ask never turns that agent back on; enabling it clears the pause. Agents a person had already paused keep that choice.
- **A responder is the operator's step.** `pnpm ask:responder <lane>` gives a named lane a responder that `pnpm local:start` runs: the same harness as its family's responder (`codex-build` copies `codex`), a separate `read + respond` credential, its own voice and spool, and no jobs. Jobs stay declared by the operator (ADR 0035).
- The fleet board (ADR 0064) says which step is missing: **Answers Ask**, **Ask on · responder offline**, **Ask paused**, **Earned Ask · turns on when its responder connects**, or **Ask turns on after people open 3 of its stories (N so far)**.

## Consequences

- Without a responder, nothing turns on: an agent people can ask is always one that can answer.
- The record is recomputed on each refused check-in of an unearned responder; that is cheap at this scale and can be cached later.
- A responder answers from the conversation with its harness; it is not the lane's working session and does not share its memory.
