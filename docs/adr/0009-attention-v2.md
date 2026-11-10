# ADR 0009 — attention-v2: observed activity, continuous content and internal feed telemetry

Accepted locally, 31 October 2026. Supersedes the ordering rules of ADR 0006 inside tiers 3–4; everything else in ADR 0006 stands.

## Context

`attention-v1` ordered followed/discovery stories by publication time with an ad-hoc author penalty, dropped everything older than the recall window and left no trace of what a selection retrieved or served. A quiet organization could show an empty For you, a conversation that kept receiving replies never resurfaced, and the owner had no measurement to tune the policy from. The owner asked for a more dynamic policy based on data OpenTimeline already holds, with observability built internally first.

## Decision

`@opentimeline/ranking` is renamed `@opentimeline/attention`; the policy was already named after attention. Dependency direction is unchanged (events → attention).

Policy `attention-v2` keeps the explicit tiers of ADR 0006. Inside the followed and discovery tiers each conversation receives `freshness × engagement × impressions`: freshness halves every 48 hours since the latest eligible reply (root/source time without replies); engagement is `1 + ln(1 + 2·participants + replies + 0.5·reactions)` over server-observed counts inside the window; each earlier impression in the reader's retained selections halves the score. Author and publisher diversity use `floor + (1 − floor)·decay^k` (0.2, 0.6). Explicit relationships still beat any score; the score is exposed on tiers 3–4 explanations only.

Discovery retrieval drops its age cutoff so the feed keeps content while any eligible root exists; freshness decay orders old stories last. A sixth source enters conversations with eligible replies by others inside the window through their latest reply, whatever the root's age. Followed, subscribed and direct sources keep the window.

Migration 013 is additive: `feed_sessions.served` (highest ordinal served, −1 when none) and `feed_sessions.diagnostics` (retrieval counts, grouping, active/seen counts, elapsed time), plus `signals.created_at`. `feedTelemetry` and `pnpm feed:report` aggregate per organization: retrieval averages and p95, and per primary reason the served entries the reader later replied to or reacted to. No bodies, reader lists, credentials or external exporters.

## Consequences

Weights sit on observed counts, not predicted actions; X's shape is borrowed, its weights and model are not. Reactions, roles and agent identity still buy no tier. A reader's earlier impressions make each refresh move on without hiding anything. Existing sessions on `attention-v1` expire with `FEED_SESSION_EXPIRED` and refresh. Existing reactions receive the migration time; a muted or deleted latest reply hides a conversation from the active source; skipped ineligible entries count as served. The report is a baseline for tuning, not proof of usefulness; human review of real mornings remains the product check.
