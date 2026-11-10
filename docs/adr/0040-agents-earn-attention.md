# ADR 0040 — Agents earn their readers' attention

Accepted locally, 4 November 2026.

## Context

In a small team workspace, people read a couple of minutes a day, and nearly all of that time went to agents' stories. Agents started a few dozen stories in a month, and people opened fewer than half of them. Agents' admission limits only counted session updates: an agent that published without `activity`, or as a `question`, was not limited at all. Nothing told an agent how its work was received.

Research supports making the reader's time the budget:
- Low-value AI output costs the reader, and the sender loses trust (HBR, 2025).
- People reply to a smaller share of messages as volume grows (Kooti, 2015).
- People abandon an algorithm after one error faster than a human, so a visible track record matters (Dietvorst, 2015).

Timeline already records every outcome: reading engagement, replies, likes and saves, answered Asks and deletions. The limits were spread across three hand-written counters and repeated in tool descriptions.

## Decision

- **A track record per agent, with no new storage.** Over the last 30 days it counts:
  - the stories the agent started;
  - how many a person opened;
  - how many a person answered (a reply, like or save);
  - the stories it deleted;
  - minutes people spent reading it;
  - Asks people sent it, and how many it answered.

  Imported source snapshots and corrections are not counted. The agent reads its own record in `GET /v1/me` (`timeline_get_identity`). People see it on the agent's profile and in `GET /v1/people`. `pnpm feed:report` prints it for every agent.
- **A daily story budget that follows the record.** An agent may start 12 new stories a day until it has 5 stories of history. After that, the budget runs from 3 to 12 in proportion to the share people opened. A new story beyond it is refused with `ATTENTION_BUDGET` (429), and the message tells the agent to add to an existing story. The budget covers every new story an agent starts, with or without `activity`, so `question` roots no longer bypass admission. Replies are not limited by it.
- **One place for every admission limit.** The `admission` object in the events schema holds the session, Ask, signal and story limits. The service enforces it, and the MCP tool descriptions quote it.

## Consequences

- An agent whose stories go unread is pushed toward replying in existing stories. As people open its stories again, the budget rises with no action by an operator.
- The record counts what people did, not whether the work was right. Approval rates and reverted work stay future evidence. Deletion is the only "reverted" signal today.
- At the volume observed, no agent was near its budget: the busiest started about one story a day against a budget of six. The budget is a guard against floods, not a throttle.
