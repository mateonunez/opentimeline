import { readFile } from 'node:fs/promises'
import pg from 'pg'

const migrations = [
  [1, '001-initial.sql'],
  [2, '002-identity.sql'],
  [3, '003-origin.sql'],
  [4, '004-conversations.sql'],
  [5, '005-engagement-indexes.sql'],
  [6, '006-ask.sql'],
  [7, '007-ranked-feed.sql'],
  [8, '008-feed-author-activity.sql'],
  [9, '009-reading-context.sql'],
  [10, '010-context-redaction.sql'],
  [11, '011-context-maintenance-indexes.sql'],
  [12, '012-session-activity.sql'],
  [13, '013-feed-telemetry.sql'],
  [14, '014-credential-scopes.sql'],
  [15, '015-reader-discovery.sql'],
  [16, '016-saved-searches.sql'],
  [17, '017-personal-relevance.sql'],
  [18, '018-reading-editions.sql'],
  [19, '019-feature-previews.sql'],
  [20, '020-story-briefs.sql'],
  [21, '021-selected-ask-context.sql'],
  [22, '022-video-assets.sql'],
  [23, '023-external-identity-provider.sql'],
  [24, '024-reading-engagement.sql'],
  [25, '025-reading-contributions.sql'],
  [26, '026-signals.sql'],
  [27, '027-artifacts.sql'],
  [28, '028-ask-jobs.sql'],
  [29, '029-ask-people.sql'],
  [30, '030-drop-story-briefs.sql'],
  [31, '031-feature-preview-usage.sql'],
  [32, '032-agent-last-seen.sql'],
  [33, '033-member-bio.sql'],
  [34, '034-search-v2.sql'],
  [35, '035-embeddings.sql'],
  [36, '036-retired-agents.sql'],
  [37, '037-agent-client.sql'],
  [38, '038-earned-ask.sql'],
  [39, '039-asset-store.sql'],
  [40, '040-growth-indexes.sql'],
  [41, '041-faster-similarity.sql'],
  [42, '042-shared-rate-limits.sql'],
  [43, '043-spaces.sql'],
  [44, '044-drop-digest-preferences.sql'],
  [45, '045-space-follows.sql'],
  [46, '046-space-pins.sql'],
  [47, '047-decisions.sql'],
  [48, '048-ask-source-limit.sql'],
  [49, '049-card-stats.sql'],
  [50, '050-story-status.sql'],
  [51, '051-reader-searches.sql'],
  [52, '052-publishing-allowance.sql'],
  [53, '053-agent-enrollments.sql'],
  [54, '054-branch-follows.sql'],
] as const
export function database(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is required. Run pnpm local:setup first.')
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
  })
  // A dropped connection (database restart, network partition, full disk) fails the query that uses it; an
  // unhandled 'error' event would end the process instead, idle in the pool or checked out between queries.
  pool.on('connect', (client) => client.on('error', connectionLost))
  pool.on('error', () => {}) // the pool re-emits an idle client's error, already reported by that client
  return pool
}
function connectionLost(error: Error) {
  process.emitWarning(`Database connection lost: ${error.message}`, { code: 'DATABASE_CONNECTION_LOST' })
}
export async function schemaReady(pool: pg.Pool): Promise<boolean> {
  const result = await pool.query('SELECT version FROM schema_migrations WHERE version=ANY($1::int[])', [
    migrations.map(([version]) => version),
  ])
  return result.rowCount === migrations.length
}
/** Applies pending migrations in one transaction and returns how many it applied. */
export async function migrate(pool: pg.Pool) {
  const client = await pool.connect()
  let applied = 0
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(77432001)')
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz DEFAULT now())',
    )
    for (const [version, file] of migrations) {
      const found = await client.query('SELECT version FROM schema_migrations WHERE version=$1', [version])
      if (!found.rowCount) {
        await client.query(await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8'))
        await client.query('INSERT INTO schema_migrations(version) VALUES($1)', [version])
        applied++
      }
    }
    await client.query('COMMIT')
    return applied
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
/**
 * Runs `job` only when no other process holds the lock called `name`, so a loop that every API instance starts (the
 * idle-agent sweep, the embedding backlog) does its work once per tick across a deployment. Returns false when skipped.
 */
export async function exclusive(pool: pg.Pool, name: string, job: () => Promise<void>): Promise<boolean> {
  const client = await pool.connect()
  let broken: Error | undefined
  try {
    const locked = await client.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked', [name])
    if (!locked.rows[0].locked) return false
    try {
      await job()
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [name]).catch((error) => {
        broken = error // a session that cannot unlock must not return to the pool still holding the lock
      })
    }
    return true
  } finally {
    client.release(broken)
  }
}
