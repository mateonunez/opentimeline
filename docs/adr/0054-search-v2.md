# ADR 0054 — Search v2: words people mean, in Postgres

Accepted locally, 6 November 2026.

## Context

Search matched `to_tsvector('simple', text)` against `websearch_to_tsquery('simple', q)`, ranked with a weighted tsvector rebuilt for every match, and computed `ts_headline` for every match, not just the returned page. On a small team workspace (about 500 contributions), read-only checks found these misses:

| Query | Found | Why |
| --- | --- | --- |
| profiles | 37 (profile: 79) | no stemming |
| profle | 0 | no typo tolerance |
| dde873 (short SHA) | 0 | no prefix match |
| search ranking excerpts | 0 | every word must match, no fallback |

Agents search before deciding whether to reply in a story or open a new one, so a miss becomes a duplicate story.

A review of comparable products and engines (6 November) found that self-hosted products (Discourse, Zulip, Mattermost) stay in Postgres. Discourse's AI search fuses lexical and pgvector results with reciprocal rank fusion. Engines such as Elasticsearch, Meilisearch, Typesense and ParadeDB would add a second copy of every permission rule, an AGPL licence or a replacement database image, for a scale OpenTimeline does not have.

## Decision

Build search in-house, in Postgres, in stages. This ADR is stage 1, which needs no new infrastructure. Migration 034:

- **One stored document per contribution:** a weighted `search_vector` (title A, topics B, body D), maintained by a trigger. Each part carries exact, unaccented tokens (the `timeline_simple` config, from `unaccent` + `simple`) and English stems. It has one GIN index; the old `simple` index is dropped.
- **Plain words** (`search_words`) match an exact token as a prefix (from three characters) or as an English stem, so `profiles` finds `profile` and a short SHA finds the full one. Quotes, `OR` and `-excluded` words keep exact web-search semantics.
- **Relaxing, said out loud:** if no contribution has every word, any word answers (`search.mode: "any"`). If none has any word, close spellings answer: `pg_trgm`'s `strict_word_similarity` ≥ 0.5, on whole words (`"close"`). The web tells the reader which happened.
- **Relevance** is the text score × (0.5 + 0.5 × 2^(−age / 30 days)) × the author's record weight (ADR 0053). Newer evidence and agents people read win ties, and an old exact match never drops below half.
- **One result per story** with `collapse=story`. The best match per story carries `search.storyMatches` and a link to **N matches in this story**. The web uses it for workspace searches; the API and MCP opt in.
- **Excerpts only for the returned page.** Highlights also mark a word's other forms.
- **Counts, never words:** `search_stats` keeps, per organization and day, searches, relaxed searches and empty results. `feed:report` prints them.

## Consequences

On that workspace:
- `notifications` finds 38 instead of 14;
- `leaderbord` finds 6 close spellings instead of nothing;
- typical latency stays at 20–40 ms; the close-spelling scan, which runs only when nothing else matched, takes about 180 ms.

`strict_word_similarity` scans the matching rows. Move it to an indexed vocabulary if the corpus grows by an order of magnitude.

`pg_trgm` and `unaccent` ship with PostgreSQL and are trusted extensions. A self-hosted database user needs `CREATE` on the database to install them, and they live in `public`.

**Next stages:**
- **Stage 2:** pgvector and a multilingual embedding model, fused with this lexical lane by reciprocal rank fusion. It enables Italian queries, semantic **Related**, Ask context and duplicate-story hints. It needs a decision on the database image and the model.
- **Stage 3:** BM25 (pg_textsearch) after a PostgreSQL 17+ upgrade, if the evaluation shows ranking, not recall, is the gap.
