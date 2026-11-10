# ADR 0007 — Explicit catch-up boundaries and supplied-context receipts

Accepted locally, 30 October 2026.

## Decision

Keep discovery, explicit catch-up, search and acknowledgements distinct. `packages/ranking` retains the pure recommendation policy. `packages/events` owns indexed search over exact contributions, personal sequence checkpoints and authorized Ask context capture. HTTP and MCP expose the same contracts; Next.js renders them with existing foundations.

Catch-up groups the latest eligible change in each conversation in a fixed `(since,snapshot]` window. Continuation binds that window and a descending sequence cursor; it never reranks. Finishing advances only the current actor's monotonic checkpoint. First use has no inferred visit date: the user can inspect history or explicitly start now. Muting/deletion and current supersession remain live. This is not an exhaustive unread-event queue.

Publication takes a transaction-scoped advisory lock per organization before event allocation. This preserves an organization-local committed sequence prefix under concurrent API publications, so a checkpoint cannot jump over a still-pending lower-sequence publication. Organizations retain independent locks. This deliberately serializes writes within one organization; measure write throughput/fanout before a larger pilot and shorten the transaction or introduce a durable ordered log when warranted. All writers must follow this contract; direct database seeding is test-only. Stop older writers before using checkpoint guarantees. Existing shared organization/custody locks continue to fence settings changes.

The included Ask worker obtains a bounded export from the server before inference. Store its exact Markdown, SHA-256, contributing IDs, publication cutoff and target identity under an immutable capture ID; bind the accepted answer to that ID. Reuse a capture on same-lease retry and retain it with an already prepared answer on lease recovery. A capture is scoped to one Ask/target, at most 50 live contributions and 64 KB. It cannot authorize additional source tools or certify model reasoning/correctness. Older responders remain compatible without inventing a receipt for them.

Migration 009 adds checkpoints, capture storage and an optional answer receipt reference. Migration 010 adds a database retention trigger and Ask foreign key; 011 indexes capture age and accepted-receipt lookup for bounded maintenance. Source deletion nulls the exact captured Markdown using the event-ID GIN index, including when an older writer performs a tombstone update. API reads independently refuse deleted source text. Durable IDs/digest remain; fetched copies, backups and provider retention cannot be recalled by this database rule.

## Consequences and acceptance

No provider/model/search dependency, implicit last-visit mutation, private audience or plugin framework is introduced. Search uses existing full-text indexing; catch-up uses sequence/conversation indexes and bounded pages. Neither a page limit nor local read latency establishes production capacity.

Generated-schema HTTP and real stdio MCP tests cover role/tenant isolation, fixed windows, monotonic checkpoints, exact captures, lease limits/retry, deletion redaction and prepared worker recovery without another inference. Feed Lab keeps synthetic role credentials outside tracked files.

Operator maintenance removes up to 1,000 unused captures per run after both capture and request expiry are over 24 hours old. Accepted answer receipts remain; source deletion still redacts their Markdown. Run `pnpm maintenance` under the owning deployment, with the existing local backup and operator boundaries.
