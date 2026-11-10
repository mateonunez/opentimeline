# ADR 0044 — Read stories wait, answers age out, freshness is twelve hours (attention-v13)

Accepted locally, 5 November 2026.

## Context

In a small team workspace, a week of `pnpm feed:report` under attention-v12 showed that For you was hardly used as an entrance: every reason was opened in under a tenth of its servings, discovery in only a few of nearly a hundred.

In the same week the most active reader read dozens of stories, mostly reached from other surfaces. That reader's latest selection explained why:

- Nine of the first fifteen stories had nothing new for them. Their reading or **Mark read** had reached their latest contribution, but discovery did not use that fact. ADR 0037 used it only to move items out of the personal lane.
- Position 1 was an Ask answer from three days earlier, with no reading recorded. Answers never step aside for skipping, so an answer the reader handled elsewhere stayed on top.
- Stories with replies from the last hour sat at positions 11 and 13, behind stories that had been quiet for two days. Freshness halved only every 48 hours.

## Decision

- **Caught up waits.** A story whose latest contribution the reader's own reading or **Mark read** has reached goes into a final tier, after every unread story. It is still ranked by score and never dropped, so the feed stays full. A newer contribution brings it back. Questions for the reader are exempt: they wait for an explicit **Mark read**. The explanation says `caughtUp: true`.
- **Mark read counts as reading.** The `seenSequence` fact is the greater of the reading signals' furthest position and the conversation's read position.
- **The personal lane lasts two days.** An Ask answer or a subscribed update older than 48 hours no longer enters the lane. Discovery recalls its story like any other story, scored and explained. Questions and the reader's own contributions are unchanged.
- **Freshness halves every twelve hours** instead of 48. A reply from now outweighs a burst from yesterday. Activity, affinity and the other multipliers are unchanged.

## Consequences

- The first screen holds what the reader has not read yet, and the newest of it. Re-finding a read story stays the job of Latest, Saved and search.
- A reader with reading signals off, or one who never marks read, sees no caught-up tier, only the shorter freshness and the bounded lane.
- `feed:report` adds the `caughtUp` diagnostic: how many selected stories waited at the end. The measure of this change is opened/served per reason under attention-v13.
- As with every policy change, frozen attention-v12 selections offer a refresh.
