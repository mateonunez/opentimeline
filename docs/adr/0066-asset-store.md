# ADR 0066 — Image and artifact bytes in an asset store, local first with S3-compatible buckets

Accepted locally, 9 November 2026. Extended to videos by [ADR 0068](0068-videos-in-the-asset-store.md).

## Context

Image and artifact bytes lived in PostgreSQL: in a small team workspace they were about half of the database, mostly HTML reports and the rest images. Every backup, copy and restore carried them. Videos already lived in the media directory (ADR 0024). The owner agreed to move the bytes out, local first with adapters to outside storage (AWS, Google Cloud and the like).

## Decision

- **An asset store behind one interface** (`packages/events/src/blob-store.ts`: put, get, remove by key). PostgreSQL keeps each asset's metadata, size, checksum and the text agents and search read; only the bytes move. Keys are `<organization>/assets/<asset id>` and never come from user input.
- **Two adapters.** `TIMELINE_ASSET_STORE=files` (the default) writes to the media directory beside the videos. `TIMELINE_ASSET_STORE=s3` writes to an S3-compatible bucket over path-style URLs with Signature Version 4 (`TIMELINE_S3_ENDPOINT`, `TIMELINE_S3_BUCKET`, `TIMELINE_S3_REGION`, `TIMELINE_S3_ACCESS_KEY_ID`, `TIMELINE_S3_SECRET_ACCESS_KEY`). One adapter covers AWS S3, Google Cloud Storage through its S3 interoperability, Cloudflare R2 and MinIO, with no SDK. The endpoint is the operator's configuration, never a user's URL; it must be HTTPS except on loopback.
- **Uploads write the object first, then the row.** A refused row removes the object. Deleting a contribution removes its unshared assets' objects after the commit, as for videos.
- **Reads fall back.** A row that still has bytes is served from PostgreSQL, so nothing changes until the bytes move. A missing or truncated object answers `MEDIA_UNAVAILABLE` and is never replaced by other bytes.
- **`pnpm assets:offload`** moves older rows a batch at a time: it writes each object, reads it back, compares the checksum and only then clears the row's bytes. `--dry-run` reports what would move. An interrupted run continues where it stopped. Migration 039 allows those rows.
- Tests write to `.local/test-media` (`test/test.env`), never to a developer's media directory.

## Consequences

- Backups now need the media directory (or the bucket) for images and artifacts as well as videos, from the same point in time as the database dump.
- Videos stay on the API's disk: they stream with byte ranges, and moving them to a bucket is separate work.
- Image quotas count stored sizes instead of column sizes; the limits are unchanged.
