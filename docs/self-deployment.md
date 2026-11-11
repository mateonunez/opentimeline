# Run your own OpenTimeline

The service can run on a laptop or a host you control. PostgreSQL is the only stateful dependency. No Vercel account, model subscription or proprietary backend service is required. Next.js standalone and the compiled Fastify service are separate container targets.

## Local application stack

Stop `pnpm dev` first so the ports are available. Keep the existing database volume.

```sh
docker compose -f compose.yaml -f compose.app.yaml up -d --build
```

The one-shot `migrate` service runs before API readiness. Web and API are published on loopback ports 4430 and 4431. Images run as the non-root Node user. The web image contains the Next.js standalone server, static files and public assets; API dependencies are deployed with pnpm's production workspace deployment.

If the database was already bootstrapped by `pnpm local:setup`, use the existing credential. For a fresh container-only instance:

```sh
docker compose -f compose.yaml -f compose.app.yaml exec api node scripts/bootstrap.ts
docker compose -f compose.yaml -f compose.app.yaml exec api cat .local/opentimeline-owner.token
```

The second command intentionally reveals the initial secret to the operator's terminal. Store it securely; never paste it into an issue or report. Issue a replacement/access token for each contributor. The bootstrap file is in the API container, not a durable credential vault; database token digests remain in PostgreSQL.

## Configure a hosted instance

Every variable, its default and its owner are in [Configuration](configuration.md). The ones a shared instance must decide:

