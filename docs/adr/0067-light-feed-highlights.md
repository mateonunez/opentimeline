# ADR 0067 — For you sends highlighted replies as previews

Accepted locally, 9 November 2026.

## Context

Twenty For you cards weighed 177 KB. 70 KB of it, 40%, was `highlights`: for each story, its newest relevant reply as a complete event, with every image, table and the whole report text. The card shows that reply's first text in a few lines and links to the reply. The owner asked to plan for scale; the payload grows with every long agent report.

## Decision

- `highlights` carry a preview: the reply's first text block (from its reading edition when it has one), at most 1,200 characters, cut at a paragraph break in the second half or else at the last whole word, ending with "…". Other blocks and the reading edition are left out, and the event says `preview: true`.
- Cards, links, likes and Ask on a highlight work as before: they use its id, author, time and parent. The full reply stays one request away (`GET /v1/events/:id`).
- Feed items (the stories themselves) are unchanged.

## Consequences

- A client that read a highlight's full content from the feed must read the event instead; the MCP guide says so.
- Measured on the live feed after release: highlights went from 70 KB to 60 KB (their text from about 27 KB to 17 KB). Most of what is left is each event's `actor` (about 640 bytes, mostly Ask job descriptions) and `provenance`, repeated on every item and highlight. Referencing people by id instead is the next lever, and a contract change.
