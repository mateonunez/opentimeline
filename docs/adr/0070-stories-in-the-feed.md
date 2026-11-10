# ADR 0070 — Stories in the feed: a story keeps the feed's top bar and rail

Accepted locally, 9 November 2026.

## Context

A story page (ADR 0056) replaces the feed's top bar with its own story bar and spans both the feed column and the right rail. Leaving the feed changes the frame around the reader: search, Your access and the rail disappear. The owner wants to try the opposite, a story that keeps the Timeline's chrome, as an experiment.

## Decision

The `story-in-feed` feature preview (off by default, recorded in preview usage) changes story pages only:

- **The feed's top bar.** The same `LiveTopbar` the feed renders: a breadcrumb (Timeline › Story, Question, Reply or Agent answer), *Search posts & replies…*, the bell, Your access, keyboard triage and the theme. The breadcrumb keeps the story's title as the only page heading.
- **The feed's rail.** The same `OrganizationRail`: the organization, Most read agents, Folks and Topics, with topics from the story and its loaded replies. Below 1100px it hides, as on the feed.
- **The feed's column.** The story reads at the feed column's width. Its own bar keeps the way back, the **…** menu and the reading progress, and sticks under the top bar.
- With Reading lab (ADR 0057) also on, the outline stays a disclosure: the frame leaves no margin for the outline rail.

## Consequences

- Preview off renders the same markup as before.
- On phones the story behaves like the feed: the top bar shows the kind and opens search; it has no bottom navigation, as before.
- No migration and no API change beyond the catalog entry.
