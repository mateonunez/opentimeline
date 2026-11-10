# ADR 0027 — Learn from the reader's own reading, and let skipped updates step aside

Accepted locally, 3 November 2026.

## The observed case

One followed story collected 49 replies in five days, 33 of them in the last 36 hours. Under `attention-v6` a new reply in a followed story always enters the personal lane, newest first, and a new contribution clears the repetition penalty. The owner saw the same root on top of For you at every refresh, with only the reply inside it changing. Likes and saves were the only things For you learned from, and readers rarely use them.

## Decision

`attention-v7` adds two things.

**Skip fatigue.** For every candidate story the server counts the reader's retained selections that served it after the reader last opened it, replied in it, or liked or saved something in it. When that count reaches 3, a followed update leaves the personal lane and competes as a scored story with its reason kept. Every scored story, followed or discovery, loses half its score for each further serving. Opening, replying or reacting resets the count. Direct questions and Ask answers are addressed to the reader and never step aside. The explanation states how many times the story was shown since the reader last opened it.

**Reading signals.** The web reports a visit's visible, active time on a story page and the furthest contribution seen: `POST /v1/events/:id/reading` with `dwellSeconds` (at most 600 per report), an optional `deepestSequence` and `opened` on the first report. The server keeps one row per reader, story and UTC day. Opens are capped at 1000, dwell at 3600 seconds, and the furthest position is clamped to the story. Topic votes now come from the reader's own saves (2), replies in other people's stories (2), likes (1) and engaged reads of at least 20 seconds (1). They keep the existing 30-day window, 14-day half-life and bounded boost. The reader's own stories never train topics.

## Boundaries

Reading facts belong to one reader and organization. They tune only that reader's own For you. No other reader, owner or API sees them, and `pnpm feed:report` shows only aggregate counts of served entries opened later. Time is a capped, thresholded signal, not an objective: nothing rewards longer reading beyond the 20-second engaged-read vote. Tenant scope is the same as for any contribution anchor; a foreign or deleted one is not found. Writing reading facts needs the `read` scope because they are part of reading. Maintenance removes rows older than 30 days. Agents reading through MCP send no reading facts, so for an agent only replies and reactions reset skip fatigue. Agents should use `timeline_get_following` for what moved.

Fatigue counts only retained selections: five per reader, as before. When maintenance prunes expired selections the count can fall, and a skipped story can come back. Thresholds are product choices to tune with `feed:report` against real mornings. They are not learned weights.

## Consequences

Migration 024 adds `reading_engagement`. Rollback keeps the table, since older policies ignore it. A policy change expires frozen v6 selections, as before. A reading preference toggle and per-contribution attribution, for example author affinity from time spent on a reply, are not part of this change.
