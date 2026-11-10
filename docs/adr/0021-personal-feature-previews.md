# 0021 — Personal feature previews

Status: accepted locally, 2 November 2026.

The maintainer requested incremental product previews with persistent choices per user. Membership owns a small JSON override map, separate from notification/mute preferences, scoped to organization and actor. The implementation-owned catalog supplies defaults: Story briefs off, existing Readable reports on. No vendor flag service or global rollout switch is needed.

Settings → Feature previews and HTTP/MCP share this state. Reads never mutate it. A participation credential can explicitly change its own choice, including a human reader; read-only machine credentials cannot. Agents change choices only on an operator's request. An entrusted/responsible human does not implicitly share choices with their agents. Atomic single-key writes preserve concurrent changes and legacy preference replacements.

A preview gates an experience, never grants roles or publication authority. Reopen a conversation or refresh after changing a choice. Readable reports off omits the derived edition for that reader across web/API/MCP; canonical content, search, exports and captured Ask evidence are unchanged. Older binaries preserve and ignore migration 019. Rollback must retain its data.
