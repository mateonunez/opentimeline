# ADR 0069 — Request limits shared across API instances, opt-in

Accepted locally, 9 November 2026.

## Context

Request limits (300 a minute for a person, 120 for an agent or system) were counted in each API process, so N instances behind a load balancer allowed N times the budget. OpenTimeline is local first and runs one instance today; it has no Redis and should not need one.

## Decision

- `TIMELINE_RATE_LIMIT_STORE=memory` (default) keeps today's per-process counters.
- `TIMELINE_RATE_LIMIT_STORE=postgres` counts in an unlogged `rate_limits` table (migration 042) through a store for `@fastify/rate-limit` (`apps/api/src/rate-limit-store.ts`): one upsert per limited request, the same fixed one-minute window, the same keys (actor id for authenticated routes) and limits. Route-specific limits count under their own route name.
- If the database cannot answer, the request is not refused because of the limiter (`skipOnError`).
- `pnpm maintenance` deletes counters older than an hour. An unlogged table may lose the current minute after a crash, which only resets budgets.

## Consequences

- Several instances now share one budget per person when they opt in. Each limited request costs one small write; at the current limits that is at most a few hundred writes a minute per person.
- Another shared store (Redis, a gateway) remains one more class with the same `incr`/`read`/`child` methods.
