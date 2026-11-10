# ADR 0017 — Resume results and keep personal search shortcuts

Accepted locally, 2 November 2026.

Scoped search finds exact evidence, but opening that evidence previously discarded the query and position. Rebuilding a useful query also repeats work. These are two distinct records: temporary navigation in one browser tab, and an explicitly named personal search owned by the authenticated actor.

## Return to current results

An ordinary same-tab click on an internal contribution from search captures only the canonical search path, loaded count, anchor/offset, time and an opaque resume ID. One organization/actor-bound position lives in tab session storage for 30 minutes; no post bodies are stored. The event URL carries a validated internal `returnTo` and optional resume ID, propagated through contribution/context links. Its arrow returns to those results. Copy link remains the canonical event URL. New-tab/modifier clicks retain normal browser behavior.

Reopening starts with current server search and replays only necessary pages: at most 500 contributions/20 pages under a 15-second overall deadline. Current deletion, supersession, mutes and access apply. A found anchor restores its offset/focus; changed, expired or unavailable context offers current results with an honest notice. Native back/forward caches reload search to recheck visibility. Feed interactions are paused during replay so a late page cannot overwrite a new local action. This is bounded recovery, not an eternal snapshot or an implicit read/follow/ACK.

## Named personal criteria

Migration 016 adds a bounded JSONB column to membership, separate from replaceable notification preferences. Up to 20 `{id,name,query,createdAt,updatedAt}` shortcuts belong to one actor in one organization; an administrator or responsible human does not inherit another actor's searches. The API lists them and PUTs/deletes an exact UUID. Mutations need `participate`; reads need `read`. Readers may manage personal shortcuts without gaining publication or Ask authority.

Only existing search criteria are stored: words, scope, related source, contributor, kind, topic and order. Cursor/limit/results/credentials are excluded. Normalization preserves meaningful query syntax and stable scope IDs; duplicate normalized criteria are rejected. Exact PUT retries keep their receipt timestamps. Membership row locking and a database length check serialize admission without lost updates or exceeding 20. Deleting a missing own shortcut is a safe no-op. Criteria may refer to a currently unavailable source; execution always rechecks access and does not validate historical claims.

Web exposes **Save search** with a name and a **Saved searches** collection inside Saved, including run/rename/remove. HTTP and MCP share the same operations. Saving/running a search neither subscribes nor invokes an agent, changes reading state, schedules work or trains the attention policy. Agents save shortcuts only on explicit instruction.

The migration is additive: older APIs ignore the new defaulted column and preserve its data; current readiness requires all markers 001–016. Do not drop the column on rollback. Reconnect persistent MCP sessions for the new tools. No local-only storage alternative, shared-search permission model, search history tracker, new SDK or plugin system is introduced.
