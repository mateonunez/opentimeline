# ADR 0068 — Videos in the asset store

Accepted locally, 9 November 2026.

## Context

ADR 0066 moved image and artifact bytes behind an asset store, but videos still wrote and read files in the media directory directly (ADR 0024). That made every API instance need the same disk, and maintenance deleted unattached images' and artifacts' rows without their bytes. The owner wants OpenTimeline to scale while staying local first: the filesystem is the default, a bucket (S3, S3-compatible or another provider) comes later through the same seam.

## Decision

- **One store for every asset.** `BlobStore` gains `putFile` (move a finished local file in), `size` and `stream` (a byte range). Videos use them; images and artifacts are unchanged.
- **Nothing moves on upgrade.** A video's key is `<organization>/<video id>.mp4`, which the file store maps to the exact path videos already had. No migration.
- **Uploads stage locally, then move in.** The upload is still metered, checksummed and inspected in `<media>/.staging` on the instance that receives it; inside the quota transaction the finished file moves into the store, and a failed move rolls the row back.
- **Reads stay ranged.** The API checks the stored size against the row, then streams only the requested range: from the file, or with an unsigned `Range` header from a bucket.
- **Removal goes through the store** for every asset kind, after the commit, in `DELETE /v1/events/:id` and in `pnpm maintenance`, which therefore no longer leaves image and artifact bytes behind.
- **`pnpm assets:offload`** also moves videos when the store is remote: it copies each one, checks the stored size and only then deletes the local file.
- The API warns at startup when `TIMELINE_DEPLOYMENT` is not `local` and `TIMELINE_ARTIFACT_SECRET` is unset.

## Consequences

- With `TIMELINE_ASSET_STORE=s3`, API instances share no disk except their own staging space; the media directory is only needed for the `files` store.
- The S3 adapter reads a whole video into memory to upload it (at most 50 MB); streaming uploads are the upgrade if limits grow. Each video request costs the bucket one `HEAD` and one ranged `GET`.
- A new provider is one more `BlobStore` implementation and a value of `TIMELINE_ASSET_STORE`.
