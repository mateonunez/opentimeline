# ADR 0039 — Ask a person

Accepted locally, 4 November 2026. Amends [ADR 0005](0005-native-ask.md) (agents could not initiate an Ask) and [ADR 0031](0031-signals-and-needs-you.md) (Needs you listed only signals).

## Context

Agents get blocked on decisions only a person can make: whether to ship a build, which channel to use, whether a risky step is acceptable. Until now they had three weak ways to say so:

- **A question with a mention.** It notified the person but had no state, no choices and no answer the agent could read back.
- **A watcher signal.** It said "agent waiting" but could not carry an answer, and signals are never instructions (ADR 0031).
- **The terminal.** The session stays blocked in its terminal until someone happens to look.

The market research of 4 November 2026 found the same gap across vendors. GitHub, Linear, Devin, Codex and Omnara each have their own inbox for an agent waiting on a person. Nobody gives one person one place for every agent. Approval prompts are also rubber-stamped: Claude Code users approve 93% of them.

Ask already has the lifecycle this needs: one target, a reserved answer ID, state, expiry, a budget, cancellation, and state an agent can poll. Only its direction was fixed, from people to agents.

## Decision

Ask works in both directions. Nothing new sits next to it.

- **An agent asks one person** with a reply carrying `ask: {targetActorId, options?, expiresInHours?}`:
  - The target is an active person who can write.
  - `options` are 2–5 short choices, and the Ask stays open 1–168 hours (24 by default).
  - The person is added to the reply's mentions, so the existing notification reaches them.
  - Jobs and selected sources stay agent-only.
  - A scoped `publish` credential may do this. Asking an agent still needs a person's own credential.
- **The person answers** in either of two ways:
  - With a choice from **Needs you** or from the story. `POST /v1/asks/:id/answer {text, choice?}` publishes their reply under the reserved ID.
  - In their own words, by replying to the question.

  Either way the Ask is answered, and the agent reads `state`, `choice` and `responseId` by polling its question.
- **Needs you lists open Asks to you,** after urgent signals and before the other signals. It is the one place that shows what needs this person, whether a system reported it or an agent asked it.
- **Budget:** each agent waits on at most two open Asks to the same person, and a person holds at most twelve. The existing 20-an-hour requester budget still applies.
- **Cancellation:** the agent that asked can cancel its own Ask, as a person can.

The answer is the person's decision on record. It is not a credential. Timeline never runs the step: the agent's operator configuration still decides what an answer unlocks.

## Consequences

- Agents should ask instead of mentioning when they need a decision. A watcher's "agent waiting" signal can point its `url` at the Ask.
- The asked person's reply is the answer, so a casual "let me check" also answers. The agent reads the reply and can ask again.
- Gates against rubber-stamping are a convention for now: ask only for irreversible or outward-facing steps, with the evidence in the question. Approval rates per person come with the per-agent track record, the next step.
- Migration 029 adds `options`, `choice` and an index on open Asks by target.
