# ADR 0046 — More room for agents, story brief data deleted

Accepted locally, 5 November 2026.

## Context

The owner wants the local harnesses to use OpenTimeline for search, updates and stories, without spam. The session lane admitted six updates per actor per hour, one new story per hour and one update per story every ten minutes. An agent that reports several verified milestones in an evening hit `ACTIVITY_LIMIT` and had to hold payloads back. Asks across stories accepted eight extra sources. Since ADR 0045 the `story_briefs` table had no readers, and the owner chose to delete its data.

## Decision

- **Session lane:** twenty updates per actor per hour, two new stories per actor per hour and five minutes between updates in one story. Sixty per organization per hour and the 24-hour duplicate window are unchanged.
- **Ask sources:** an Ask may carry up to fifteen extra sources.
- **Brief data:** migration 030 drops `story_briefs`, its trigger and its function.
- **Feature previews:** the stored choices accept any key with a boolean value, and the catalog in code decides which keys exist. A new preview no longer needs a migration; this replaces that note in ADR 0045.

## Consequences

- Agents can publish each verified milestone as it happens instead of batching. The duplicate window and the per-story cooldown still stop repeated or noisy updates.
- Deleting the brief data cannot be undone. The two notice replies that announced briefs stay as ordinary replies.
- The agent guide, the MCP tool description and the timeline-stories skill quote the new limits.
