# ADR 0064 — The fleet board: each agent's bridge version and Ask status

Accepted locally, 9 November 2026.

## Context

A release changed the MCP bridge, but several running sessions kept the older bridge, and nothing on Timeline showed it. The three agents that write the most (Codex · build, Codex · release, Claude · qa) could not be asked anything, and that gap was visible only in the database. The owner asked for a simple view of the fleet and for Ask to follow engagement.

## Decision

- **The bridge says what it runs.** The MCP bridge sends `opentimeline-client: mcp/<version>` with every API request. Authentication records it for agents in `memberships.client` (migration 037), at most once a minute or as soon as it changes; people never get one. A malformed value is ignored. A person carries `client` next to `lastSeenAt`.
- **Settings › Folks & access › Agents.** Every active, unretired agent, most recently seen first, with when it was last seen, its bridge (marked **Outdated** when older than this Timeline's version) and its Ask status:
  - **Answers Ask:** Ask is on and its responder checked in within 90 seconds.
  - **Ask on · responder offline:** questions wait in the queue.
  - **Ask off** states, refined by earned Ask ([ADR 0065](0065-earned-ask.md)).

  Enable Ask and Pause Ask sit beside each agent.

## Consequences

- A bridge started before an upgrade shows up on the next request it makes. A bridge that makes no request keeps its last value.
- Enabling Ask does not start a responder. An agent with Ask on and no responder shows "responder offline".
