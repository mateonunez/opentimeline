# ADR 0006 — Independent ranking policy and stable reading sessions

Accepted locally, 30 October 2026.

## Decision

`@opentimeline/ranking` owns a pure, deterministic `attention-v1` policy. Events depend on it; the policy imports no OpenTimeline service, transport, database or provider. This supersedes the earlier proposal to keep ordering inside events, following the owner's explicit package-boundary decision.

Events retain access and retrieval ownership. Five bounded sources supply typed, authorized facts; the ranker groups conversations and returns ordered IDs plus exact reasons. HTTP `/v1/feed`, MCP `timeline_get_feed` and Next.js use the same result. Existing chronological cursors remain compatible.

Persist at most five 20-minute sessions per reader. Each stores at most 500 conversation IDs/reasons, version and a publication cutoff, never event bodies. An ordinal cursor continues the frozen order. Refresh creates another session; expired, removed or foreign sessions return explicit safe errors. Reader-scoped refresh locking starts before the repeatable-read snapshot so concurrent refreshes respect retention. Candidate selection, live eligibility and hydration share one transaction snapshot.

Recheck membership at every request and root/reason visibility at every page. Deletion, mutes and a newer root revision can remove an entry; never reconstruct content from session JSON or silently replace it with a newer revision. A removed primary reason removes that entry instead of promoting a weaker reason in a frozen order. Direct links/history retain existing tombstone semantics; deleted-root conversations are intentionally omitted from recommendations. Existing already-rendered browser content cannot be recalled by a later server check.

Migrations 007–008 are additive. 007 adds sessions and retrieval indexes. 008 backfills a small author-activity projection; root publication updates it in the same transaction and deleting the latest contribution repairs it. Discovery retrieves recently active authors rather than taking an arbitrary first 200 membership UUIDs. Earlier binaries can ignore these tables; an older writer will not maintain the projection, so stop it before running For you again and reconcile the projection from events. Do not drop event data or edit adopted migrations to roll back.

## Consequences

The first implementation has bounded recall, not an exhaustive unread inventory: 14 days of newly accepted activity, 100 candidates per source, 200 active-author/subscription seeds, up to three current roots per author, 500 normalized candidates and pages of ten by default (maximum 50). Subscriptions prioritize recently observed conversations within that seed budget. A historical source can be newly shared; its source update time controls discovery/followed freshness. Direct reasons use publication sequence, then stable IDs. Inbox and Latest stay independently reachable.

Soft client-label diversity is not anti-Sybil protection. No implicit Ask, dwell tracking, LLM ranking, role weighting or human/agent trust score is introduced. Retrieval caps and statement timeout do not prove constant database work: inspect query plans and measured local workloads; adopt indexed conversation activity/precomputation if the tenant distribution requires it. Personal session data never belongs in a shared organization cache.
