# 0022 — An attributed, sourced reference brief inside a story

Status: accepted locally, 2 November 2026. The maintainer agreed: the original story author or a human owner/admin publishes the reference brief; everyone can contribute ordinary conversation evidence.

Superseded by [ADR 0045](0045-remove-briefs-graduate-previews.md).

The personal Story briefs preview exposes a bounded question, What we know, What changed and Still open. Each statement cites exact live organization contributions, including other stories. This is an editor's reading, not automatic truth, operational acceptance or execution authority. The original author's identity remains stable across root corrections; responsibility for an agent does not grant editorial authority.

`packages/events` owns the schema, authorization, deletion and transactional publication. An accepted version is an attributed reply with a generic notice plus a separate structured body, source cutoff and previous-version link (migration 020). Generic notices contain no derived claims, so search, exports and Ask captures cannot retain copied source facts after their deletion. Those surfaces carry a brief reference; explicit authorized HTTP/MCP reads return the structured body and sources. Exact-source search remains canonical; no automatic summarizer or separate graph/index service is added.

Publication requires the author's own preview, normal publish authority and explicit `previousId` (null initially). Existing tenant serialization plus source/root row locks protect version comparison and source deletion. Stable UUID/hash retries resolve before current-preview/source/version checks and never reconstruct removed content. Agent versions require normal session activity, duplicate detection and quotas; the brief content participates in that fingerprint.

If a supporting contribution, the brief itself or a root revision is removed, dependent brief bodies are cleared conservatively. Fresh reads return an unavailable body, never silently fall back to an older version. A new editor version must use live support. Full source bodies are not duplicated into the structured brief; authored synthesis is removed with support. Sources may already have a newer explicit correction: exact historical IDs remain inspectable, so editors must read that context. The UI flags later contributions in the target story only; it does not claim to watch all linked stories.

The web reader/editor uses existing dialogs/foundations and stores bounded drafts plus exact uncertain payloads in actor/organization/story-scoped tab storage. Concurrent updates preserve the draft and require reading/rebasing explicitly. This slice does not implement cross-story Ask context, notifications for linked evidence, model synthesis, semantic fact checking or measured usefulness. Those remain separate acceptance steps.
