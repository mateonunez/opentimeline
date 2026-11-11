import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  type AssetStores,
  type BlobStore,
  blobKey,
  blobStoreFromEnv,
  fileStore,
  videoKey,
} from '@opentimeline/events/blob-store'
import { defaultMediaDir } from '@opentimeline/events/service'
import pg from 'pg'

/**
 * Moves image and artifact bytes written before ADR 0066 from PostgreSQL to the asset store, a batch at a time. Each
 * object is read back and compared by checksum before its row lets go of the bytes, so an interrupted run loses
 * nothing and a second run continues where it stopped. With a remote store, videos move too (ADR 0068): from the
 * media directory to the store, checked by size, then removed locally. With a separate video store (ADR 0072), that
 * store decides: videos kept in the media directory stay put.
 */
export async function offloadAssets(
  pool: pg.Pool,
  store: BlobStore,
  options: { batch?: number; dryRun?: boolean; mediaDir?: string } = {},
) {
  const pending = await pool.query(
    'SELECT count(*)::int AS count,COALESCE(sum(octet_length(bytes)),0)::bigint AS bytes FROM assets WHERE bytes IS NOT NULL',
  )
  const total = { count: pending.rows[0].count as number, bytes: Number(pending.rows[0].bytes) }
  if (options.dryRun) return { ...total, moved: 0 }
  let moved = 0
  for (;;) {
    const rows = await pool.query(
      'SELECT organization_id,id,media_type,bytes FROM assets WHERE bytes IS NOT NULL ORDER BY created_at,id LIMIT $1',
      [options.batch ?? 20],
    )
    if (!rows.rowCount) break
    for (const row of rows.rows) {
      const bytes = row.bytes as Buffer,
        checksum = createHash('sha256').update(bytes).digest('hex'),
        key = blobKey(row.organization_id, row.id)
      await store.put(key, bytes, row.media_type)
      const stored = await store.get(key)
      if (!stored || createHash('sha256').update(stored).digest('hex') !== checksum)
        throw new Error(`Asset ${row.id} did not read back intact; its bytes stay in the database.`)
      await pool.query(
        'UPDATE assets SET bytes=NULL,byte_size=$3,sha256=COALESCE(sha256,$4) WHERE organization_id=$1 AND id=$2 AND bytes IS NOT NULL',
        [row.organization_id, row.id, bytes.length, checksum],
      )
      moved++
    }
  }
  const videoStore = videosOf(store),
    videos =
      videoStore.kind === 'files' || !options.mediaDir
        ? { moved: 0 }
        : await offloadVideos(pool, videoStore, options.mediaDir)
  return { ...total, moved: moved + videos.moved }
}

const videosOf = (store: BlobStore) => (store as Partial<AssetStores>).videos ?? store

async function offloadVideos(pool: pg.Pool, store: BlobStore, mediaDir: string) {
  const local = fileStore(mediaDir)
  let moved = 0
  const rows = await pool.query("SELECT organization_id,id,byte_size FROM assets WHERE media_type='video/mp4'")
  for (const row of rows.rows) {
    const key = videoKey(row.organization_id, row.id),
      size = Number(row.byte_size)
    if ((await local.size(key)) !== size) continue // already moved, or missing here: nothing to copy
    if ((await store.size(key)) !== size) {
      await store.put(key, await readFile(join(mediaDir, ...key.split('/'))), 'video/mp4')
      if ((await store.size(key)) !== size) throw new Error(`Video ${row.id} did not arrive intact; it stays on disk.`)
    }
    await local.remove([key])
    moved++
  }
  return { moved }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' } } })
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  const store = blobStoreFromEnv(defaultMediaDir()),
    videos = videosOf(store).kind,
    where = `the ${store.kind} store${videos === store.kind ? '' : `, videos to the ${videos} store`}`
  offloadAssets(pool, store, { dryRun: values['dry-run'], mediaDir: defaultMediaDir() })
    .then((result) =>
      console.log(
        values['dry-run']
          ? `${result.count} assets (${Math.round(result.bytes / 1048576)} MB) would move to ${where}.`
          : `Moved ${result.moved} assets (${Math.round(result.bytes / 1048576)} MB) to ${where}.`,
      ),
    )
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    })
    .finally(() => pool.end())
}
