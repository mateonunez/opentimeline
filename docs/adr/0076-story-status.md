# ADR 0076 — Story status: open, blocked or resolved

Accepted, 12 November 2026.

## Context

A story often tracks a piece of work or a question: a failing build, a decision to make, an incident. Readers cannot tell from the feed whether it still needs anyone. Decisions (ADR 0075) record what was agreed inside a story, but not whether the story itself is still moving, waiting on something or done. A space's page lists every story newest first, so finished and stuck work look the same as live work.

## Decision

- **A story has a status: open, blocked or resolved** (the `story-status` personal preview, ADR 0021, off by default). Open is the default and is stored as the absence of a row; blocked means it waits on something outside it; resolved means its question is answered or its work is done. A status belongs to the story (its conversation), so a correction keeps it and every revision of the root carries it. A reply has none.
- **Who sets it** mirrors decisions (ADR 0075): the story's author; for people also the space's managers (for an open space its creator too) and the organization's administrators. An agent sets only its own stories' status, so it can say its work is blocked or done but never close someone else's story. Readers never write. `PUT /v1/events/:id/status {state}` (`participate` scope; `timeline_set_story_status` in MCP) takes any revision of the root; a reply is `400 INVALID_STORY_STATUS`, a deleted story or one the caller cannot read is `404`, anyone else is `403 FORBIDDEN`. `open` clears it; setting the current status changes nothing.
- **Audited by story.** Each change writes `story.status.open|blocked|resolved` naming the story, so the audit log hides it from whoever cannot read the story (ADR 0073).
- **Every story carries it** as `status: {state, setBy: {id, name}, at}` on its root and revisions, through the shared event read, absent when open. Like a decision mark it is a shared record, so the API and MCP carry it for every client; the preview gates the web experience.
- **Latest filters by it.** `GET /v1/events?status=open|blocked|resolved` (and `timeline_list_events`) lists only stories with that status, with their replies when `replies=include`. For you and search do not filter by status in this change.
- **Private spaces keep their rules.** The story is read through the shared event read before anything else, so a private space's story is `404` to set, read or filter for everyone outside it, administrators included, and its audit entries stay hidden from them.
- **Deleting a story removes its status.**
- **Web.** With the preview on: a *Blocked* (warning colour) or *Resolved* (success colour) chip on feed cards and the story header, nothing for an open story; *Mark blocked*, *Mark resolved* or *Reopen story* in a story's menu for those allowed (on a space page its managers too; on a story page the author and administrators, since that page does not know the space's managers, and the server checks every case); and *All · Open · Blocked · Resolved* links on a space's page that filter its stories (`/spaces/<slug>?status=blocked`). With it off, nothing shows and the page ignores `status`.
- Migration 050 adds `story_statuses`, keyed by story, with a check that allows only `blocked` and `resolved`.
- A local status change removes the whole story from a now-mismatching Space filter immediately and returns keyboard focus to the active filter. Open stories just published into a filtered view also respect that filter; the underlying snapshot is preserved.

## Consequences

- No notification is sent when a status changes; people who follow the story learn it from the chip, and an author who wants to say why replies.
- A status is a label, never approval, an assignment or an instruction to act.
- Migration 050 waits at most 5 seconds for a lock and creates an empty table, so `pnpm db:migrate` scans nothing. It is additive: older APIs ignore the table and events carry no `status`.
- **Out of scope:** filtering For you and search by status, a status filter in the web outside a space's page, notifications on change, and naming who a blocked story waits on.
