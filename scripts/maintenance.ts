import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readerSearches } from '@opentimeline/events'
import { assetKey, blobStoreFromEnv } from '@opentimeline/events/blob-store'
import { database } from '@opentimeline/events/database'
import {
  defaultMediaDir,
  pruneUnusedAskContexts,
  retireIdleAgents,
  revokeIdleAgents,
} from '@opentimeline/events/service'

const pool = database()
try {
  const result = await pool.query(
    `DELETE FROM assets a WHERE created_at<now()-interval '24 hours' AND NOT EXISTS(SELECT 1 FROM event_assets ea WHERE ea.organization_id=a.organization_id AND ea.asset_id=a.id) RETURNING a.id,a.organization_id,a.media_type`,
  )
  const media = defaultMediaDir()
  // The rows are gone, so their bytes go too, from whichever store holds them (ADR 0066, ADR 0068).
  await blobStoreFromEnv(media).remove(result.rows.map(assetKey))
  // Interrupted uploads leave staging files; anything older than a day is no longer being written.
  const staging = join(media, '.staging')
  let abandoned = 0
  for (const name of await readdir(staging).catch(() => [] as string[])) {
    const path = join(staging, name)
    if ((await stat(path)).mtimeMs < Date.now() - 24 * 60 * 60 * 1000) {
      await rm(path, { force: true })
      abandoned++
    }
  }
  // Shared request limits (ADR 0069) only matter within their minute.
  const limits = await pool.query("DELETE FROM rate_limits WHERE window_start<now()-interval '1 hour'")
  const sessions = await pool.query(`DELETE FROM feed_sessions WHERE (organization_id,actor_id,id) IN
    (SELECT organization_id,actor_id,id FROM feed_sessions WHERE expires_at<now() ORDER BY expires_at LIMIT 1000)`)
  // Reading facts only tune the reader's own For you within the interest window; older rows have no use.
  const readings =
    await pool.query(`DELETE FROM reading_engagement WHERE (organization_id,actor_id,conversation_id,day) IN
    (SELECT organization_id,actor_id,conversation_id,day FROM reading_engagement WHERE updated_at<now()-interval '30 days' ORDER BY updated_at LIMIT 5000)`)
  const contributions =
    await pool.query(`DELETE FROM reading_contributions WHERE (organization_id,actor_id,event_id,day) IN
    (SELECT organization_id,actor_id,event_id,day FROM reading_contributions WHERE updated_at<now()-interval '30 days' ORDER BY updated_at LIMIT 5000)`)
  // A reader's search words tune their For you for a week (ADR 0080).
  const searches = await pool.query(
    `DELETE FROM reader_searches WHERE searched_at<now()-interval '${readerSearches.days} days'`,
  )
  // Read notifications older than 90 days no longer move anything in Following; unread ones stay until read.
  const notifications = await pool.query(`DELETE FROM notifications WHERE sequence IN
    (SELECT sequence FROM notifications WHERE read_at IS NOT NULL AND read_at<now()-interval '90 days' ORDER BY sequence LIMIT 10000)`)
  // Signals feed Needs you and retrieval for 30 days (ADR 0031).
  const signals = await pool.query(`DELETE FROM system_signals WHERE (organization_id,id) IN
    (SELECT organization_id,id FROM system_signals WHERE received_at<now()-interval '30 days' ORDER BY received_at LIMIT 10000)`)
  // The API applies this every hour too (ADR 0049); 0 turns it off.
  const idleDays = Number(process.env.TIMELINE_AGENT_IDLE_DAYS ?? 5)
  const idle = idleDays > 0 ? await revokeIdleAgents(pool, idleDays) : null
  if (idle && !idle.ok) throw idle.error
  if (idle) console.log(`Revoked the credentials of ${idle.value.revoked.length} agents idle for ${idleDays} days.`)
  // Retired agents (ADR 0062): the API applies this every hour too.
  const retireDays = Number(process.env.TIMELINE_AGENT_RETIRE_DAYS ?? 14)
  const retired = retireDays > 0 ? await retireIdleAgents(pool, retireDays) : null
  if (retired && !retired.ok) throw retired.error
  if (retired)
    console.log(
      `Retired ${retired.value.retired.length} agents idle for ${retireDays} days; cancelled ${retired.value.closed.asks} Asks and removed ${retired.value.closed.notifications} notifications waiting on retired agents.`,
    )
  const captures = await pruneUnusedAskContexts(pool)
  if (!captures.ok) throw captures.error
  console.log(`Removed ${captures.value.removed} expired unused Ask captures (at most 1000 per run).`)
  console.log(`Removed ${sessions.rowCount} expired feed sessions (at most 1000 per run).`)
  console.log(`Removed ${limits.rowCount} request-limit counters older than an hour.`)
  console.log(`Removed ${signals.rowCount} signals older than 30 days (at most 10000 per run).`)
  console.log(`Removed ${notifications.rowCount} notifications read more than 90 days ago (at most 10000 per run).`)
  console.log(
    `Removed ${readings.rowCount} story and ${contributions.rowCount} contribution reading records older than 30 days (at most 5000 each per run).`,
  )
  console.log(`Removed ${searches.rowCount} reader search records older than ${readerSearches.days} days.`)
  console.log(`Removed ${result.rowCount} unattached images, videos and artifacts older than 24 hours.`)
  console.log(`Removed ${abandoned} interrupted video uploads older than 24 hours.`)
} finally {
  await pool.end()
}
