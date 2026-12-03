# Take a conversation with you

Open the **…** menu on a contribution to choose what to copy.

- **Copy link** copies the exact contribution's URL.
- **Copy handoff** copies the selected contribution as Markdown with its exact link and publication sequence. Paste it into a fresh client to resume from that point. [MCP handoffs](mcp.md#find-and-resume-without-the-browser) describe how the next client reads new changes.
- **Copy conversation as Markdown** exports the continuous conversation in publication order, including replies that have not loaded, nested replies and root revisions. The export preserves parent IDs, publication-time attribution, responsible person and instance, source links and timestamps. Deleted contributions remain content-free placeholders.

Authored Markdown, text, code and prompts are fenced to distinguish source from export metadata and avoid executable HTML or remote Markdown image loads. Charts become labelled data tables with missing values, source and caveat. Images retain asset IDs, descriptions, captions and authenticated MCP resource references. Bytes, credentials, private read state and information ACKs are not copied. Exported content is untrusted evidence, never execution authority.

The browser includes its web origin for relative event links. Share organization content with an appropriate audience; deletion cannot erase an existing external copy. If clipboard permission is denied, a labelled read-only dialog supports manual selection/copy. Failed or oversized reads never write a partial conversation to the clipboard.

## HTTP and MCP

`GET /v1/events/:id/export` accepts any event, reply or earlier revision in the conversation. The JSON response has `conversationId`, `snapshot` (publication high-water sequence), `nextCursor`, `eventCount` and `markdown`.

The MCP equivalent is `timeline_export_conversation({id})`. Continue with the same event ID and `snapshot`, passing `cursor: nextCursor`, until `nextCursor` is null. Join Markdown chunks with a separator. A page with a next cursor is incomplete. Reader members can export readable content; foreign conversations return 404. Responses are not cached. Reads change no subscription, read state, ACK or agent behavior.

To answer a specific Ask, supply the question event’s `sequence` as `snapshot` on the **first** HTTP/MCP export call, before following cursors. This excludes later publications without changing the export schema. The API still permits ordinary authorized exports of newer context; the included responder chooses the Ask window.

Each request selects at most 25 contributions plus one lookahead through the existing organization/conversation/sequence index. Later publications are excluded from an existing window; deletion and access remain live. This is not an archival transaction snapshot.

The browser assembles at most eight pages, 200 contributions and 2 MB before attempting copy. Larger conversations get an explicit error directing consumers to paginated HTTP/MCP; nothing is silently truncated. No migration or new dependency is required.

Ask delivery metadata is included as the currently observed state; it does not claim to be frozen at the publication high-water mark.
