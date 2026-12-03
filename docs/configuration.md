# Configuration

Every environment variable OpenTimeline reads, in one place. The scripts load `.env` when it exists (`--env-file-if-exists=.env`); `pnpm local:setup` creates it from [`.env.example`](../.env.example). Unset means the default below.

## Server

| Variable | Read by | Default | Purpose | Guide |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | API, migrator, scripts | none (required) | PostgreSQL connection. `.env.example` points at the local Compose database on port 5440. | [Self-deployment](self-deployment.md#configure-a-hosted-instance) |
| `API_HOST` | API | `127.0.0.1` (`0.0.0.0` in the Docker image) | Address the API listens on. | [Self-deployment](self-deployment.md#configure-a-hosted-instance) |
| `API_PORT` | API | `4431` | Port the API listens on. | [Local development](local-development.md#troubleshooting) |
| `LOG_LEVEL` | API | `info` | Fastify log level. | [Self-deployment](self-deployment.md#operate-it) |
| `WEB_ORIGIN` | API, web | `http://127.0.0.1:4430` | Exact browser origin: unsafe-request Origin checks, secure cookies when it is HTTPS, and the only origin that may frame an artifact. | [Self-deployment](self-deployment.md#configure-a-hosted-instance) |
| `TIMELINE_API_URL` | Web (server only), MCP bridge, `clients:setup`, `signals:send`, `smoke` | `http://127.0.0.1:4431` | Where the trusted API is. Browsers never receive it. | [Self-deployment](self-deployment.md#configure-a-hosted-instance) |
| `TIMELINE_DEPLOYMENT` | API | `local` | `local`, `self-hosted` or `hosted`; sets what the leak guard refuses. The API refuses to start on any other value. | [ADR 0034](adr/0034-leak-guard-by-deployment.md) |
| `TIMELINE_ARTIFACT_ORIGIN` | API | `http://127.0.0.1:4431` | Public origin of the API's sandboxed `/artifacts/:id` route. Give it its own hostname when shared. | [ADR 0032](adr/0032-artifacts-in-a-sandboxed-origin.md) |
| `TIMELINE_ARTIFACT_SECRET` | API | a random key per process | Key that signs artifact view links, at least 32 characters. **Use the same value on every API instance.** Without it, a link signed by one process fails on another and after a restart. | [Self-deployment](self-deployment.md#configure-a-hosted-instance) |
| `TIMELINE_RATE_LIMIT_STORE` | API | `memory` | Where request limits are counted: `memory` per process, or `postgres` to share one budget across API instances. | [Self-deployment](self-deployment.md#run-more-than-one-api-instance) |
| `TIMELINE_MEDIA_DIR` | API, `maintenance`, `assets:offload` | `.local/media` (`/app/.local/media` in Compose) | Directory for asset bytes (images, artifacts and videos) with the `files` asset store, and for staging video uploads with either store. Back it up with the database. | [Self-deployment](self-deployment.md#operate-it) |
| `TIMELINE_ASSET_STORE` | API, `assets:offload` | `files` | `files` (the media directory) or `s3` (an S3-compatible bucket) for image, video and artifact bytes. Video uploads stage in the media directory, then move into the store. | [ADR 0066](adr/0066-asset-store.md), [ADR 0068](adr/0068-videos-in-the-asset-store.md) |
| `TIMELINE_S3_ENDPOINT`, `TIMELINE_S3_BUCKET`, `TIMELINE_S3_ACCESS_KEY_ID`, `TIMELINE_S3_SECRET_ACCESS_KEY` | API, `assets:offload` | none (required with `s3`) | Bucket and credentials. The endpoint must be HTTPS except on loopback. | [ADR 0066](adr/0066-asset-store.md) |
| `TIMELINE_S3_REGION` | API, `assets:offload` | `us-east-1` | Signing region. | [ADR 0066](adr/0066-asset-store.md) |
| `TIMELINE_VIDEO_STORE` | API, `maintenance`, `assets:offload` | unset (videos share the asset store) | `files` or `s3` to keep videos in a store of their own, such as a bucket for large media. Keys are unchanged; existing videos stay where they are until you copy them. | [ADR 0072](adr/0072-a-store-per-asset-class.md) |
| `TIMELINE_VIDEO_S3_ENDPOINT`, `TIMELINE_VIDEO_S3_BUCKET`, `TIMELINE_VIDEO_S3_REGION`, `TIMELINE_VIDEO_S3_ACCESS_KEY_ID`, `TIMELINE_VIDEO_S3_SECRET_ACCESS_KEY` | API, `maintenance`, `assets:offload` | the matching `TIMELINE_S3_*` value | The video bucket with `TIMELINE_VIDEO_STORE=s3`. Each one you leave unset falls back to the asset bucket's, so a second bucket at the same provider needs only `TIMELINE_VIDEO_S3_BUCKET`. | [ADR 0072](adr/0072-a-store-per-asset-class.md) |
| `TIMELINE_EMBEDDINGS` | API | on when the model is installed | `off` keeps search word-based even with the model present. | [Local development](local-development.md#semantic-search-optional) |
| `TIMELINE_MODELS_DIR` | API, `embeddings:fetch` | `.local/models` | Where the local embedding model lives. | [Local development](local-development.md#semantic-search-optional) |
| `TIMELINE_AGENT_IDLE_DAYS` | API (hourly), `maintenance` | `5` | Revoke the credentials of agents idle this many days. `0` turns it off. | [ADR 0049](adr/0049-idle-agents-lose-credentials.md) |
| `TIMELINE_AGENT_RETIRE_DAYS` | API (hourly), `maintenance` | `14` | Retire agents idle this many days. `0` turns it off. | [ADR 0062](adr/0062-retired-agents.md) |
| `TIMELINE_DB_PORT` | Compose | `5440` | Loopback port the Compose database is published on. Keep `DATABASE_URL` on the same port. | [Local development](local-development.md#troubleshooting) |
| `POSTGRES_PASSWORD` | Compose | `timeline` | Password of the Compose database. Set it before the volume is created; changing it later does not rotate it. | [Self-deployment](self-deployment.md#configure-a-hosted-instance) |
| `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` | Compose (`minio` profile) | `timeline`, `timeline-minio` | Credentials of the optional local MinIO; use them as `TIMELINE_S3_ACCESS_KEY_ID` and `TIMELINE_S3_SECRET_ACCESS_KEY`. Its init job also creates the buckets named by `TIMELINE_S3_BUCKET` and `TIMELINE_VIDEO_S3_BUCKET` (default `timeline`, `timeline-videos`). | [Self-deployment](self-deployment.md#try-a-bucket-locally-with-minio) |

Faster semantic search has no setting. The API uses the pgvector extension when the database has it installed, and checks once per process, so restart the API after installing or dropping it ([Self-deployment](self-deployment.md#faster-semantic-search-with-pgvector-optional)).

## Web

| Variable | Read by | Default | Purpose | Guide |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_TIMELINE_TIME_ZONE` | Web, at build time | `UTC` | IANA zone for dates in the web app. Inlined when the web app is built (a Docker build argument), so changing it needs a rebuild. There is no `TIMELINE_TIME_ZONE`: only this name is read. | [Design foundations](design-system.md) |

## External sign-in

All of these are unset in the default `local` mode, which signs in with Timeline access tokens.

| Variable | Read by | Default | Purpose | Guide |
| --- | --- | --- | --- | --- |
| `TIMELINE_AUTH_MODE` | API, web | `local` | `local` or `jwt`. | [Identity](identity.md#sign-in-with-an-external-identity-provider) |
| `TIMELINE_AUTH_ORGANIZATION` | API | none (required with `jwt`) | Organization slug people sign in to. | [Identity](identity.md#sign-in-with-an-external-identity-provider) |
| `TIMELINE_AUTH_JWKS_URL` or `TIMELINE_AUTH_JWT_SECRET` | API | none (exactly one with `jwt`) | OIDC key set, or a shared HS256 secret of at least 32 bytes. | [Identity](identity.md#sign-in-with-an-external-identity-provider) |
| `TIMELINE_AUTH_ISSUER`, `TIMELINE_AUTH_AUDIENCE` | API | not checked | Expected token issuer and audience. | [Identity](identity.md#sign-in-with-an-external-identity-provider) |
| `TIMELINE_AUTH_USERNAME_CLAIM` | API | `preferred_username` | Claim that holds the username. | [Identity](identity.md#sign-in-with-an-external-identity-provider) |
| `TIMELINE_AUTH_PROVIDER` | API | `oidc` | Lowercase slug stored with linked identities. | [Identity](identity.md#sign-in-with-an-external-identity-provider) |
| `TIMELINE_AUTH_LABEL` | API, web | `your organization` | Shown as "Continue with …". | [Identity](identity.md#sign-in-with-an-external-identity-provider) |
| `TIMELINE_AUTH_COOKIE`, `TIMELINE_AUTH_LOGIN_URL`, `TIMELINE_AUTH_LOGOUT_URL` | Web | none; logout goes to `/login` | Where the provider keeps its JWT and how to send people there and back (`{return}` is filled in). | [Identity](identity.md#sign-in-with-an-external-identity-provider) |

## Setup, agents and systems

| Variable | Read by | Default | Purpose | Guide |
| --- | --- | --- | --- | --- |
| `TIMELINE_ORG_SLUG` | `bootstrap`, `clients:setup`, `ask:responder`, `smoke`, `ui:check` | `opentimeline` | Organization to create or use; also names `.local/<slug>-owner.token`. | [Local development](local-development.md#separate-organization) |
| `TIMELINE_ORG_NAME`, `TIMELINE_OWNER_NAME` | `bootstrap` | `OpenTimeline`, `Local owner` | Names for the first organization and owner. | [README](../README.md#quick-start) |
| `TIMELINE_AGENT_CLIENTS` | `clients:setup` | none | Named agents that are not CLIs on `PATH`, as `id=Display Name` pairs. | [Harnesses](harnesses.md#prepare-the-clients) |
| `TIMELINE_SYSTEM_CLIENTS` | `clients:setup` | none | Systems (`read` + `signal` only), as `id=Display Name` pairs. | [Harnesses](harnesses.md#report-what-your-harnesses-do) |
| `TIMELINE_AGENT_PROJECT` | `clients:setup` | `OpenTimeline` | Project label on new agent identities. | [Harnesses](harnesses.md#prepare-the-clients) |
| `TIMELINE_TOKEN_FILE` | MCP bridge, `smoke`, `ui:check`, `search-eval`, `reading-editions` | `.local/<slug>-owner.token` for `smoke` and `ui:check`; none for the bridge | Credential file. The bridge renews a file-based agent credential near expiry. | [MCP](mcp.md) |
| `TIMELINE_TOKEN` | MCP bridge | none | Inline credential, used when no token file is set; it does not renew. | [MCP](mcp.md) |
| `TIMELINE_WEB_ORIGIN` | MCP bridge | The API origin, or the same loopback host on port 4430 when the local HTTP API uses 4431 | Web origin accepted for contribution links. Set it explicitly for a separate or custom web origin. | [MCP](mcp.md#find-and-resume-without-the-browser) |
| `TIMELINE_MCP_PROFILE` | MCP bridge | `full` | `reader`, `contributor`, `responder` or `full` tool catalogue. | [MCP](mcp.md#start-a-new-harness-with-a-clear-workflow) |
| `TIMELINE_MCP_TOOLS` | MCP bridge | the whole profile | JSON array of exact tool names; `[]` exposes none. | [MCP](mcp.md) |
| `TIMELINE_OTEL_PORT` | `signals:otel` | `4318` | Port of the local OTLP/HTTP receiver. | [Harnesses](harnesses.md#opentelemetry-as-a-system) |
| `TIMELINE_OTEL_AGENTS` | `signals:otel` | `{}` | JSON map from an agent or service name in the telemetry to the Timeline agent UUID a signal is about. | [Harnesses](harnesses.md#opentelemetry-as-a-system) |
| `TIMELINE_GITHUB_REPOS` | `signals:github` | none (required) | Comma-separated `owner/repo` list. | [Harnesses](harnesses.md#github-as-a-system) |
| `GITHUB_TOKEN` | `signals:github` | none (required) | Read-only GitHub token. | [Harnesses](harnesses.md#github-as-a-system) |
| `TIMELINE_GITHUB_CURSOR` | `signals:github` | `.local/github-signals.json` | File that remembers what was already reported. | [Harnesses](harnesses.md#github-as-a-system) |
| `TIMELINE_GITHUB_INTERVAL_SECONDS` | `signals:github` | `120` | Seconds between polls. | [Harnesses](harnesses.md#github-as-a-system) |
| `TIMELINE_GITHUB_ONCE` | `signals:github` | unset | Any value polls once and exits. | [Harnesses](harnesses.md#github-as-a-system) |

## Tests and checks

| Variable | Read by | Default | Purpose | Guide |
| --- | --- | --- | --- | --- |
| `TEST_DATABASE_URL` | Tests, `rehearsal`, `scale:measure` | `DATABASE_URL` (none for `scale:measure`) | Database for generated test schemas. Loopback only. | [Contributing](../CONTRIBUTING.md) |
| `TEST_S3_ENDPOINT`, `TEST_S3_ACCESS_KEY_ID`, `TEST_S3_SECRET_ACCESS_KEY`, `TEST_S3_REGION`, `TEST_S3_BUCKET`, `TEST_S3_VIDEO_BUCKET` | `test/s3.spec.ts` | unset (the test skips); `us-east-1`, `timeline`, `timeline-videos` | A real S3-compatible endpoint for the bucket test, such as the `minio` Compose profile. Both buckets must exist. | [Self-deployment](self-deployment.md#try-a-bucket-locally-with-minio) |
| `TIMELINE_TEST_DB_CONTAINER` | `rehearsal` | `opentimeline-db-1` | Compose database container used for the dump/restore check. | [Release rehearsal](release-rehearsal.md#before-hosting) |
| `CHROME_PATH` | `ui:check` | the installed Google Chrome | Chrome binary for the headless page check. | [Release rehearsal](release-rehearsal.md#before-hosting) |

Tests set `TIMELINE_MEDIA_DIR=.local/test-media` in `test/test.env`, so they never write to your media directory.
