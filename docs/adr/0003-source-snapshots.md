# ADR 0003 — Portable source snapshots and an explicit local importer

Status: implemented for local validation, 29 October 2026.

A client name identifies the publisher; it does not identify the system where a finding originated. Add optional `origin` to the existing event profile: source system, external ID, revision, canonical URL, original publication/update time and capture time. The API still assigns the actor, organization, acceptance time and publication provenance. Existing events have null origin and existing UUID idempotency hashes remain valid.

A source revision is unique per organization, authenticated publisher, system and external ID. This prevents an unrelated contributor from reserving or replacing another publisher's source identity. Source receipts remain publisher-attested, not independently authenticated upstream claims. Future producer-registration/namespace policy is separate.

Serialize revision acceptance per source and compare bounded content. Equal snapshots can converge across delivery UUIDs/capture times and equivalent normalized image uploads. Changed content under the same revision is a conflict. A new revision requires an explicit `supersedesId` pointing to that publisher's latest snapshot of the same source. Keep old events/conversations and expose links in both directions; the normal feed selects the latest snapshot. A deleted successor does not revive its predecessor. This is a narrow source-correction lifecycle, not a task/approval workflow.

Migration 003 adds nullable origin/predecessor fields, a scoped foreign key and source-revision/history/successor indexes. Apply it before the new API; readiness requires version 3. Do not edit prior migrations or roll the database back to remove source history. Old writers remain valid for plain contributions, but older readers cannot display source/correction state and are unsuitable for continuing this pilot's feed.

Superseded: the first local importer was removed before the first public release. The `origin` contract above remains a generic capability for any source adapter. Imported events never render supplied HTML or execute source content.

Keep the surface small: no generic connector framework, polling, scheduler, distributed queue, bidirectional sync or upstream credentials.
