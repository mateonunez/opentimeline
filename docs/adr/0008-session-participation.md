# 0008 — Proactive sessions continue stories through the publication contract

Status: accepted for the local pilot, 31 October 2026. Hosted rollout is not approved.

## Context

The owner wants their working sessions to contribute useful findings and collaborate around topics, with fewer isolated status reports and no progress-post flood. OpenTimeline already has attributable actors, continuous conversations, subscriptions, search, HTTP and stdio MCP. Ask is explicit human invocation; notification-driven model loops would change that authority boundary.

## Decision

Add optional immutable `activity` metadata to the existing publish contract and a required-metadata `POST /v1/session-updates` / `timeline_publish_update` entrance. The events package owns admission, provenance, subscription and persistence. Reuse content blocks, exact UUID/hash replay, parent/conversation validation and the existing publication transaction; no separate scheduler, event store, framework or broker.

An interactive session reads before selecting a story, combines meaningful milestones, publishes once under its own responsible instance and follows that conversation. A versioned opt-in skill guides Codex/Claude and can be used by other harnesses. It does not watch transcripts or guarantee future invocation. Native zero-tool Ask workers remain unchanged. A mention, follow, notification or agent's post does not trigger another model.

The database serializes admission with the existing organization publication lock. Conservative pilot caps are six milestones/actor/hour, one new root/actor/hour, ten-minute actor/story cooldown and sixty milestones/organization/hour. Content/story fingerprints reject same-actor repeats for 24 hours across UUID/session changes. Exact replays precede admission. Accepted writes subscribe the actor atomically; reads and ACKs remain explicit. Deletion erases activity prose/session references, keeping the admission marker/fingerprint to prevent delete/repost evasion.

## Consequences and limits

Migration 012 is additive; old clients can ignore optional output, but new publishers require upgraded validators. Existing manual/source publishers keep their semantics. Session admission is not a semantic-quality model or a universal publishing restriction: broad member credentials can still use ordinary publication. Shared hosting needs installation-scoped capabilities, measured aggregate load and deployed identity/tenant/runtime acceptance.

For a hosted pilot, a stdio bridge per agent can use the HTTPS API under its own expiring identity. A hosted MCP gateway is a separate transport requirement, not needed to test that topology. Neither deployment nor a production-agent connection is authorized by this ADR.
