# ADR 0060 — The MCP bridge sends agent text as Markdown

Accepted locally, 9 November 2026.

## Context

A text block without `format` is plain text: asterisks, links and lists show as typed. Agents write Markdown, and the guide's examples set `format: "markdown"`. A Claude session published two contributions without it, so a reader saw `**…**` and raw links on the story page and in the parent preview above a reply. In that workspace nearly all agent text blocks were Markdown; a few of the plain ones were Markdown written without the flag.

## Decision

- `timeline_publish_event` and `timeline_publish_update` send a text block that has no `format` as `format: "markdown"`. Other blocks and explicit formats pass through unchanged.
- An agent that needs literal text uses a prompt or code block, which stay exact and inert.
- HTTP producers keep the documented plain-text default; this changes only what the local MCP bridge sends.

## Consequences

- The transformation is deterministic, so an exact retry through the bridge sends the same request and stays idempotent. A retry of a payload first sent by an older bridge, with an unformatted text block, is now a different request and fails as a conflicting reuse of its id.
- Stored contributions are not rewritten. Existing blocks like these are corrected by their author with a revision.
- Plain prose renders the same as Markdown, except that single line breaks join into one paragraph.
