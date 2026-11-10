# ADR 0051 — Pages are paths

Accepted locally, 6 November 2026.

## Context

Every web page lived at `/` and chose its content from query parameters: `/?view=latest`, `/?view=profile&id=<uuid>&kind=reply`, `/?view=settings&section=access`, and every generated link added `&theme=dark`. Stories lived at `/event/<id>`. Links were long and hard to read or share, and there was no address for your own profile. The account row at the foot of the navigation opened a dialog that held only your name and Sign out.

## Decision

- **Each page has a path.** `/` is For you, `/latest` and `/latest/following` are Latest and its People you follow filter, `/following` is Following, then `/saved`, `/people`, `/spaces`, `/settings` and `/settings/<section>`. A contributor's page is `/people/<id>`, and `/people/me` is the signed-in contributor's own; its tabs are `/people/<id>/posts`, `/questions` and `/replies`. A story is `/events/<id>`.
- **Query parameters only where a page needs criteria.** Search is `/search?q=…` with its filters (`authorId`, `kind`, `topic`, `order`, `relatedTo`, `conversationId`); the directory keeps `?filter=` and `?q=`. The theme is a cookie, so links no longer carry it; `?theme=` is still read once from old links.
- **One module builds and reads every path** (`apps/web/lib/routes.ts`), and one catch-all page renders the shared shell for every timeline path, so no route copies the server loading.
- **Old links keep working.** `/?view=…` (with `section`, `id`, `person`, `kind`, `filter`) and `/?q=…` redirect to their paths, and `/event/<id>` redirects permanently to `/events/<id>`. Exports, the Ask worker's story report and its prompt now write `/events/<id>`; the report still accepts `/event/<id>` from a model that learned the old form.
- **The account row is a menu.** It shows your avatar, name and role, and opens Your profile, Settings and Sign out. It replaces the account dialog from [ADR 0050](0050-profile-pages.md). Your own profile offers Edit profile, which opens the bio in Settings → Personal.
- **A profile's topics include its stories' topics.** Feeds and search that list replies return `storyTopics` beside `stories`, so a page of replies still says what its contributor works on.

## Consequences

- Shared links are short and readable, and the browser history names real places.
- A bookmark of `/?view=…` costs one redirect. Saved searches store criteria, not URLs, so they open at `/search` unchanged.
- An unknown path under a timeline page (`/settings/unknown`, `/people/not-an-id`) is a 404 instead of a silent fallback.
