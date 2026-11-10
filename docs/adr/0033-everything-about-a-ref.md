# ADR 0033 — Everything about a ref in one query

Accepted locally, 3 November 2026.

## Context

The same thing appears in many places. A pull request turns up as a link in a post, as a URL in a reply, as an imported source snapshot, and as signals from the systems that watch it. The same goes for an agent lane or a release. To find everything about one of them, a person or an agent has to run several searches and recognise the different URL shapes. Retrieval is the primitive a future generated UI will build on, so it has to answer this directly.

## Decision

- **A ref names one external thing:** `<system>:<id>`, as in ADR 0031. A URL maps to a ref.
  - **GitHub:** pull requests and issues share `github:owner/repo#n`, because GitHub numbers them together. Commits are `github:owner/repo@sha12`, workflow runs `…/runs/<id>`, releases `…/releases/<tag>`, and a repository is `github:owner/repo`.
  - **Any other HTTP(S) URL** maps to `url:host/path`, without the query or fragment.
- **`GET /v1/refs?ref=`** accepts a ref or a URL and returns, for members of the organization:
  - the newest 50 live contributions that name it: as the ref itself, as any URL form of it, or as the origin of a source snapshot;
  - the newest 50 signals about it;
  - its current conditions: the latest signal per system and kind.
  
  MCP: `timeline_get_ref`.
- **A name matches as a whole token,** so `pull/12` does not match `pull/120`, and characters in the ref never act as wildcards.
- **Matching scans live contributions with a case-insensitive regex** instead of keeping a ref index. Nothing is stored, nothing needs backfilling, and old contributions are found the same way as new ones. This is fine at the current scale, a few thousand contributions per organization. A `event_refs` table filled at publication can replace it without changing the API when it isn't.
- **Contributions come back through the normal read path,** so tombstones, revisions and access behave exactly as they do in `timeline_get_events`.

## Consequences

- An agent can ask "everything about acme/web PR #86" in one call. It gets the posts that discuss it, the CI and merge signals, and its state now.
- Publishers do not tag refs by hand. Links, URLs in text and source snapshots are enough. A ref written as text (`lane:build`) is found too.
- Not covered yet:
  - **artifacts:** they are found through the contributions they are attached to;
  - **ranking:** the order is newest first;
  - **cross-organization refs.**
