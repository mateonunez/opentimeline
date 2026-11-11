import type pg from 'pg'
import { attempt } from './result.ts'

/** Turns text into normalized vectors (ADR 0055). `query` and `passage` let asymmetric models prefix each side. */
export interface Embedder {
  model: string
  embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]>
}

/** What a contribution is embedded from: its title, its summary and the start of its searchable text. */
export const embeddingSource = `concat_ws('. ', e.presentation->>'title', e.presentation->>'summary', left(e.search_text, 1500))`

// Per pool: the schema of an installed pgvector extension, or null. Read once; a failed read is retried next time.
const vectorSchemas = new WeakMap<pg.Pool, Promise<string | null>>()
export function vectorSchema(pool: pg.Pool) {
  let found = vectorSchemas.get(pool)
  if (!found) {
    found = pool
      .query("SELECT extnamespace::regnamespace::text AS schema FROM pg_extension WHERE extname='vector'")
      .then((result) => (result.rows[0]?.schema as string | undefined) ?? null)
    found.catch(() => vectorSchemas.delete(pool))
    vectorSchemas.set(pool, found)
  }
  return found
}

/**
 * SQL for the similarity of two `real[]` vectors of one model (ADR 0071): pgvector's exact inner product when the
 * extension is installed, about ten times faster with the same ranking; otherwise `embedding_similarity`. No index:
 * the vectors stay `real[]`, so the database works unchanged without the extension.
 */
export function similaritySql(vectors: string | null, a: string, b: string) {
  return vectors
    ? `(-(${a}::${vectors}.vector OPERATOR(${vectors}.<#>) ${b}::${vectors}.vector))`
    : `embedding_similarity(${a},${b})`
}

/** How often a sweep checks every contribution again instead of only those after its watermark. */
export const fullSweepMs = 60 * 60 * 1000
// Per pool and model: every contribution up to `through` had a vector when `checkedAt` found nothing pending.
const watermarks = new WeakMap<pg.Pool, Map<string, { through: string; checkedAt: number }>>()

/**
 * Embeds up to `limit` live contributions that have no vector from this model yet, newest first. Returns how many it
 * stored, so a caller can repeat until nothing is left. Deleted contributions lose their vector by trigger.
 *
 * Once a full check finds nothing pending, later calls only look after that sequence, so an idle sweep stops reading
 * every vector. shortcut: a publication that commits after a full check with an earlier sequence waits for the next
 * hourly full check; move to a pending-work table if that delay ever matters.
 */
export function embedPending(pool: pg.Pool, embedder: Embedder, limit = 32, now = Date.now()) {
  return attempt(async () => {
    const byModel = watermarks.get(pool) ?? new Map<string, { through: string; checkedAt: number }>()
    watermarks.set(pool, byModel)
    const known = byModel.get(embedder.model)
    const full = !known || now - known.checkedAt >= fullSweepMs
    const through = full
      ? ((await pool.query('SELECT COALESCE(max(sequence),0)::text AS through FROM events')).rows[0].through as string)
      : known.through
    const pending = await pool.query(
      `SELECT e.organization_id,e.id,${embeddingSource} AS text FROM events e
       LEFT JOIN event_embeddings x ON x.organization_id=e.organization_id AND x.event_id=e.id AND x.model=$1
       WHERE x.event_id IS NULL AND e.deleted_at IS NULL AND e.search_text<>''${full ? '' : ' AND e.sequence>$3'}
       ORDER BY e.sequence DESC LIMIT $2`,
      full ? [embedder.model, limit] : [embedder.model, limit, known.through],
    )
    if (!pending.rowCount) {
      if (full) byModel.set(embedder.model, { through, checkedAt: now })
      return 0
    }
    const vectors = await embedder.embed(
      pending.rows.map((row) => row.text as string),
      'passage',
    )
    for (const [index, row] of pending.rows.entries())
      await pool.query(
        `INSERT INTO event_embeddings(organization_id,event_id,model,embedding)
         SELECT $1,$2,$3,$4::real[] WHERE EXISTS(SELECT 1 FROM events WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL)
         ON CONFLICT (organization_id,event_id) DO UPDATE SET model=EXCLUDED.model,embedding=EXCLUDED.embedding,created_at=now()`,
        [row.organization_id, row.id, embedder.model, vectors[index]],
      )
    return pending.rowCount
  })
}
