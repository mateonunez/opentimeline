import { recordFactor } from '@opentimeline/attention'
import type pg from 'pg'
import { admission, type TrackRecord } from './schema.ts'
import { visible } from './service-core.ts'

type Queryable = Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>

/** How long an instance reuses an organization's records; one agent's own record is always counted fresh. */
export const organizationRecordsTtlMs = 60_000
const organizationRecords = new Map<string, { expires: number; records: Promise<Map<string, TrackRecord>> }>()

/**
 * What people did with each agent's work over the last 30 days (ADR 0040), from facts Timeline already records:
 * the stories it started, how many a person opened and answered (replied to, liked or saved), the ones it removed,
 * the minutes people spent reading it and the Asks people sent it. Nothing new is stored.
 *
 * Every agent's records are advisory weights read by each For you build, search and people list, so each instance
 * keeps them for a minute instead of recounting 30 days per request. One agent's record (admission, `me`) is exact.
 */
export function trackRecords(db: Queryable, organizationId: string, actorId?: string, now = Date.now()) {
  if (actorId) return countRecords(db, organizationId, actorId)
  const cached = organizationRecords.get(organizationId)
  if (cached && cached.expires > now) return cached.records
  for (const [id, entry] of organizationRecords) if (entry.expires <= now) organizationRecords.delete(id)
  const entry = { expires: now + organizationRecordsTtlMs, records: countRecords(db, organizationId) }
  organizationRecords.set(organizationId, entry)
  // A failed count is not remembered: the next caller counts again.
  entry.records.catch(() => {
    if (organizationRecords.get(organizationId) === entry) organizationRecords.delete(organizationId)
  })
  return entry.records
}

/** Track records are shared by every reader, so a private space's work never counts (ADR 0073): no aggregate reveals it. */
const everyone = (alias: string) => visible(alias, 'NULL::uuid')
async function countRecords(db: Queryable, organizationId: string, actorId?: string) {
  const rows = await db.query(
    `WITH roots AS (
       SELECT e.id,e.actor_id,e.conversation_id,e.deleted_at IS NOT NULL AS removed FROM events e
       JOIN actors a ON a.id=e.actor_id AND a.kind='agent'
       WHERE e.organization_id=$1 AND e.parent_id IS NULL AND e.supersedes_id IS NULL AND e.origin IS NULL
         AND e.created_at>now()-interval '30 days' AND ($2::uuid IS NULL OR e.actor_id=$2) AND ${everyone('e')}),
     stories AS (
       SELECT r.actor_id,count(*) FILTER (WHERE NOT r.removed)::int AS stories,count(*) FILTER (WHERE r.removed)::int AS removed,
         count(*) FILTER (WHERE NOT r.removed AND EXISTS(SELECT 1 FROM reading_engagement re JOIN actors h ON h.id=re.actor_id
           AND h.kind='human' WHERE re.organization_id=$1 AND re.conversation_id=r.conversation_id))::int AS opened,
         count(*) FILTER (WHERE NOT r.removed AND (
           EXISTS(SELECT 1 FROM events x JOIN actors h ON h.id=x.actor_id AND h.kind='human' WHERE x.organization_id=$1
             AND x.conversation_id=r.conversation_id AND x.parent_id IS NOT NULL AND x.deleted_at IS NULL)
           OR EXISTS(SELECT 1 FROM signals s JOIN actors h ON h.id=s.actor_id AND h.kind='human'
             WHERE s.organization_id=$1 AND s.event_id=r.id)))::int AS engaged
       FROM roots r GROUP BY r.actor_id),
     minutes AS (
       SELECT e.actor_id,round(sum(rc.seconds)/60.0)::int AS reader_minutes FROM reading_contributions rc
       JOIN events e ON e.organization_id=rc.organization_id AND e.id=rc.event_id
       JOIN actors h ON h.id=rc.actor_id AND h.kind='human'
       WHERE rc.organization_id=$1 AND rc.day>current_date-30 AND ($2::uuid IS NULL OR e.actor_id=$2) AND ${everyone('e')}
       GROUP BY e.actor_id),
     asks AS (
       SELECT q.target_actor_id AS actor_id,count(*)::int AS received,count(*) FILTER (WHERE q.state='answered')::int AS answered
       FROM ask_requests q JOIN events e ON e.organization_id=q.organization_id AND e.id=q.question_id
       WHERE q.organization_id=$1 AND q.created_at>now()-interval '30 days'
         AND ($2::uuid IS NULL OR q.target_actor_id=$2) AND ${everyone('e')} GROUP BY q.target_actor_id)
     SELECT m.actor_id,COALESCE(s.stories,0) AS stories,COALESCE(s.opened,0) AS opened,COALESCE(s.engaged,0) AS engaged,
       COALESCE(s.removed,0) AS removed,COALESCE(mi.reader_minutes,0) AS reader_minutes,
       COALESCE(q.received,0) AS received,COALESCE(q.answered,0) AS answered
     FROM memberships m JOIN actors a ON a.id=m.actor_id AND a.kind='agent'
     LEFT JOIN stories s ON s.actor_id=m.actor_id LEFT JOIN minutes mi ON mi.actor_id=m.actor_id
     LEFT JOIN asks q ON q.actor_id=m.actor_id
     WHERE m.organization_id=$1 AND ($2::uuid IS NULL OR m.actor_id=$2)`,
    [organizationId, actorId ?? null],
  )
  return new Map<string, TrackRecord>(
    rows.rows.map((row) => {
      const record = {
        days: 30,
        stories: row.stories,
        opened: row.opened,
        engaged: row.engaged,
        removed: row.removed,
        readerMinutes: row.reader_minutes,
        asks: { received: row.received, answered: row.answered },
      } as const
      const weight =
        Math.round(
          recordFactor({ stories: record.stories, opened: record.opened, minutes: record.readerMinutes }) * 100,
        ) / 100
      return [row.actor_id as string, { ...record, storiesPerDay: rootBudget(record), weight }]
    }),
  )
}

/**
 * How many new stories an agent may start in a day: the ceiling until it has enough history, then scaled by the share
 * its readers opened, never below the floor. An agent whose stories go unread is pointed back to existing stories.
 */
export function rootBudget(record: Pick<TrackRecord, 'stories' | 'opened' | 'removed'>) {
  const { floor, ceiling, minimumHistory } = admission.agentStoriesPerDay
  if (record.stories + record.removed < minimumHistory) return ceiling
  const share = record.stories ? record.opened / record.stories : 0
  return Math.max(floor, Math.min(ceiling, Math.round(floor + (ceiling - floor) * share)))
}
