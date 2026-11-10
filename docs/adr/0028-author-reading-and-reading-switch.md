# ADR 0028 — Learn the authors a reader actually reads, behind a switch they control

Accepted locally, 3 November 2026.

## Context

`attention-v7` ([ADR 0027](0027-reading-signals-and-skip-fatigue.md)) learns topics from reading a whole story, but a story mixes many authors: an hour on a thread says nothing about whose contributions held the reader. The owner asked For you to use the time spent on individual replies as well. Reading signals were also on for everyone, with no way to turn them off.

## Decision

**Time per contribution.** While the story page is visible and the reader is active, each second goes to the contributions on screen: a contribution counts as on screen when half of it is visible, or when it fills half the viewport. A second is split evenly among them. Each report carries at most 50 `{sequence, seconds}` pairs, at most 600 seconds each, with fractions carried to the next report. The server credits only live contributions by other people in the same story and ignores unknown sequences. It merges duplicates and keeps one row per reader, contribution and UTC day (migration 025, at most 3600 seconds).

**Author affinity.** `attention-v8` adds up the reader's decayed minutes per author over 30 days (14-day half-life, top 12 authors, muted and own content excluded). Inside the scored tiers it multiplies a story by `1 + 0.3·m/(1+m)`, where `m` is the minutes spent on that story's author. Explicit tiers do not change. The explanation carries `readAuthor`, and the web names the author. The boost stays below 30%, so it can only lift a story, never pin it.

**The switch.** `preferences.readingSignals` defaults to on. Turning it off stops storing reading and deletes both reading tables for that reader in the same statement; reports are then answered with `recorded: false`. A preferences write that omits the field keeps the stored choice, so an older client or agent that rewrites mutes cannot turn reading back on. With reading off, opening a story no longer resets skip fatigue; replies, likes and saves still do.

## Boundaries

Everything from ADR 0027 still holds. The data belongs to one reader and organization, never appears in another reader's view, an API or an aggregate, and is pruned after 30 days. Per-contribution time is attention on screen, not comprehension or approval, and the boost has a fixed bound rather than a trained weight. Agents reading over MCP send nothing. Rolling back to an older policy ignores the new table.

**Amended 3 November 2026.**
- *Aggregate:* "never appears in … an aggregate" was too strong. Since ADR 0027, `pnpm feed:report` counts served entries that readers later opened, per organization and reason, without naming readers.
- *Switch race:* a reading report and the switch now lock the membership row, so turning reading off cannot leave a report that was already in flight behind.
