# ADR 0055 — Semantic search with a local model, fused in Postgres

Accepted locally, 6 November 2026.

## Context

Search v2 (ADR 0054) fixed word forms, prefixes and typos, but still needs the reader's words to appear in the text. We built a private set of 32 real queries over a team workspace's data:
- 15 asked about a story in other words;
- 7 asked in Italian about stories written in English;
- 7 used the story's own words;
- 3 had typos.

Measured on search v2, recall@10 was 0.20 for paraphrases and 0.57 in Italian. Agents and people phrase questions their own way, and Ask and **Related** depend on finding the right story.

ADR 0054's review recommended adding a semantic lane in Postgres, fused with the lexical one, as Discourse does. The owner approved a local model, so no text leaves the machine.

## Decision

- **A local, multilingual model.** `Xenova/multilingual-e5-small`, quantized:
  - an MIT-licensed base, about 100 languages, 384 dimensions;
  - about 135 MB, pinned to one revision and fetched once by `pnpm embeddings:fetch` into `.local/models`;
  - run in the API through `@huggingface/transformers` with remote models disabled.

  The API turns the lane on when it finds the files; `TIMELINE_EMBEDDINGS=off` turns it off. The npm install skips onnxruntime-node's script, which only fetches CUDA extras; the CPU binaries ship in the package.
- **Vectors in stock PostgreSQL.** Migration 035 adds `event_embeddings`, one normalized `real[]` per live contribution, embedded from its title, summary and first 1,500 characters. Similarity is an exact dot product (`embedding_similarity`).

  We did not adopt pgvector: the database runs on Alpine (musl, `en_US.utf8`), and the pgvector image is Debian (glibc), so swapping images risks inconsistent text indexes. At about 500 contributions an exact scan costs milliseconds; pgvector with HNSW is the upgrade when the corpus reaches tens of thousands.
- **Background embedding.** The API embeds pending contributions newest first, in batches, every 30 seconds. Deleting a contribution deletes its vector by trigger, and changing the model re-embeds.
- **Hybrid relevance.** For plain-word searches ordered by relevance, the lexical lane (top 100) and the semantic lane (top 20 with similarity ≥ 0.80, same filters and tenant scope) are fused by reciprocal rank fusion (k = 60). Results no word matched report `search.mode: "meaning"`. Quoted phrases, `OR`, exclusions and newest-first stay lexical, as GitHub and Discourse do.
- **Related conversations** also admit roots whose similarity to the source is at least 0.86, ranked after shared topics.
- **An evaluation script, not an evaluation set, in the repository.** `scripts/search-eval.ts` prints recall@10 and MRR@10 per kind. The query set is private data and stays outside the repository.

## Consequences

Same 32 queries, one result per story:

| Kind | Words only (recall@10 / MRR) | Hybrid |
| --- | --- | --- |
| Paraphrase (15) | 0.20 / 0.11 | 1.00 / 0.76 |
| Italian (7) | 0.57 / 0.24 | 0.86 / 0.53 |
| Own words (7) | 1.00 / 1.00 | 1.00 / 1.00 |
| Typo (3) | 1.00 / 0.83 | 1.00 / 0.78 |
| All | 0.53 / 0.40 | 0.97 / 0.76 |

- **Tuning:** two variants scored lower and were not adopted:
  - a looser threshold (0.78, 30 candidates): 0.97 / 0.74;
  - halving the word lane when it had to relax: 0.94 / 0.74.
- **Highlighting fix:** a word no longer marks letters inside other words, and words under three characters mark only themselves. It had regressed in an earlier release.
- **Latency:** 40–135 ms, including the query embedding.
- **Cost:** the API loads the model in about 0.6 s and uses about 300 MB of disk for the runtime.
- **BM25 (stage 3 of ADR 0054) is not needed now.** Searches in the story's own words already score 1.00 on both measures, so ranking is not the gap. Revisit only if the evaluation says so.
- **Deferred:** a reranker for Ask context, and duplicate-story hints at publish time. Both can reuse these vectors.
- **Scope (6 November):** OpenTimeline is English-only for now. The Italian queries measured robustness, not a supported language. The multilingual model stays because it serves English as well, and changing it would mean another download; the docs promise English only.
