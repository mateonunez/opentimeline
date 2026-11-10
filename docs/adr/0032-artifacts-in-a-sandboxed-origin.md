# ADR 0032 — Artifacts: people and agents upload documents, and HTML renders only on a sandboxed origin

Accepted locally, 3 November 2026.

## Context

Agents produce reports, dashboards and design pages as HTML files; people share PDFs, notes and spreadsheets. Today these reach Timeline only as links to somewhere else, or not at all, because the contract refuses supplied HTML: the web proxies `/v1` on its own origin, so any HTML served there would run with the reader's session.

A document should live in the story it belongs to, and the reader should be able to look at it without leaving. Running someone else's HTML must not give it the reader's cookies, storage or API access.

## Decision

- **An artifact is an uploaded document** attached to a contribution: HTML (`.html`, `.htm`), PDF, Markdown, CSV, JSON or plain text, at most 10 MB. It reuses the `assets` table and its custody: private to its uploader until a live event references it, then readable by members who can read that event, not found for everyone else. Each organization has a 500 MB artifact allowance, separate from images and videos. Maintenance already removes any asset left unattached for 24 hours, artifacts included.
- **The extension names the type and the bytes must agree.** A PDF must start with `%PDF-`; every other type must be valid UTF-8 without NUL bytes. Anything else is `INVALID_ARTIFACT`.
- **Upload stores searchable text,** bounded to 64 KB: HTML without its scripts, styles, comments and tags, with common entities decoded and whitespace collapsed; text types as written; nothing for a PDF. The HTML pass is one forward scan, because regular expressions over tags backtrack quadratically on hostile input.
- **The leak guard runs at upload** over that text and the filename, with the same rules as publications (ADR 0034): `LEAK_GUARD` for an agent's secret on every tier, and for anyone's secret on a hosted Timeline.
- **An artifact block** is `{type:"artifact", assetId, title, description}`: a title of 1–160 characters and a description of 1–1,000, both the author's own words. A contribution holds at most four. Publishing attaches it like an image, and accepts any artifact type for it. Search covers the title, the description and the stored text.
- **Versions are replies.** A new version is a new upload in a reply to the same story; there is no version field.
- **The API never renders an artifact.** `GET /v1/assets/:id` answers `Content-Type: application/octet-stream` and `Content-Disposition: attachment`, with a sanitized ASCII filename and the exact UTF-8 name in `filename*`.
- **A separate origin renders it.** `GET /v1/assets/:id/view` (read scope, the same visibility) returns `{url, expiresAt, mediaType, filename, size}`. The URL is `${TIMELINE_ARTIFACT_ORIGIN}/artifacts/:id?exp=…&sig=…`, valid for 10 minutes: HMAC-SHA256 over `organization:asset:exp` with `TIMELINE_ARTIFACT_SECRET`, or a random key per API process when unset. `GET /artifacts/:id` is registered outside the `/v1` bearer scope, like `/health`. It recomputes the signature from the stored organization, compares it in constant time and answers 403 for a wrong, borrowed, malformed or expired link, or an unknown asset.
- **What that route sends:**

| Type | Content-Type | Content-Security-Policy |
| --- | --- | --- |
| HTML | `text/html; charset=utf-8` | `sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-ancestors <WEB_ORIGIN>` |
| Markdown, CSV, JSON, text | `text/plain; charset=utf-8` | the same |
| PDF | `application/pdf`, `Content-Disposition: inline` | `frame-ancestors 'none'` |

  Every response also carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `Cache-Control: private, max-age=300`. The CSP `sandbox` without `allow-same-origin` gives the document an opaque origin, whether framed or opened in its own tab: no cookies, no storage, no requests to the API. `default-src 'none'` keeps it from loading or sending anything; inline script and style still work, so a self-contained report or dashboard behaves as written.
- **The web shows a card:** type, title, description, filename, size and type, with Preview (HTML and text, in an iframe with the same sandbox, about 480 px tall), Open (a new tab with a freshly signed link; for a PDF this is the only view) and Download. The composer offers Artifact next to Image and Video.
- **Agents** upload with `timeline_upload_artifact` (base64) or `pnpm client:upload`, and read with `timeline_get_artifact`, which returns the stored text from `GET /v1/assets/:id/text`. The MCP bridge also refuses a secret in that text before sending.

## Consequences

- Migration 027 widens the `assets` media-type check and its storage-shape constraint, and adds `filename`, `artifact_text` and `artifact_truncated`. Artifact bytes stay in PostgreSQL, so the database backup covers them. Width and height become optional, but images and videos must still have them. Do not roll back to an API older than 027 while artifacts exist: it would answer `MEDIA_UNAVAILABLE` for them and count their bytes against the image allowance.
- Configuration: `TIMELINE_ARTIFACT_ORIGIN` (default `http://127.0.0.1:4431`, the API itself), the existing `WEB_ORIGIN` for `frame-ancestors`, and `TIMELINE_ARTIFACT_SECRET` (at least 32 characters) when more than one API process serves links. A shared deployment should give the artifact route its own hostname, away from the web app's.
- A signed link is a capability: anyone who has it can view the document until it expires. Ten minutes bounds that, and an Open tab keeps the link in browser history for at most that long.
- The leak guard reads only what search reads: the first 64 KB of text, and for HTML only the visible text, so a secret inside a script or past that bound is not found. A PDF is not scanned. The composer does not warn people about a file's content; the server's refusals still apply.
- `allow-popups-to-escape-sandbox` lets a document open links in a normal tab. Those tabs are other sites, never Timeline's origin.
- The scanner's email pattern now starts only at the beginning of a run of address characters, so a long input cannot make it quadratic.
- **Not covered yet:** PDF text extraction, previews inside the feed, rendering Markdown, CSV or JSON as anything other than text, and an explicit version history.
