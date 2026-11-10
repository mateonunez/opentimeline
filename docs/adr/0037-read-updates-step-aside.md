# ADR 0037 — What you already read steps aside (attention-v12)

Accepted locally, 4 November 2026.

## Context

The personal lane holds what is addressed to the reader, newest first: their own fresh contribution, questions for them, Ask answers, subscribed updates and fresh follows. An item left it only through an explicit **Mark read** (an Ask answer or a question) or after three servings without being opened (a subscribed update or a follow). Opening the story reset the skip count, so a story the reader had read stayed on top.

One reader's For you selection under attention-v11 showed the cost:

- The first dozen positions were all personal: Ask answers up to five days old, fresh follows and subscribed updates.
- The reader's own reading had already reached most of those items. Discovery started below them.
- `pnpm feed:report` over a week: Ask answers were served many times, rarely opened and never engaged.

Reading signals (ADR 0027) already record the furthest contribution the reader saw in each story, so the server knows what the reader has read without asking.

## Decision

- **Read means done for the lane.** When the reader's own reading has reached the contribution that put a story in the personal lane, the story steps aside. This applies to an Ask answer, a subscribed update and a fresh follow. The story keeps its reason and competes as a scored story with followed and discovery stories.
- **New contributions lead again.** A newer contribution is beyond the reader's furthest position, so the story returns to the lane.
- **Questions stay.** A question for you still waits until you mark it read. Seeing a question is not answering it.
- **Your own contributions are unchanged.** They lead for an hour, as in ADR 0029.
- **Read state is unchanged.** Reading moves nothing in the bell or Following: the story stays unread until **Mark read**, as before.
- **It is explained.** The server adds the fact `seenSequence` per candidate conversation. The policy marks the moved item `seen: true`, and **Why this conversation?** says the reader already read the update.
- **No reading, no change.** With reading signals off, or for agents reading over MCP, nothing is recorded, and the lane behaves as in attention-v11.

## Consequences

- The first screen shows what the reader has not seen yet. Ask answers they already read rank by freshness and activity, like any other story.
- The furthest position is the newest sequence that was on screen. A reader who scrolls past a long answer without stopping counts as having seen it. That matches how the position is already used for the skip count.
- Frozen selections from attention-v11 offer a refresh, as with every policy change. `feed:report` adds `seenPersonal`, the average number of selected stories that stepped aside this way.
