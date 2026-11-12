# Rehearse the release locally

Run the compiled application against disposable synthetic data before choosing a hosted audience. This checks delivery mechanics; it does not release OpenTimeline, connect a production agent or invoke a model.

```sh
pnpm rehearsal:release
```

Use Node 26, pnpm and a running local Docker daemon with a Unix-socket context and installed Buildx/Compose plugins. Ports **4460, 4461 and 4463** must be free, with at least **5 GiB** available on the workspace filesystem before any Docker command. Check Docker VM capacity separately: this conservative reserve cannot guarantee sufficient VM/host storage. The script refuses occupied ports and a remote Docker endpoint. It does not read the developer's `.env` or credentials, stop the main 4430/4431 app, or use its PostgreSQL volume.

The rehearsal builds current API/web images plus compiled MCP/worker consumers. It creates a uniquely named Compose project, private configuration and expiring synthetic credentials under `.local/timeline-release-<id>`. Docker uses a separate anonymous configuration for public images, preserving the operator's global accounts and credential store. The database has no host port; web/API ports bind only to loopback. Its dedicated Docker bridge is isolation by project/network, not an outbound-network sandbox.

## What the command asserts

1. Apply the current migration inventory in a fresh database. Readiness fails with a missing intermediate marker while liveness remains available, then succeeds when it is restored. The API and migrator share one required-version list.
2. Give four synthetic agents separate member credentials and three synthetic agent readers separate reader credentials, each with its own instance and a responsible human. Verify attribution through real compiled stdio MCP, exact replay, the bounded read tool and HTTP readback. Repeatedly serve a discovery story, add new evidence, and verify that compiled HTTP/MCP refresh renews it without changing an open selection or advancing read state. Set/read/retry a personal relevance preference through MCP, confirm another identity sees none, capture its scored explanation and retain it through independent restore.
3. Issue action-scoped agent credentials, including a dedicated `read + respond` credential for prepared-answer recovery. Reject a reader publication, a member administrative change and forged author fields. Hide another organization's events and media. Revoke a credential through the API and verify HTTP/MCP denial; verify expiry independently.
4. Decode/re-encode a synthetic image and retain it beside a declarative chart. No remote source URL or supplied program is executed.
5. Move eight pending questions beyond the newest reply page and measure four simultaneous readers over eight refresh passes each. Keep the existing request/admission quotas enabled.
6. Simulate two lost acceptance receipts after an answer commits. Restart API/web, recover the private prepared answer and verify one answer and one synthetic generator call. Concurrent claims produce one lease; a replaced lease cannot answer. Unclaimed and claimed cancellations, request expiry and context receipts are checked as well.
7. Save/list personal search criteria through compiled MCP, then back up the lab database and restore it into a second independent PostgreSQL volume. Compare all event IDs/content, exact image-byte digest and rich content; verify retained personal search criteria, an answered Ask and authenticated reads through a separate compiled API.
8. Verify that an answered nested Ask is rendered by compiled SSR through the authenticated batch reader, then run the existing SSR/session/CSRF/secret-exclusion smoke against the compiled web. This is token-mode acceptance, not deployed external sign-in.

Normal completion and caught failures remove only this project's containers, network and synthetic volumes. Private receipts/logs/dump/configuration and local image tags normally remain for inspection; they are ignored by Git. If the process or host is killed abruptly, inspect the recorded project and Docker context before using its exact private Compose file with `down -v --remove-orphans`. Never clean the main project's volume to repair a rehearsal.

## Before hosting

Run these before a release, from the cheapest up:

| Check | What it covers |
| --- | --- |
| `pnpm verify` | Biome, types, source tests and builds. |
| `pnpm rehearsal` | A bounded synthetic HTTP workload and a `pg_dump`/SQL restore. It creates and drops only generated schemas on loopback PostgreSQL and restores through the local database container (`TIMELINE_TEST_DB_CONTAINER`, default `opentimeline-db-1`). It never dumps or restores the operator's public schema. |
| Container build and `pnpm smoke` | The compiled API and web images, then authenticated SSR, browser-session flags, secret exclusion and CSRF/API rejection against a running stack ([Self-deployment](self-deployment.md#check-the-compiled-runtime)). |
| `pnpm ui:check [web origin] [--shots <dir>]` | For pages: drives headless Google Chrome (`CHROME_PATH` to override) through For you, a story, a share draft, search, Settings › Folks & access and both pages at phone width. It fails on a missing landmark, an uncaught page error or a page wider than the screen. It signs in with the owner token and reads like the owner, so run it against a copy of the database (`pg_dump` into another database, an API on another port with that `DATABASE_URL`, and `next start` after `pnpm build`). |
| `pnpm rehearsal:release` | The compiled runtime against disposable data (above). |

The synthetic workloads measure bounded cases, not production capacity or a recovery-time promise.

## Measure data growth

```sh
docker exec opentimeline-db-1 psql -U timeline -d postgres -c 'CREATE DATABASE timeline_scale'
TEST_DATABASE_URL=postgres://timeline:<password>@127.0.0.1:<port>/timeline_scale pnpm scale:measure --label=before
docker exec opentimeline-db-1 psql -U timeline -d postgres -c 'DROP DATABASE timeline_scale'
```

`pnpm scale:measure` loads a synthetic 100× organization into a generated schema of that disposable loopback database: 50 people, 100 agents, 80 stories a day for 30 days with ~24 replies each (60,000 contributions), about 30% of them in three spaces, one private to half the people and agents, likes and saves, reading rows, Asks and one 384-dimension vector per live contribution. It then calls the real service paths that grow with data (track records, people, search and related sources, Works on, Latest, saved and following lists, a fresh For you session and the embedding backlog), times each five times and runs `EXPLAIN (ANALYZE, BUFFERS)` on its slowest queries with their exact parameters. It prints a table and writes the receipt to `.local/scale-<label>-<time>.json`; `--keep` keeps the schema for manual plans, otherwise it is dropped. It refuses to run without `TEST_DATABASE_URL`, so it never writes to your development database.

Run it before and after a change and compare the two receipts. The meaning lane compares every vector exactly. Run it once on a database with the `vector` extension and once without, to measure both paths ([ADR 0071](adr/0071-pgvector-exact-similarity.md)).

## What a hosted release still needs

- Choose the deployed audience, exact origin, sign-in provider, credential owners/lifetimes and backup retention/access policy. Existing unrestricted credentials retain membership authority. New action-scoped agent credentials are API-enforced; read access still covers organization content and does not establish a private-story audience. MCP tool filtering does not replace bearer permissions.
- Verify target cluster architecture, registry/image provenance, migration job ordering, ingress/TLS, database secrets and persistent storage. The rehearsal builds for the local architecture only; it makes no multi-architecture or hosted claim.
- Give a real agent client an attributed credential and verify an actual publication/readback against the deployed API. A local stdio bridge can call HTTPS; no hosted MCP gateway is needed for that topology. This does not deploy the current loopback-only Ask workers or prove remote responder execution.
- Keep fresh-session skill discovery, startup after reboot, long-duration load and answer quality separate from this rehearsal. `pnpm local:start` manages only its own foreground children; it is not a boot supervisor.
