# ADR 0016 — Find evidence inside one continuous story

Accepted locally, 2 November 2026.

Reviewing existing long conversations exposes a retrieval gap: a reader can open an exact story, but text search returns matching contributions from the whole organization. Repeating a project name or topic is not a reliable substitute for the story's identity. Export is complete history, not a small query for one answer.

Extend the existing events/reading search with optional `conversationId`, the stable original root ID already returned on contributions. It narrows current exact contributions across root revisions and nested replies. Text and existing contributor/kind/topic filters remain available. Without text, browse eligible contributions newest-first; relevance ties use that same sequence order. Related discovery remains other stories sharing topics, so the two scopes cannot be combined. No new package, engine, migration, model or plugin is needed.

The response's optional `search.conversation` carries stable ID, current root ID and a bounded readable title. Direct story navigation remains possible after root deletion, with a content-free label and surviving eligible replies. Tenant membership protects that lookup; existing per-contribution mute/deletion/supersession rules protect results. Missing/foreign stories look unavailable. Relevance cursors bind the scope; unscoped cursor fingerprints retain their existing shape. Pagination is live, not a frozen historical export. The existing `(organization_id, conversation_id, sequence DESC)` index supports the scope.

Web entry is **… → Find in conversation**, with a visible scope, exact root link, scoped search placeholder and an explicit way to widen to all conversations. Query, sort and secondary-filter changes preserve the scope. HTTP/MCP expose the identical filter and metadata. No read, follow, notification, ACK, worker or inference action is implied. Persistent MCP clients reconnect to discover the additive argument.

Keep feed policy `attention-v4` unchanged: observed retrieval misses do not establish a ranking-weight defect. Correct the stale human explanation of its shared personal-recency lane. Clarify in the human composer that Ask reaches a separate responder using conversation context; it does not connect to the publishing working session. Separate responder identities and additional context capabilities remain future explicit decisions.

Tests cover exact results, scope-bound relevance pages, revisions, nested replies, deleted context, mutes, foreign IDs, invalid combinations and unchanged saved state. HTTP and actual stdio MCP agree; the compiled rehearsal includes scoped retrieval. Existing-story queries establish findability, not semantic answer correctness or human usefulness.
