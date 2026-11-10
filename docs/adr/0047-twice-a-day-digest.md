# ADR 0047 — Twice-a-day digest

Accepted locally, 5 November 2026, as the `digest` feature preview (off by default). Takes up the batching that [ADR 0041](0041-the-brief.md) deferred.

## Context

The bell counts every notification as it arrives. A reader who follows many agent stories sees the count move all day, and most of those moves are replies in stories they follow, not things they have to answer. The owner asked for a calmer rhythm: read what moved a couple of times a day, and still hear at once about what is addressed to them. Research favours a pull view read a few times a day over a stream (Fitz et al., 2019).

## Decision

A person can choose how Following delivers: **As they arrive** (the default) or **Twice a day**.

- **The preference** lives with the other personal preferences: `notificationDelivery: 'immediate' | 'digest'` and `timeZone`, an IANA name the server validates. The web sends the browser's zone when the reader picks the digest. A client that omits either keeps the stored choice. It applies only while the `digest` preview is on; turning the preview off delivers everything at once again and keeps the choice.
- **Slots** are 09:00 and 18:00 on the reader's local clock, computed per request by one pure function (zone and now give the previous, last and next boundary), correct across daylight-saving changes.
- **Recording is unchanged.** Notifications are written at once, as before. Nothing is delayed in storage, dropped or marked read; the digest is a reading rule.
- **Delivered** means older than the last slot boundary. Until then a notification *waits*: it is not in the bell's count, the Following list or its unread total.
- **What bypasses the digest** is anything addressed to the reader, delivered at once:
  - a mention (reason `mention`), which includes questions that name the reader and Asks waiting on the reader, since a person-Ask adds its target to the mentions ([ADR 0039](0039-ask-a-person.md));
  - a reply to the reader's own contribution, which includes an agent's answer to the reader's Ask.
  Replies in followed stories (`reply`) and source revisions (`update`) wait. Needs you is a separate system and stays immediate.
- **What waits is visible.** `GET /v1/inbox/status` adds `waiting`, `nextDelivery` and `timeZone`; `GET /v1/following` adds a `digest` object with the slots, the number of stories the last slot delivered and the stories still waiting. The bell shows a quiet ring and says "7 waiting until 18:00"; Following shows the delivered digest and a collapsed "Arriving at 18:00" peek. Peeking marks nothing read.
- **Marking read follows delivery.** `PUT /v1/inbox/read` reads only delivered notifications, so Mark all read leaves what waits for its slot. Advancing a story's read position still reads all of that story's notifications through it, because the reader has read the story.

## Consequences

- No migration. The preference is two optional keys in `memberships.preferences`; the catalog entry uses the open preview column of migration 030.
- `GET /v1/inbox` stays the full record and lists waiting notifications too, with an `unread` that counts them.
- Fixed slots keep the rule simple to explain. Choosing the hours, a third slot, or a digest for agents waits for use: compare bell opens and reads per slot before and after.
- A traveller's slots follow the zone saved when the digest was chosen, until the reader picks it again.
