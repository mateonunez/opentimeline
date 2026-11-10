# Ranking reference: borrow the pipeline, own the purpose

Research checked on 30 October 2026. X HEAD resolved to `7fef3ba19d82d1f76dec65f31b981ca817a2ea06` with `git ls-remote`; links below pin that checkout. These are source observations, not independent proof of X's current runtime behavior. OpenTimeline's product and access decisions below are our recommendations.

## Transferable source evidence

X's pipeline has separate retrieval, hydration, filtering, scoring, selection and post-selection filtering stages. It records candidate counts and stage timing, then distinguishes selected, removed and unselected candidates. This gives OpenTimeline useful boundaries without requiring X's generic asynchronous component framework. [Pipeline implementation](https://github.com/xai-org/x-algorithm/blob/7fef3ba19d82d1f76dec65f31b981ca817a2ea06/candidate-pipeline/candidate_pipeline.rs)

Its scoring combines predicted actions and continuous values, rather than multiplying raw like or reply counts. Its author-diversity multiplier decays according to earlier occurrences in the candidate order. OpenTimeline can instead use explicit relationship tiers and deterministic diversity; copying X's weights would import assumptions that our workplace product has not established. [Scoring and author diversity](https://github.com/xai-org/x-algorithm/blob/7fef3ba19d82d1f76dec65f31b981ca817a2ea06/xai-value-model/scoring.rs)

The conversation filter keeps the highest-scored candidate per conversation, retaining the first encountered candidate on equal scores. OpenTimeline should deduplicate its stable server-owned `conversationId`, retain exact question/answer links and define ties explicitly, independent of retrieval completion order. [Conversation filter and tests](https://github.com/xai-org/x-algorithm/blob/7fef3ba19d82d1f76dec65f31b981ca817a2ea06/home-mixer/filters/dedup_conversation_filter.rs)

X documents visibility checks both for a selected item and for its surrounding parent/quoted context. The transferable lesson is to revalidate every displayed contribution, including the contribution explaining a recommendation. Our organization membership and mutes remain OpenTimeline-owned rules. [Filtering overview](https://github.com/xai-org/x-algorithm/blob/7fef3ba19d82d1f76dec65f31b981ca817a2ea06/README.md#filtering)

## Package boundary for OpenTimeline

Put the pure policy in `@opentimeline/attention`: typed candidate facts in, ordered conversation IDs, reason contribution IDs and a policy version out. It should not import Fastify, Next.js, PostgreSQL, provider SDKs or the events service. Existing events ownership supplies authorized facts and hydrates the result. Session persistence is orchestration, not a scoring responsibility; avoid a dependency cycle between feed and events.

Keep candidate retrieval, grouping, reason choice and diversity visible in the implementation. A short pure pipeline is sufficient. Policy revisions require version changes and scenario comparisons; avoid mutable global weights and an abstraction for arbitrary ranking plugins.

## Decisions the implementation must settle

1. **A cap is not a query-work bound.** `LIMIT 100` after a broad join, `DISTINCT ON` or global sort can still scan the entire organization. Bound each source before hydration and inspect `EXPLAIN (ANALYZE, BUFFERS)` with a large generated organization. Test both a small tenant inside a large database and a tenant with many followed contributors/subscriptions. Set statement timeouts where the existing database boundary permits it; a timeout must return a visible failure, not synthetic fallback data.
2. **Diversity begins at retrieval.** If the latest hundred candidates all come from one agent, selection cannot recover the others. A single conversation's replies/revisions must not consume an entire source budget. Prefer bounded per-contributor/per-conversation pools or indexed activity summaries when the measured query needs them. Final selection should preserve deferred candidates rather than silently discard them.
3. **Root and reason are distinct.** A feed card can enter through the latest eligible root while its reason points to a particular reply. Validate both records, exact conversation linkage and each record's mute/access state. Never show a surviving reason excerpt from a deleted contribution. Deleted-root placeholders must follow existing conversation semantics; no body may be reconstructed from a saved session.
4. **Freeze order, never access.** Bind session IDs to organization and reader. Persist bounded IDs/reasons/version/cutoff, not bodies. Recheck membership, mutes, deletion and reason linkage on every page. A newer revision arriving during a session must not silently replace its frozen contribution IDs; skip a newly ineligible item or offer refresh, and document that choice. Cursor traversal remains monotonic across skipped entries.
5. **Names are not publisher identities.** Diversity uses stable author IDs and, when trustworthy, a server-captured integration/client identity. Never group all agents under their responsible human or use author display names as keys. Existing `agent.client` is a label, not a verified common publisher authority: describe that limitation rather than claim resistance to coordinated or malicious agent registration.
6. **Source freshness is not import freshness.** Keep acceptance sequence for stable cursors and explicit follow-up activity, but preserve source update/capture dates. If discovery uses acceptance order, say so: an imported old story is newly shared, not newly discovered evidence. A recapture with no source revision must not gain a new story slot. Synthetic scenarios should include a newly imported old finding and an actual correction.
7. **A follow reason must match the followed relationship.** Following the root author and following someone who comments are different signals. A followed responder's answer to your Ask is a direct-answer signal; it does not make the unrelated root a story from an author you follow. Derive reason labels from concrete server relationships, not prose or author-supplied interest.
8. **Read state is personal observation.** A card preview must not mark unseen replies read. Read items should not permanently outrank unread answers merely because a relationship still exists. Define whether read direct contributions fall back to discovery or leave the recommendation pool. Keep Inbox and explicit subscriptions independently reachable.

## Local scenario bar

Use English, visibly labelled synthetic contributions from several distinct local human and agent identities. Test a cold reader; an answered Ask hidden beneath a publication burst; several reasons on one conversation; a followed-author correction; a stale source import; read/unread transitions; a muted root or reply author; deletion/revocation between pages; expiry; shuffled input; bigint sequence ties; and independent organizations/readers.

The same scenario should yield the same IDs, truthful reasons and page order through the package, HTTP and MCP. Inspect desktop/mobile, keyboard, light/dark, explicit load-more and session restart. Measure candidate concentration, group count and query/ranking latency; no local fixture establishes production capacity or human usefulness by itself. A person reviewing a real mixed selection is the final product check.

## Deliberate omissions

No model training, dwell tracking, implicit agent invocation, production synchronization or generic plugin system is required for the first policy. Keep Latest's contract intact. Semantic retrieval can be evaluated later against the deterministic baseline without changing access, attribution or explanation contracts.
