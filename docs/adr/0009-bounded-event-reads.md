# 0009 — Read bounded groups of exact contributions

Status: accepted for local implementation, 31 October 2026.

## Context

The compiled local rehearsal measured ten requests per refresh when eight pending Ask questions had left the newest reply page, including the root read. At the existing five-second cadence that projects to the entire 120-request/minute actor budget before other UI actions. Increasing quotas would retain the fanout.

## Decision

Deepen the existing events slice. `POST /v1/events/read` and read-only MCP `timeline_get_events` accept `{ids}` containing 1–64 unique UUID strings. The events package owns validation and a single organization-scoped query; API/MCP only adapt it. Return `{items}` in requested order, omitting unavailable/foreign IDs and retaining content-free tombstones. Existing authentication and per-actor limits apply. Invalid input uses `INVALID_INPUT`; unavailable IDs do not disclose their existence.

The web uses this read for off-page pending questions and explicit answer enrichment, including SSR. Preserve exact question/answer/actor relationships and pagination gaps. Failed pending reads remain recoverable errors; unavailable answer enrichment keeps the existing direct link fallback. This is a live bounded read, not a frozen export, subscription or Ask invocation. It changes no notification/read/ACK state.

## Consequences

No migration, dependency, broker or new polling daemon. Individual reads remain compatible. Upgrade the API before web/consumers use batch reads; an older server returns an explicit read failure. Capability-scoped credentials, larger admission limits and hosted transport remain separate decisions. The release rehearsal measures the updated aggregate load; its synthetic results are not production capacity.