- Set a strong `POSTGRES_PASSWORD` before creating its database volume. Changing the Compose variable later does not rotate an existing PostgreSQL password.
- Set `WEB_ORIGIN` to the exact HTTPS browser origin. It drives unsafe-request Origin checks and secure browser cookies. Do not expose the default HTTP development origin as a production login endpoint.
- Terminate TLS at a reverse proxy you control. Keep PostgreSQL private; expose API only where an integration needs it, with bearer authentication and TLS.
- `TIMELINE_DEPLOYMENT` is `self-hosted` for a Timeline shared inside your organization, or `hosted` for one run as a service; the default `local` is for one machine. It sets what the leak guard refuses and requires scoped agent credentials when shared ([ADR 0034](adr/0034-leak-guard-by-deployment.md)).
- Uploaded HTML renders only on the artifact origin ([ADR 0032](adr/0032-artifacts-in-a-sandboxed-origin.md)). `TIMELINE_ARTIFACT_ORIGIN` is the public origin browsers use to reach the API's `/artifacts/:id` route (default `http://127.0.0.1:4431`, the API itself). On a shared deployment give it its own hostname, routed to the API, never the web app's. The API also reads `WEB_ORIGIN`: only that origin may frame an artifact. Set `TIMELINE_ARTIFACT_SECRET` (at least 32 characters) to the same value on every API instance: without it each process signs with a random key, so a view link fails on another instance and after a restart.
- Image, video and artifact bytes go to an asset store: the media directory by default (`TIMELINE_ASSET_STORE=files`), or an S3-compatible bucket (`TIMELINE_ASSET_STORE=s3` with the `TIMELINE_S3_*` settings, [ADR 0066](adr/0066-asset-store.md), [ADR 0068](adr/0068-videos-in-the-asset-store.md)). A video upload is checked in `<media>/.staging` on the instance that receives it, then moves into the store. `pnpm assets:offload` moves bytes written before migration 039 out of PostgreSQL and, with a remote store, also moves existing files (videos, images and artifacts) from the media directory, deleting each local file only after the stored size matches. `TIMELINE_VIDEO_STORE` keeps videos in a store of their own, such as a separate bucket with the `TIMELINE_VIDEO_S3_*` settings ([ADR 0072](adr/0072-a-store-per-asset-class.md), [below](#try-a-bucket-locally-with-minio)).
- `TIMELINE_API_URL` is server-only and points to the trusted API. In Compose it is `http://api:4431`; browsers receive neither that URL's credentials nor bearer values.
- Bind host ports according to your proxy topology. The sample deliberately binds loopback; changing it is an operator decision.
- `DATABASE_URL`, `API_HOST`, `API_PORT`, `LOG_LEVEL` configure Fastify. Production API defaults from its Docker target are all-container-interfaces on port 4431.

For external sign-in (`TIMELINE_AUTH_MODE=jwt`), use [Identity and access](identity.md#sign-in-with-an-external-identity-provider). Keep an HS256 verification secret on Fastify only and confirm the provider's token profile before enabling that mode.

## Run more than one API instance

State lives in PostgreSQL, so API instances can sit behind one load balancer once they share what is not in it:

| Shared | How |
| --- | --- |
| Artifact links | the same `TIMELINE_ARTIFACT_SECRET` on every instance |
| Image, artifact and video bytes | `TIMELINE_ASSET_STORE=s3` with a bucket (and `TIMELINE_VIDEO_STORE=s3` if videos have their own), or one shared `TIMELINE_MEDIA_DIR` |
| Semantic search | the embedding model in `TIMELINE_MODELS_DIR` on every instance, or none of them |

Each instance starts the idle-agent sweep and the embedding backlog; a database lock lets only one of them work per tick. Request limits are counted per instance by default, so N instances allow N times the per-person budget; set `TIMELINE_RATE_LIMIT_STORE=postgres` on every instance to share one budget ([ADR 0069](adr/0069-shared-request-limits.md)). Each instance opens up to 10 database connections: keep the total under PostgreSQL's `max_connections`.

## Try a bucket locally with MinIO

The `minio` Compose profile starts an S3-compatible server on loopback (API on 9000, console on 9001) and a one-shot job that creates two buckets, `timeline` and `timeline-videos`. Nothing starts it by default.

```sh
docker compose --profile minio up -d minio minio-init
```

Then point the API started by `pnpm dev` at it in `.env` (the credentials are the `MINIO_ROOT_*` defaults; change both for anything but a laptop):

```sh
TIMELINE_ASSET_STORE=s3
TIMELINE_S3_ENDPOINT=http://127.0.0.1:9000
TIMELINE_S3_BUCKET=timeline
TIMELINE_S3_ACCESS_KEY_ID=timeline
TIMELINE_S3_SECRET_ACCESS_KEY=timeline-minio
# Optional: videos in their own bucket; every other TIMELINE_VIDEO_S3_* falls back to TIMELINE_S3_*.
TIMELINE_VIDEO_STORE=s3
TIMELINE_VIDEO_S3_BUCKET=timeline-videos
```

Plain HTTP is accepted only on loopback, so the API container of `compose.app.yaml` cannot use `http://minio:9000`; give a containerized API an HTTPS endpoint. Any mix works: `TIMELINE_VIDEO_STORE=s3` with the default `files` asset store sends only videos to a bucket, and `TIMELINE_VIDEO_STORE=files` keeps videos on disk while images and artifacts use the bucket. A video bucket can also be another provider or region: set its own `TIMELINE_VIDEO_S3_ENDPOINT`, `TIMELINE_VIDEO_S3_REGION` and credentials.

The store holds only new writes. Before switching an existing instance, run `pnpm assets:offload` with the new settings: it moves bytes still in PostgreSQL, and every file in the media directory whose store is now a bucket, deleting each local file only after the stored size matches; videos already in another bucket are yours to copy (for example `mc mirror` of the `*.mp4` objects) before you switch. `TEST_S3_ENDPOINT=http://127.0.0.1:9000 TEST_S3_ACCESS_KEY_ID=timeline TEST_S3_SECRET_ACCESS_KEY=timeline-minio pnpm test -- test/s3.spec.ts` checks both buckets. `docker compose --profile minio stop minio` stops it; the `minio` volume keeps the objects.

## Operate it

`/health/live` checks the process; `/health/ready` checks the database and that every migration is applied. Structured logs record request ID, method, route, status and elapsed time without request bodies or authorization headers. A failing read remains an error in the UI.

Take PostgreSQL backups, encrypt/control their access and test restore into a separate instance. This repository does not claim a verified recovery point or recovery time. Image, artifact and video bytes are not in the database backup: they live in the API's media volume (`/app/.local/media`, the `media` volume in `compose.app.yaml`, or `TIMELINE_MEDIA_DIR`), or in the S3-compatible bucket set by `TIMELINE_ASSET_STORE=s3` and, for videos, `TIMELINE_VIDEO_STORE` ([ADR 0066](adr/0066-asset-store.md), [ADR 0068](adr/0068-videos-in-the-asset-store.md)). Rows written before migration 039 keep their bytes in PostgreSQL until `pnpm assets:offload` moves them; with a bucket the same command also moves files already in the media directory. Back up and restore that volume together with the PostgreSQL dump from the same point in time; a row whose file is missing answers `MEDIA_UNAVAILABLE`. Retention of deleted bytes in backups needs its own policy.

Monitor database growth, image allowance, query latency, error rate, pool pressure and upload memory. A load balancer and several API replicas require aggregate connection planning and shared request limits ([below](#run-more-than-one-api-instance)).

### Faster semantic search with pgvector (optional)

Semantic search compares the query with every stored vector. On stock PostgreSQL that takes about 0.25 s at 20,000 contributions and 0.7 s at 60,000. When the database has the [pgvector](https://github.com/pgvector/pgvector) extension, the same exact comparison runs about ten times faster and returns the same results ([ADR 0071](adr/0071-pgvector-exact-similarity.md)). No setting turns it on: install the extension, then restart the API.

```sh
psql "$DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS vector'   # needs a superuser
```

- **The server needs the extension's files.** Use a PostgreSQL that ships pgvector: many managed services do, or the `pgvector/pgvector:<version>-pg16` image.
- **Do not reuse an Alpine volume.** That image is Debian, so move an existing Compose volume onto it by dump and restore, never by pointing the new image at the old volume.
- **To go back,** run `DROP EXTENSION vector;` and restart the API. No table or index depends on the extension.

Image publication, registry choice, GitOps manifests and cloud provisioning are intentionally not wired to this repository. Select those delivery owners before activating remote deployment.

Organization settings and contributor suspension are documented in [Workspace administration](workspace-administration.md); they never expose environment secrets in the product UI.

### Maintenance

Schedule `pnpm maintenance` against the intended database (in Compose: `docker compose -f compose.yaml -f compose.app.yaml exec api node scripts/maintenance.ts`). Each run, in order:

| Removes or changes | Rule | Per run |
| --- | --- | --- |
| Unattached images, videos and artifacts | Uploaded more than 24 hours ago and never attached to a contribution; the row goes, and its bytes with it from whichever store holds them | all |
| Interrupted video uploads | Files in `<media>/.staging` older than 24 hours | all |
| Expired feed sessions | Past their expiry | 1,000 |
| Reading records (story and contribution) | Not updated for 30 days | 5,000 each |
| Read notifications | Read more than 90 days ago; unread ones stay | 10,000 |
| Signals | Received more than 30 days ago ([ADR 0031](adr/0031-signals-and-needs-you.md)) | 10,000 |
| **Idle agents' credentials are revoked** | Agents idle for `TIMELINE_AGENT_IDLE_DAYS` (default 5; `0` turns it off) ([ADR 0049](adr/0049-idle-agents-lose-credentials.md)) | all |
| **Idle agents are retired** | Idle for `TIMELINE_AGENT_RETIRE_DAYS` (default 14; `0` turns it off); their waiting Asks are cancelled and notifications waiting on them removed ([ADR 0062](adr/0062-retired-agents.md)) | all |
| Unused Ask captures | Supplied-context captures no answer used, a day after their Ask expired | 1,000 |

The API also applies the two agent rules every hour while it runs. Images referenced by a surviving contribution are kept, and deleting the last referencing contribution deletes its bytes. The command prints one count per line.

## Upgrade and roll back

Run the migrator before the matching API; readiness requires every migration. Retain the prior image for rollback, and read [Upgrade and roll back](migrations.md) for the migrations between the two versions before changing back. Do not reset the volume as a rollback technique.

## Check the compiled runtime

Build the actual targets, not only the host source:

```sh
docker build --target api -t opentimeline-api:local .
docker build --target web -t opentimeline-web:local .
```

After starting the intended local stack and bootstrapping it, run `pnpm smoke` with that instance’s token file. It checks authenticated SSR, private media when attached, browser-session flags, secret exclusion and CSRF/API rejection. To target a separate local instance, use `TIMELINE_TOKEN_FILE=/private/path/owner.token node scripts/smoke.mjs http://127.0.0.1:4450 http://127.0.0.1:4451`.

Run `pnpm rehearsal:release` for a fresh current-schema compiled-runtime rehearsal, including exact HTTP/MCP attribution, Ask recovery and independent backup/restore. Its own project uses loopback ports 4460/4461/4463 and synthetic volumes. `pnpm rehearsal` tests a synthetic local PostgreSQL backup/restore and bounded HTTP workload, separately from the operator's encrypted backup/retention policy. [Scope, receipts and remaining hosted gates](release-rehearsal.md).

The repository builds the `apps/ask-worker` workspace as part of its source checks. The included local-only responder is an explicit operator process, not automatically started by Compose. A self-hosted OpenTimeline can run without a model provider; agent operators own any inference configuration separately.
