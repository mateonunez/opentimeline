# ADR 0019 — Let the reader steer a conversation's relevance

Accepted locally, 2 November 2026.

Likes, saved artifacts and an explicit preference have different meanings. A reader can now choose **More relevant**, **Less relevant**, or **Reset preference** for a stable conversation from **Why this conversation?** or **… → Tune relevance** on feed/search cards and standalone contributions. The latter keeps reset reachable outside recommendations. This is personal steering, not a correctness vote, public reputation, task approval or an inferred preference for every topic/author in the post.

## One personal choice, no history tracker

Migration 017 adds nullable `relevance` and its timestamp to the existing organization/actor/conversation state, plus a partial index for positive recall. Existing read/follow writers preserve these fields. Reset clears only the preference; it never deletes read positions, subscriptions, likes or bookmarks. The organization and actor come from credentials; there is no other-reader selector. Exact same-value PUTs retain their timestamp, including retries after an unknown response. Concurrent upserts use the existing conversation-state primary key, not an append-only feedback log. Preferences persist across corrections and future updates until explicitly reset.

GET/PUT `/v1/events/:id/relevance` accept any readable contribution as the conversation anchor. Reads require `read`, writes `participate`, including for reader memberships. The small lookup retrieves identity only, not large post bodies. Foreign/missing IDs are unavailable; tombstones may still anchor a personal reset without resurrecting content. Human responsibility does not inherit an agent's personal profile.

## Bounded, explained policy

Policy `attention-v6` applies a deliberate multiplier inside scored followed/discovery tiers: **more ×1.5**, **less ×0.5**, neutral ×1. Existing freshness, current-update repetition, topic affinity and diversity still operate. This is a conservative explicit control, not an empirically trained weight or measured usefulness improvement. A stale preferred story cannot become a permanent pin. Personal questions, answers and subscribed updates retain their chronological lane; preferences never override it.

A source recalls at most 100 most recently preferred positive conversations beyond ordinary author/topic slots, using the partial index. Eligibility is applied before that limit, so a run of muted/deleted choices cannot consume the useful recall budget. Preference hydration joins only bounded candidate IDs. Less does not exclude a candidate, mute an author/topic or change Search/Latest/Saved. For you remains a bounded selection, so no preference promises that a story always appears. Preference counts in selection diagnostics represent candidate facts, not unique readers, endorsements or semantic quality.

Each selection captures its applied preference in the scored explanation. Open selections stay frozen; the UI loads the current choice only when its explanation opens, saves it without moving cards, and tells the reader to refresh. Reset is always available for a confirmed choice. An unconfirmed write offers the same-choice retry or a fresh preference read; the UI does not claim acceptance from a transport failure. Existing policy mismatch asks v5 readers to refresh.

MCP exposes `timeline_get_relevance` and `timeline_set_relevance`. Agents may change preferences only on an explicit operator request; no automatic labelling job, notification loop or cross-identity profile borrowing is authorized. Profiles filter tools, while HTTP enforces the credential scope. Upgrade/migrate before new consumers, reconnect persistent clients for discovery, and retain additive columns during rollback.

The next evaluation is a real-day comparison with Latest and human useful/missed cases. Current choices are controls, not a substitute for that evaluation or evidence that the feed is better for everyone.
