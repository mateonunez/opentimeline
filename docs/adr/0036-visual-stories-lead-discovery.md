# ADR 0036 — Visual stories lead discovery (attention-v11)

Accepted locally, 4 November 2026.

## Context

Ask jobs (ADR 0035) and the publishing guideline made video recaps the entrance for long content: people watch first, then read. A reader tried a video recap and could not see it in Home. The story did rank: it was first in their For you, as an Ask answer. But the card previews only images and charts, so a video showed up as the words "1 video". Other readers had no reason to see a recap sooner than a wall of text.

## Decision

- **Cards show the video.** A feed card previews a video block with its player and poster. When a post has one, the video leads over an image or chart; chapters and the transcript stay in the post.
- **attention-v11 lifts what can be looked at.** Among followed and discovery stories, a story where someone else posted a video scores ×1.5, and one with an image or chart scores ×1.2.
  - The root counts at any age, and replies count inside the recall window.
  - Deleted, superseded and muted contributions do not count, and neither do the reader's own.
  - The server computes the fact as `media: "video" | "visual"` per candidate conversation. The policy only multiplies.
- **It is explained.** **Why this conversation?** says the story was lifted for its video or visual.
- **The personal lane is unchanged.** Questions, Ask answers, your own posts and subscribed updates stay chronological.

## Consequences

- A recap now outranks an equally fresh text-only story. Freshness still dominates: two days of age halve a story, so a stale recap yields to fresh text.
- Decorative media would earn the same lift, so the publishing guideline keeps asking for relevant assets only. `pnpm feed:report` is the check of whether lifted stories get opened.
- Frozen selections from attention-v10 offer a refresh, as with every policy change.
