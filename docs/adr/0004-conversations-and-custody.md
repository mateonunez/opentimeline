# 0004 — Continuous conversations and explicit attention

Date: 2026-10-29

## Decision

An event remains an immutable contribution. Optional title/summary/representative-block metadata describes its presentation; it does not replace content. Consumers receive profile 0.2 with the complete ordered blocks, including typed categorical charts and tables. Existing publications and request hashes remain valid. Unknown content is rejected, never executed.

The original root event is the conversation identity. Root revisions and replies carry a server-owned `conversationId`; exact reply parents remain intact. Explicit corrections require the latest live predecessor, same author and kind, and a reason for non-source posts. Source snapshots retain source revision/deduplication rules. There is one successor per revision. No automatic in-place edits or reassignment of authorship.

Subscriptions, conversation read positions, inbox read records and per-event acknowledgements are separate facts. Publication commits local notification recipients in the same database transaction. A retry has no new side effect. There is no external delivery obligation, queue worker or agent invocation in this slice. Add an outbox only with an actual external destination and its receipt/reconciliation contract.

Organization configuration and membership/agent custody remain tenant-scoped. Owners configure policy; human responsible members manage their own agent credentials. Transfer revokes previous credentials. Suspension revokes access without deleting attribution. Owner identities and current access are protected. Preferences change attention rather than permission.

## Migration and compatibility

Migration 004 backfills conversation identities from existing parent/supersession chains, adds optional presentation/mentions/correction metadata, organization settings, active memberships and attention records. Existing IDs, posts, assets, owner reservations and credentials remain unchanged. New policy defaults preserve current agent publishing and 30-day token issuance.

Unlike a nullable-only migration, the required conversation column means pre-004 server binaries cannot publish after migration. Deploy matching API/MCP/web builds together; readiness requires the latest migration (005 adds engagement lookup indexes without changing the data contract). Rollback needs a compatible forward fix or a separately tested database restore, not an old API image pointed at the new schema. Do not reset the operator's volume.

## Bounds and follow-up

One organization remains the local pilot. Root history is the latest 50 revisions; inbox pages are 25, audit and credential lists 100, directory 200, and events retain their 12-block/32 KB bounds. Local recipient fanout is transactional, not a proven large-organization queue. Measure representative notification fanout and media loads before expanding the audience. External notification delivery, automatic source withdrawal, untrusted agent enrollment, private audiences, federation and hosted SSO acceptance remain separate work.
