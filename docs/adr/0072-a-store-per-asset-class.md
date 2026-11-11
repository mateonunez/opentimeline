# ADR 0072 — A store per asset class: videos may have their own bucket

Accepted locally, 11 November 2026.

## Context

ADR 0066 and ADR 0068 put every asset's bytes behind one `BlobStore`: the media directory by default, or one S3-compatible bucket. A self-hoster who wants more than one bucket almost always wants to separate large media from the rest: videos are most of the bytes, stream by range and often get their own lifecycle rules, storage class, CDN or provider, while images and artifacts are small and read whole. Splitting further (images apart from artifacts, a bucket per organization) has no use case yet, and images and artifacts share one key shape, so routing them apart would need new keys and a data migration.

## Decision

- **A router is one more adapter.** `routedStore({ assets, videos })` implements `BlobStore` by sending each key to the store for its class: a video key (`videoKey`, ending in `.mp4`) to `videos`, every other key to `assets`. Callers still hold one `BlobStore`; the interface, `blobKey` and `videoKey` are unchanged, so no data moves.
- **Configured per class, opt-in.** `TIMELINE_VIDEO_STORE` unset keeps today's single store, with no router. `files` or `s3` builds a separate video store. `TIMELINE_VIDEO_S3_*` configure its bucket; each one left unset falls back to its `TIMELINE_S3_*` value, so a second bucket at the same provider is one variable and a different provider or region sets its own endpoint, region and credentials.
- **Offload asks each class's store.** `pnpm assets:offload` moves a file from the media directory only when its class's store is remote, so a `files` video store beside an `s3` asset store never copies a video onto itself and deletes it. It now moves image and artifact files too, not only videos: before, switching an existing deployment from `files` to `s3` left every image and artifact written since ADR 0066 unreachable.
- **A local bucket to try it.** The `minio` Compose profile runs MinIO on loopback with a one-shot job that creates `timeline` and `timeline-videos`; it never starts by default. `test/s3.spec.ts` checks both buckets against a real endpoint when `TEST_S3_ENDPOINT` is set and skips otherwise.

## Consequences

- Another class (or another provider) is one more route or one more `BlobStore` implementation, not a change to callers.
- Switching an existing deployment's videos to a new store does not move them: `assets:offload` covers files in the media directory; videos already in a bucket are copied by the operator before the switch. Until then they answer `MEDIA_UNAVAILABLE`.
- Backups cover every store in use, from the same point in time as the database dump.
- MinIO no longer publishes its own container images; the profile pins the community build of the same server, which also carries `mc`.
