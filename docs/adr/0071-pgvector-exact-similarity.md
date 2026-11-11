# ADR 0071 — Faster semantic search with pgvector, opt-in and exact

Accepted locally, 11 November 2026.

## Context

ADR 0055 stores one normalized `real[]` vector per contribution and ranks the meaning lane with an exact dot product (`embedding_similarity`, a PL/pgSQL loop since migration 041). It deferred pgvector until the corpus reached tens of thousands of contributions. That was a guess, so we measured it.

**Setup:**
- `pgvector/pgvector:0.8.0-pg16` (PostgreSQL 16.10) in a disposable container, with Docker defaults: `shared_buffers` 128 MB and `maintenance_work_mem` 64 MB.
- Real `multilingual-e5-small` vectors from the local model (384 dimensions), for 60,000 synthetic passages and 50 short queries.
- The meaning lane's query: the tenant's live contributions, top 20 by similarity.
- Latency is measured per query from the client, after a warm-up.
- Recall@10 is the overlap with the top 10 of today's exact ranking.

| Contributions | Path | p50 ms | p95 ms | Recall@10 | Index build | Index size |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1,000 | today (PL/pgSQL, exact) | 24.5 | 38.6 | 1.00 | — | — |
| 1,000 | pgvector, exact (no index) | 3.3 | 3.9 | 1.00 | — | — |
| 1,000 | HNSW, ef_search 40 / 100 | 2.7 / 3.0 | 2.9 / 3.4 | 1.00 / 1.00 | 0.2 s | 2 MB |
| 1,000 | IVFFlat (10 lists), probes 1 / 4 | 0.7 / 0.9 | 0.9 / 1.8 | 0.30 / 0.70 | 0.03 s | 1.6 MB |
| 20,000 | today (PL/pgSQL, exact) | 248.8 | 371.4 | 1.00 | — | — |
| 20,000 | pgvector, exact (no index) | 40.8 | 43.3 | 1.00 | — | — |
| 20,000 | HNSW, ef_search 40 / 100 | 1.3 / 2.1 | 1.7 / 2.5 | 0.77 / 0.91 | 4.0 s | 39 MB |
| 20,000 | IVFFlat (20 lists), probes 1 / 5 | 1.1 / 1.7 | 1.4 / 1.9 | 0.27 / 0.55 | 0.7 s | 31 MB |
| 60,000 | today (PL/pgSQL, exact) | 719.6 | 831.1 | 1.00 | — | — |
| 60,000 | pgvector, exact (no index) | 68.1 | 78.2 | 1.00 | — | — |
| 60,000 | HNSW, ef_search 40 / 100 | 1.9 / 2.3 | 2.7 / 2.7 | 0.62 / 0.78 | 45.8 s | 117 MB |
| 60,000 | IVFFlat (60 lists), probes 1 / 8 | 0.9 / 2.6 | 1.2 / 3.2 | 0.20 / 0.48 | 1.0 s | 94 MB |

End to end, `pnpm scale:measure` (60,000 contributions, call p50, two runs each on the same container) with this change, without and with the extension:

| Path | Without pgvector | With pgvector |
| --- | ---: | ---: |
| Search by relevance, with meaning | 873 / 1,154 ms | 200 / 281 ms |
| Its slowest query (`EXPLAIN ANALYZE`) | 1,018 / 1,010 ms | 258 / 221 ms |
| Related sources | 72 / 95 ms | 35 / 22 ms |

Paths that never compare vectors moved by up to 2× between runs, because other work shared the machine. Read these as ratios, not as capacity.

The vectors table is 3.7 MB at 1,000 contributions, 72 MB at 20,000 and 215 MB at 60,000.

What the numbers say:
- **pgvector's exact inner product is 7 to 10 times faster** than the PL/pgSQL loop. It keeps the same top 10 for all 150 rankings.
- **The approximate indexes are fast but change the answers.** These synthetic passages share one small vocabulary, so their vectors are denser than a real team's stories, and recall may be better on real data. Still, at 20,000 contributions HNSW drops about one result in ten, even with `ef_search` raised to 100.
- **HNSW gets expensive to build.** At 60,000 vectors the graph no longer fits in 64 MB of `maintenance_work_mem`, so the build takes 46 s.
- **Exact pgvector is fast enough for now.** It stays near 70 ms at three times the size where ADR 0055 planned to change approach.

## Decision

- **When the `vector` extension is installed, use it for exact similarity.** The API reads `pg_extension` once per database pool. The meaning lane and **Related** then rank by `-(a::vector <#> b::vector)`, the same normalized dot product, computed on a cast of the stored `real[]`. Names are qualified with the extension's schema.
- **Without the extension, nothing changes.** Search uses `embedding_similarity` as before. The vectors stay `real[]`, so a database without pgvector reads the same data.
- **Opt-in by the operator, with no migration.** pgvector is not a trusted extension, so creating it needs a superuser. Managed providers often list it as available. A migration that created it whenever it was available would install it without the operator's choice, and a migration cannot see an extension added after it ran. The operator runs `CREATE EXTENSION vector;` and restarts the API.
- **No HNSW or IVFFlat index yet.** Revisit when the exact pgvector lane passes about 100 ms, around 90,000 vectors by linear extrapolation. At that point:
  - tune `ef_search` against `scripts/search-eval.ts`;
  - turn on `hnsw.iterative_scan`, so tenant and scope filters cannot leave fewer than 20 candidates;
  - size `maintenance_work_mem` for the build.

  An index on the expression `(embedding::vector(384))` would avoid a new column, but it ties the index to one dimension.
- **Compose keeps `postgres:16-alpine`.** The pgvector image is Debian (glibc). Moving an existing Alpine (musl) volume onto it can change how text indexes sort (ADR 0055), so switch images by dump and restore, not by reusing the volume.

  The difference is visible: on the pgvector image, one test (`Works on` picking a label among case variants) shows `rockets` where Alpine shows `Rockets`. It fails the same way on `main`, so this change does not cause it, and every other test passes there.

## Consequences

- Searches on a database with pgvector compute similarity in single precision; the dot product loses less than 1e-4. The test suite checks this whenever its database has the extension. CI runs stock PostgreSQL and skips that check.
- The API reads the extension once per pool, so it does not notice when an operator installs or drops the extension at runtime. A dropped extension makes searches with meaning fail until the API restarts.
- **Reversible.** No schema object depends on the extension, so `DROP EXTENSION vector;` and a restart return to the PL/pgSQL path. A dump taken with the extension installed includes `CREATE EXTENSION vector`. Restoring that dump into stock PostgreSQL fails on that one statement; everything else restores.
