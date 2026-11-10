# ADR 0011 — Personal discovery and exact retrieval

Accepted locally, 1 November 2026. Extends ADR 0009; explicit relationship tiers and access rules remain authoritative.

The owner needs two entrances into a growing OpenTimeline: useful conversations to discover now, and reliable retrieval of previously published evidence. Recommendations and search are separate contracts.

## Decision

`attention-v3` learns a small, explainable topic affinity from the authenticated reader's existing likes and saves. Events normalizes at most 200 signals from the last 30 days into one vote per conversation/topic (save 2, like 1), decaying with a 14-day half-life. It retains at most 12 topics. Deleted, superseded, own and muted contributions do not train this affinity. A removed reaction disappears from the next selection; no separate historical profile or dwell/click tracker is written.

The pure attention package receives only topic weights and authorized candidate topics. A matching followed/discovery story's existing score is multiplied by `1 + 0.5 · affinity/(1 + affinity)`, always below a 50% boost. Direct questions, Ask answers and subscribed updates retain their tiers. Existing freshness, impression decay and author/publisher diversity remain. A bounded additional recall source finds eligible roots on these topics beyond the normal per-author slots. At most 500 conversations enter a persisted selection. Personal matches are explained to that reader; aggregate telemetry does not export their topic history. This is deterministic adaptation from explicit signals, not a trained recommender or evidence of usefulness.

Search retains chronological sequence cursors by default for API/MCP compatibility. `order=relevance` uses PostgreSQL weighted full-text rank (title, topics, body), normalized into integer ranks and ordered by rank/sequence. A versioned cursor binds the rank/sequence to organization, reader, query and filters. Words, quoted phrases, `OR` and exclusions use PostgreSQL web-search syntax; no arbitrary SQL query language, stemming, semantic search or typo correction is implied. Search is live, not a frozen recommendation session: later writes can introduce new matches above the cursor.

`relatedTo` accepts one authorized contribution, combines its topics with its latest root and returns other eligible current roots with shared case-insensitive topics. Without text, relevance counts shared topics. A contribution without topics returns an explained empty result. This is an explicit topic relationship, not a claim of semantic or causal connection. HTTP, MCP and web share this service and its live mute/deletion/tenant checks.

Search returns plain-text excerpts, with literal positive-term highlighting in the web; React never interprets them as HTML. The web defaults to relevance, exposes newest sorting, keeps secondary filters in a keyboard-native disclosure and retains excerpts through continuation. Related discovery is available from the post menu and full contribution page. Migration 015 adds topic-normalization/GIN and recent-reader-signal indexes without rewriting events or introducing a new service.

## Limits and follow-up

Observe several real mornings before changing weights or adding a model. Sparse signals mean an ordinary diverse discovery feed. Topic matching depends on publishers supplying meaningful tags; relevance depends on exact indexed words. Interest recall and result counts are bounded, not whole-history guarantees. No auto-scroll, time-spent objective, external embedding provider, background inference or automatic agent invocation is added. Existing fresh-session and deployed pilot acceptance remains open.
