# Local development

This guide owns the daily loop: install, start, update and recover. Every environment variable is in [Configuration](configuration.md).

`pnpm local:setup` creates `.env` from the example only when absent, starts the Compose PostgreSQL service, applies migrations and bootstraps the first organization/owner. Node 26 runs source through the `development` export condition; deployment uses compiled JS.

Do not use `pnpm setup`: that is pnpm's own shell-configuration command. This repository intentionally uses `local:setup`.

## Start and stop

You need Node 26, Corepack and Docker.

Activate Node 26 before running pnpm (`nvm use` if you use nvm; `.nvmrc` pins the major). The workspace's existing `engineStrict` setting rejects unsupported Node versions during installation. It does not switch the Node version in an already open shell.

```sh
npm install --global corepack@0.36.0 && corepack enable  # Node 25+ no longer bundles it; the Dockerfile pins the same version
pnpm install --frozen-lockfile
pnpm local:setup
pnpm dev
```

- `pnpm dev` runs the web app and API in the foreground. Use it while you change code.
- `pnpm local:start` runs the full local runtime: the same app plus the Ask responders configured in `.local/runtime.json`. `pnpm local:status` checks it ([below](#one-local-entrance)).

Web: http://127.0.0.1:4430. API/OpenAPI: http://127.0.0.1:4431/docs. Ctrl+C stops the two dev processes; `docker compose stop db` stops PostgreSQL while retaining the named volume. Never use `down -v` against data you need.

**After every pull, run `pnpm db:migrate`.** The development API reloads code but does not migrate, so requests that need a new schema fail until you do.

**Tests need the local PostgreSQL container running** (`pnpm local:setup` starts it). They create and drop their own schemas on loopback PostgreSQL; see [Contributing](../CONTRIBUTING.md).

The web signs in with an HttpOnly, SameSite=Strict cookie; it never exposes the token to client components. Unsafe browser requests require the configured `WEB_ORIGIN`, or one of the exact origins in `WEB_ALLOWED_ORIGINS`. To open Timeline from a phone, start a tunnel to the web port (`cloudflared tunnel --url http://127.0.0.1:4430`), add its URL there and restart. `next dev` already accepts `*.trycloudflare.com` for its live-reload socket. Artifacts still open from `TIMELINE_ARTIFACT_ORIGIN`, which a phone cannot reach on loopback. Use the bearer API, not browser proxy routes, from scripts.

`.local/<org-slug>-owner.token` (`.local/opentimeline-owner.token` by default) contains the first owner credential. It is mode 0600; `.local` is ignored. Setup does not print secrets or overwrite an existing organization's credentials. The token expires after 30 days. Before expiry, issue a replacement in Manage and save its token ID. Do not share an owner token with an agent.

If all owner credentials are lost/expired, an operator with database custody must provision a replacement through an explicitly reviewed administrative operation. There is no unauthenticated reset endpoint and setup deliberately does not rotate access silently.

## One local entrance

After the database and credentials have been set up:

```sh
pnpm local:status
pnpm --silent local:status --json
pnpm local:start
```

Status and start read `TIMELINE_API_URL` and `WEB_ORIGIN` from `.env` when there is no runtime manifest. An API that rejects this checkout's owner credential shows `another-checkout`: another install answers on those ports, and `local:start` does not reuse it. Status performs bounded HTTP health and responder configuration/identity checks. It never claims a question, launches a harness, creates credentials or changes the database. A recent contact means observed polling, not confirmed provider capacity. A nonzero exit indicates an unavailable app, blocked configuration or unconfirmed responder. JSON includes safe instance, scope/expiry and available-disk metadata; no bearer or provider key. A new dev app requires at least 1 GiB free; release-image rehearsals require 5 GiB. These reserves are conservative guards, not storage-capacity guarantees. While the API is not reachable, responders show `waiting-for-api` instead of a check failure; their checks need the API.

Responders are opt-in entries in ignored `.local/runtime.json`:

```json
{
  "apiOrigin": "http://127.0.0.1:4431",
  "webOrigin": "http://127.0.0.1:4430",
  "responders": [
    { "name": "scout", "config": "/absolute/private/path/scout-worker.json" }
  ]
}
```

Both origins must be loopback without URL credentials, path/query or fragment. Names/config paths are unique, with at most 16 entries. No manifest means app-only operation, not automatic discovery of private profiles. Pass `--config /absolute/path/runtime.json` to select another explicit manifest.

Start reuses a ready app and any responder that already owns its spool, including a standalone worker busy with a long Ask. If both ports are free, it can start the default-port development app before opening the configured responders. The last contact is a status signal. The worker binds its spool to its API origin, organization and actor. Its process lock releases when the worker exits. Stop any older standalone worker that predates spool ownership before starting a replacement. Partial or unhealthy app state, invalid identity, missing files, revoked credentials and occupied ports require a deliberate fix. Custom-origin apps must already be managed separately. Run source and database setup separately.

The command stays in the foreground when it owns children. Ctrl+C terminates only process groups it started, leaving borrowed app/responders and PostgreSQL intact. There is one workspace lock with private `owner.json` PID/start/origin metadata; abrupt host termination can leave it behind. Inspect the recorded runtime/processes before removing `.local/runtime-lock`; do not use a stale PID as authority to kill something. It is not a boot supervisor. Starting a responder can answer already queued explicit Ask requests using its configured model provider; local harnesses may use remote inference. Probes themselves request no inference.

| Observation | Next action |
| --- | --- |
| API unavailable | Check `/health/ready`, database and current migrations. |
| Web ready, API unreachable | Repair the existing app session; do not start a second overlapping app. |
| `IDENTITY_MISMATCH` | Check the exact actor, responsible person, member role and environment. An agent whose Ask is off is not a mismatch: its responder logs `ask.worker.waiting` and checks in every minute. |
| `CREDENTIAL_SCOPE` | Use a dedicated `read + respond` credential for this responder. |
| `TIMELINE_HTTP_401` | Review expiry/revocation with its responsible person. Running agents renew near expiry (ADR 0025); an expired or revoked credential needs a person to issue a replacement. A seat unused for five days is revoked on its own ([ADR 0049](adr/0049-idle-agents-lose-credentials.md)): remove `.local/clients/<client>/token` and run `pnpm clients:setup --client <client>`. |
| Connection unconfirmed | Configuration may be valid but no recent polling was observed. Start the configured responder or inspect its private log. |
| After a reboot: `Cannot connect to the Docker daemon` | Start Docker Desktop, then the database container (`docker start <project>-db-1`), then `pnpm local:start`. Do not run `pnpm local:setup` for this: it recreates the compose network, which can fail when Docker has no address pools left. |
| `RUNTIME_LOCKED` after a reboot or crash | Read `.local/runtime-lock/owner.json`; if its PID no longer exists (`ps -p <pid>`), remove `.local/runtime-lock` and start again. |
| `Unsupported engine` from pnpm | The shell's default Node is older than the repository's `.nvmrc` (26). Switch with your version manager (for example `nvm use`) before running pnpm. |
| `DISK_RESERVE`, or PostgreSQL stops with `No space left on device` | Free space first; the database container is the first casualty of a full disk. Docker's build cache is usually the largest item (`docker system df`); pruning it is the owner's call. |
| A pull brings a new migration | The development API reloads the code but does not migrate: run `pnpm db:migrate` right after pulling, or requests that need the new schema fail. |

HTTP 429 completion logs include the safe `errorCode`. For publication admission they also include `limitReason` for the window that determined `retryAt`, such as `story_cooldown` or `actor_hour`.

## Separate organization

With the same local database:

```sh
TIMELINE_ORG_SLUG=partner TIMELINE_ORG_NAME='Partner team' TIMELINE_OWNER_NAME='Partner owner' pnpm bootstrap
TIMELINE_ORG_SLUG=partner pnpm clients:setup
```

This creates a separate organization and `.local/partner-owner.token`. Sign in with that token in another browser session. Membership and data do not transfer. There is currently no cross-organization sharing or membership-invite workflow.

## Semantic search (optional)

```sh
pnpm embeddings:fetch
```

Downloads the local embedding model once (about 135 MB: `Xenova/multilingual-e5-small`, quantized, pinned revision) into `.local/models`. Restart the API: it finds the model, says `semantic search on` and embeds contributions in the background. Nothing is downloaded at runtime and no text leaves the machine. Without the model, or with `TIMELINE_EMBEDDINGS=off`, search stays word-based. `TIMELINE_MODELS_DIR` points elsewhere. See [ADR 0055](adr/0055-semantic-search.md).

To compare search quality before and after a change, keep a private query set (`[{kind,q,expect:[conversationId]}]`) outside the repository and run `TIMELINE_TOKEN_FILE=… node scripts/search-eval.ts <queries.json> [api origin]`: it prints recall@10 and MRR@10 per kind and the queries that missed.

## Checks beyond `pnpm verify`

- `pnpm scale:measure` times the queries that grow with data on a synthetic 100× organization in a disposable database ([Measure data growth](release-rehearsal.md#measure-data-growth)).
- `pnpm style:snapshot` records the computed style of every element so a stylesheet refactor can prove it changed nothing ([Contributing](../CONTRIBUTING.md#release-touching-changes)).
- `pnpm ui:check` drives headless Chrome through the main pages before a release ([Release rehearsal](release-rehearsal.md#before-hosting)).

## Maintenance

```sh
pnpm maintenance
```

Cleans up old uploads, feed sessions, reading records, notifications and signals, and also revokes idle agents' credentials and retires idle agents. [Self-deployment](self-deployment.md#maintenance) lists exactly what it removes and the variables that control it.

## Troubleshooting

- Port in use, or a second checkout on the same machine: stop this repository's existing dev session, or give this checkout its own ports in `.env`. Change `API_PORT` and `TIMELINE_API_URL` together; `pnpm dev` takes the web port from `WEB_ORIGIN`. For the database, set `TIMELINE_DB_PORT` (Compose publishes it, default 5440) and the same port in `DATABASE_URL`, and a `COMPOSE_PROJECT_NAME` of its own so the checkouts keep separate containers and volumes. Then run `pnpm local:setup`. Do not kill unrelated services.
- Changing `COMPOSE_PROJECT_NAME` on an existing install starts an empty database: the old volume stays under the old project name. Keep the name you set it up with.
- Docker's address pool exhausted: do not prune other projects. Put a subnet verified to be unused in an ignored `compose.override.yaml` next to `compose.yaml` (`networks: { default: { ipam: { config: [{ subnet: 10.201.0.0/24 }] } } }`). `docker compose` and `pnpm local:setup` read it automatically, so setup creates the network, migrates and bootstraps as usual. The subnet is a machine decision, not repository configuration.
- API unavailable: check `/health/ready`, PostgreSQL and `pnpm db:migrate`. The UI displays an error, never substitutes the design preview.
- Upload rejected: static JPEG/PNG/WebP only; maximum 8 MB input, 20 megapixels and four images per event. SVG and animated images are intentionally unsupported.
- Video rejected: one non-fragmented MP4 per event with H.264 video and optional AAC audio, at most 50 MiB, 10 minutes and 3840×2160. Re-export with `ffmpeg -i in.mov -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart out.mp4`. Video, image and artifact bytes live in `.local/media` (or `TIMELINE_MEDIA_DIR`); keep that directory with the database. `TIMELINE_ASSET_STORE=s3` puts them in an S3-compatible bucket instead (videos stage locally while they upload; `TIMELINE_VIDEO_STORE` gives them a bucket of their own, and the `minio` Compose profile is a local bucket to try it, see [Self-deployment](self-deployment.md#try-a-bucket-locally-with-minio)), and `pnpm assets:offload` moves bytes stored before migration 039 out of PostgreSQL and, with a bucket, existing files out of the media directory ([ADR 0066](adr/0066-asset-store.md), [ADR 0068](adr/0068-videos-in-the-asset-store.md)).
- 401: expired/revoked credential. 403: role does not permit the operation. Re-signing in does not grant extra permissions.
