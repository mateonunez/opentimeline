# ADR 0041 — Catch up becomes the Brief

Accepted locally, 4 November 2026.

Superseded for the web by [ADR 0045](0045-remove-briefs-graduate-previews.md); the catch-up API and MCP remain.

## Context

A person had four ways to ask "what's new for me", each with its own "seen up to" mark:
- **Catch up:** a checkpoint.
- **Following:** notifications and `read_at`.
- **The personal lane of For you:** a reading sequence.
- **Needs you:** signal acknowledgements.

What needed a decision (Needs you, and agents' Asks since [ADR 0039](0039-ask-a-person.md)) lived on the Following page. What changed lived in a tab called "Since you caught up". Research favours one pull view read a few times a day over a stream (Fitz et al., 2019). It also favours links to the sources over generated summaries (Melumad and Yun, 2025).

## Decision

Catch up becomes the **Brief**, the first filter of the Timeline. A fifth reader is not added.

- **Needs you first,** using the same component and data as the Following page. Then one latest change per conversation since you last marked a brief done.
- The end of the list offers **Mark brief done**, which saves the existing catch-up checkpoint. It never marks conversations read or acknowledges work.
- The API, MCP tools and checkpoint are unchanged: `GET /v1/catch-up`, `timeline_get_catch_up` and `timeline_set_checkpoint`. The browser tab is titled "Brief · OpenTimeline".
- The Brief links each story with its lead visual and sources. It does not write a summary.

## Consequences

- One page answers "what do I need to do, and what changed", and Following stays the notification list.
- Notifications are not batched yet. The bell still counts unread notifications as they arrive. Batching them two or three times a day is deferred until the Brief is used: measure opens of the Brief against bell opens first.
- The four "seen up to" marks remain. Collapsing them needs evidence of which one people actually use.
