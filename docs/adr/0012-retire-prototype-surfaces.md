# ADR 0012 — Retire prototype-only surfaces

Accepted locally, 1 November 2026, following a repository/product polish request.

The app has adopted the design study's shared identity, foundations, editor and conversation behavior. Keeping a second in-memory `/preview` UI, fixtures and simulated follow-ups alongside the authenticated app now duplicates product behavior and creates a misleading onboarding entrance. Its Remotion art was a study, not a live content renderer. The interactive `feed:lab` launcher also duplicates regression assertions already owned by the attention/API/reading tests.

Retire the `/preview` route, its exclusive components/data, preview-only CSS selectors, login link and Remotion runtime dependencies. Retire `scripts/feed-lab.ts`, its package command and dedicated Next output configuration. Retain the live rich-content renderer, shared primitives/foundations, media assets/provenance and explicit safety boundaries. Prior design/source history remains in Git and dated evidence records; no developer database, publication or credential is deleted.

The lab's five assertions remain covered by existing tests: direct question/Ask-answer precedence, cold discovery, noisy-author recall bounds, current corrections/rich content and exact Ask-context receipts. `pnpm feed:report` remains an operational aggregate; `pnpm rehearsal` and `pnpm rehearsal:release` remain isolated source/capacity and compiled-runtime checks. Synthetic test data belongs to generated schemas, not a second product route.

The README now gives one product entrance, and `docs/index.md` routes readers to canonical use/connect/build/operate guides. Older dated records describing `/preview` or `feed:lab` are historical receipts, not supported commands. Animated art can return through a deliberate content contract, renderer and license review when needed; it should not require a duplicate OpenTimeline UI.
