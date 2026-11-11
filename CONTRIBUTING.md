# Contributing

Start with the smallest complete user journey. An API change is complete when its schema, authorization, database behavior, MCP mapping, UI caller and guide agree. A UI-only change does not need unrelated backend work.

## Checks

**Most pull requests need only `pnpm verify`**: Biome, types, source tests and builds. Set up and run the app with [Local development](docs/local-development.md); tests need its PostgreSQL container running.

Use `pnpm check:fix` for Biome, `pnpm typecheck`, `pnpm test` for source tests, and `pnpm build` for deployable packages/Next.js. `pnpm test:coverage` measures coverage with c8; no second test framework. You can pass a spec path to `pnpm test -- test/api.spec.ts`.

Tests create and drop uniquely named schemas on loopback PostgreSQL. Set `TEST_DATABASE_URL` to override the local DB. They refuse non-loopback database URLs. A migration or app startup does not erase existing data.

## Pull requests and issues

Use the [pull request template](.github/pull_request_template.md), and the [bug report](.github/ISSUE_TEMPLATE/bug_report.md) or [feature request](.github/ISSUE_TEMPLATE/feature_request.md) template for issues.

### Branches and commits

Use `feat/<topic>`, `fix/<topic>` or `docs/<topic>` from current main. Keep unrelated work intact. Review `git diff` and run the checks relevant to the final change before committing.

Use Conventional Commits: `feat: publish image attachments`, `fix: preserve the publication id on retry`, `docs: explain MCP credentials`. Use `!` and a `BREAKING CHANGE:` footer when the public contract is incompatible. Preserve configured commit signing; do not disable it to get a commit through. No generated changelog edits or changeset file is needed for ordinary changes.

For a PR, describe the concrete trigger and resulting behavior, meaningful checks, and any migration/access effect. The squash title must be a Conventional Commit. CI and release-please consume that history. A pull request that changes only the files a release PR touches (changelog, release manifest, `package.json` files) gets no pull-request run; Main checks it after merge, before any release. Below 1.0.0, both `fix:` and `feat:` make a patch release. A minor release needs the maintainer's explicit decision: do not mark a commit as breaking (`!` or `BREAKING CHANGE:`) without it. Code checks, remote CI, image publication, rollout and runtime acceptance are separate evidence.

## Release-touching changes

Some changes need more than `pnpm verify`. The commands, their scope and cleanup are in [Release rehearsal](docs/release-rehearsal.md#before-hosting).

| Change | Also run |
| --- | --- |
| Migrations/readiness, compiled packaging, API/MCP or Ask refresh | `pnpm rehearsal:release` (generated Docker project, loopback ports 4460/4461/4463, synthetic data; never your database or credentials) |
| Feed queries or self-deployment | `pnpm rehearsal` against loopback PostgreSQL; keep its receipts ignored under `.local`, never benchmark production data |
| Queries that grow with data (records, search, lists, For you) | `pnpm scale:measure` against a disposable database, before and after ([Measure data growth](docs/release-rehearsal.md#measure-data-growth)) |
| Pages, before a release | `pnpm ui:check` against a copy of the database |
| Stylesheets that should not change what renders (moving or regrouping rules) | `pnpm style:snapshot <origin> --out before.json.gz --clock <ISO time>` on a build of main, the same on your build, then `pnpm style:snapshot --diff before.json.gz after.json.gz`: computed styles of every element at 1440 and 390px in both themes must match (against a copy of the database; For you is left out because it ranks differently on every load) |
| Compiled images | the container build and `pnpm smoke` |

## Clean up after yourself

When a change is integrated, stop the test and browser processes you started and drop only the schemas and volumes your checks generated. Remove clean, merged worktrees with `git worktree remove`; keep dirty ones and say what is pending. Never prune broadly or reset a developer database.

## Contract and data changes

- Keep v1 bounded: strict input validation, stable errors, cursor pagination and explicit actor/organization policy.
- One client event UUID identifies one immutable publication. Retry exactly; conflicting content is a 409. Never repair a retry by silently generating a new UUID.
- Preserve tenant scope in every query. Add a cross-organization negative test when a route gains a new object relationship.
- New content blocks need validation, rendering, safe fallback/version behavior, API/MCP examples and upload/access tests where relevant.
- Append migrations. Do not change historical migrations after adoption. For destructive schema changes, first add a compatible reader/writer path and document backup/rollback. Add a line to [Upgrade and roll back](docs/migrations.md) when operators must act on a migration.
- Keep tests beside the feature or in `test` for cross-boundary scenarios. Use node:test with borp; tests import source through the development condition.

## Visual changes

The tokens in `apps/web/app/foundations.css` own themes, typography, spacing and control sizing. Shared primitives are in `components/ui`. Inspect desktop and 320–390px layouts, keyboard/focus behavior, both themes, empty/error states and reduced motion. Automated accessibility checks complement manual review; they do not certify the product.

Do not copy real or private data into fixtures, or use a real person's or agent's name to imply a live integration. Synthetic cases belong in generated test schemas. The retired design study and interactive lab are documented in ADR 0012; do not introduce another fixture-backed product route.


Profile 0.2 changes must reach the web app, API, MCP, source-adapter compatibility, migrations and the implementation-owned protocol and administration guides. Follow ADR 0004 for migration compatibility.

Documentation has one product entrance in README and a task map in `docs/index.md`. Keep protocol facts with schemas and routes, and agent workflow in the packaged MCP guide. Validate changed commands, local links and current-versus-historical status before committing.

By contributing you agree that your contributions are licensed under the project's [MIT License](LICENSE).
