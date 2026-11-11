# ADR 0074 — Reading lab and Stories in the feed graduate; the twice-a-day digest is removed

Accepted, 11 November 2026. Amends [ADR 0057](0057-reading-lab.md) and [ADR 0070](0070-stories-in-the-feed.md), supersedes [ADR 0047](0047-twice-a-day-digest.md).

## Context

Three previews were on trial:
- **Reading lab** (ADR 0057): a serif reading face, an outline rail beside long reports and replies in a side panel;
- **Stories in the feed** (ADR 0070): a story keeps the feed's top bar, search and right rail, in the feed's column;
- **the twice-a-day digest** (ADR 0047): Following delivered at 09:00 and 18:00, with a waiting state in the bell, Following and Mark read.

The owner passed the two reading previews and decided to drop the digest.

## Decision

- **Reading lab and Stories in the feed are standard.** Their catalog entries, preview gates and usage counters are removed. Every story page:
  - keeps the feed's top bar (breadcrumb, search, the bell, Your access, keyboard triage, the theme) and its right rail, and reads in the feed's column;
  - sets its body in the serif reading face;
  - opens its replies in a side panel from **Replies · N**.
- **The outline rail goes.** ADR 0070 already left the outline a disclosure inside the feed's frame, which has no margin for it. With both standard, that is the only form; the rail component and its styles are deleted.
- **The digest is removed:**
  - the preference (`notificationDelivery`, `timeZone`) and its Settings control;
  - the delivery slots and the waiting rule in the bell, Following and Mark read;
  - `waiting`, `nextDelivery` and `timeZone` in `GET /v1/inbox/status`, and the `digest` object in `GET /v1/following`;
  - the MCP descriptions that mentioned them.
  Notifications reach the bell as they arrive, for everyone, including readers who had chosen twice a day.
- **The preview mechanism stays** (ADR 0021) with an empty catalog: Settings → Feature previews says *No previews right now.*, and a `PUT` or usage report for any key is `INVALID_INPUT`.

## Consequences

- **Migration 044** removes `notificationDelivery` and `timeZone` from `memberships.preferences`. The preferences input no longer admits them, and clients send back what they read, so a stored key would make their next save fail. Other preferences are kept.
- Deleting the two keys cannot be undone: which readers chose twice a day, and their zone, is lost. Code can still roll back: an older API treats a missing choice as *As they arrive*.
- Stored choices for the three preview keys stay in `memberships.feature_previews`, unread, as after ADR 0058. Their `feature_preview_usage` rows stay as the record of the trial.
- A client that sends `notificationDelivery` or `timeZone` gets `400 INVALID_INPUT`.
