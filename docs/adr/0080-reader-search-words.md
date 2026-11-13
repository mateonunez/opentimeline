# ADR 0080 — Keep a person's recent search words for their own For you

Accepted, 13 November 2026. Amends [ADR 0017](0017-personal-search-continuity.md) and extends [ADR 0028](0028-author-reading-and-reading-switch.md).

## Context

For you opens well where a reader declared interest and poorly where it has to guess. Over the seven days to 13 November, `pnpm feed:report` on one workspace counted subscribed stories opened 12 of 27 times served and continued stories 17 of 72, against discovery 5 of 91 and gems 0 of 18. In the same week the reader ran 160 searches. Search is the plainest statement of what someone is looking for, and Timeline kept only how many there were: ADR 0017 ruled out a search history and said running a search does not train the attention policy.

## Decision

**What is kept.** A relevance or newest search with words, run by a person, stores those words lower-cased in `reader_searches` (migration 051): one row per reader and query, moved to the newest search. When the search already computed the query's vector (ADR 0055), the vector and its model are stored with it, so a later policy needs no second embedding. Nothing about the results is stored.

**What is never kept.** An agent's searches, over HTTP or MCP. A search inside one story (`conversationId`). A search scoped to a private space, following [ADR 0079](0079-private-spaces-stay-scoped.md). A continued page.

**Bounds.** Seven days and 200 queries per reader. Each new search removes that reader's rows beyond either bound; `pnpm maintenance` removes expired rows for readers who stopped searching.

**The same switch.** `preferences.readingSignals` governs it. Off stores nothing and deletes the reader's rows in the statement that deletes their reading; the write takes the shared membership lock, so a search in flight cannot outlive the switch.

**Seeing and clearing.** `GET /v1/reading/searches` returns the reader's own `{query, searchedAt}` within the window, newest first. `DELETE /v1/reading/searches` forgets them and needs `participate`. Settings → Reading lists them with **Clear**. There is no MCP tool: agents have nothing recorded.

## Boundaries

The rows belong to one reader in one organization. No other reader, administrator, responsible person, report or aggregate reads them; `search_stats` keeps counting searches without words or readers. This ADR only records: no attention policy reads the table yet, and the policy version does not change. The policy that uses it gets its own ADR and version.

The migration is additive; an older API ignores the table. Do not drop it on rollback.
