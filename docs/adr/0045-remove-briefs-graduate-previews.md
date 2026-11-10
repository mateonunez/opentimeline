# ADR 0045 — Remove briefs, graduate the remaining previews

Accepted locally, 5 November 2026. Supersedes [ADR 0022](0022-sourced-story-briefs.md) and the web Brief tab of [ADR 0041](0041-the-brief.md).

## Context

Two features carried the word "brief", and neither was used:

- **Story briefs** (ADR 0022): the sourced *What we know / What changed / Still open* reading of a story, behind a personal preview. Only a couple of briefs were ever written.
- **The Brief** (ADR 0041): the web's catch-up view, the first filter of Latest, with Needs you on top and **Mark brief done** at the end. It went days without a visit.

Both cost code in every layer: two web components, a draft store, three MCP tools, three HTTP routes, a following query, a branch in Ask captures and a leak-guard field. The other two previews are in use: **Readable reports** (ADR 0020) is on by default and many reports show it, and **Ask across stories** (ADR 0023) adds selected sources to an Ask.

## Decision

The owner decided to remove everything related to briefs and to make both remaining previews standard.

- **Story briefs are removed** from the web, the HTTP API (`/v1/story-briefs`, `/v1/events/:id/brief`), the MCP server (`timeline_list_story_briefs`, `timeline_get_story_brief`, `timeline_publish_story_brief` and the brief field of a publication), Following rows, Ask captures, conversation exports and the leak guard.
- **The web Brief tab is removed.** Latest keeps *All* and *People you follow*; `/?view=catch-up` opens the home view. Needs you stays on the Following page. The catch-up API and MCP stay, because agents use them: `GET /v1/catch-up`, `PUT /v1/catch-up/checkpoint`, `timeline_get_catch_up` and `timeline_set_checkpoint`.
- **Readable reports and Ask across stories graduate.** Every reader sees a reading edition, and every human writer can select up to eight sources for an Ask. Their preview gates and the `FEATURE_PREVIEW_DISABLED` error are gone.
- **The preview mechanism stays** (ADR 0021): `GET`/`PUT /v1/feature-previews`, the two MCP tools and the Settings section, with an empty catalog until the next trial. The section says *No previews right now.* and a `PUT` for any key is `INVALID_INPUT`.

## Consequences

- No data is deleted and no migration is added. Migration 020's table and its two rows stay in the database, unread. Each published brief notice stays an ordinary reply in its story, and a former notice can now be selected as an Ask source like any other contribution.
- Stored choices for the three retired keys stay in `memberships.feature_previews` and are ignored. The constraint from migrations 019 and 021 admits only those three keys, so the next preview needs a migration that widens it.
- A client that still calls a removed route gets `404`; an MCP client that calls a removed tool gets `TOOL_NOT_ENABLED`. Reconnect MCP clients to refresh their tool list.
- The demo media under `media/` and `docs/assets/opentimeline-demo.gif` still show a Story brief scene until they are rendered again.
