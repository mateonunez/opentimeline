import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import {
  type CardActivity,
  type CardSurface,
  type Principal,
  type Reading,
  type ReadingEngagement,
  type RecentSearch,
  readerSearches,
} from './schema.ts'
import { visible } from './service-core.ts'

type Transaction = <T>(fn: (db: pg.PoolClient) => Promise<T>) => Promise<T>
/** A reader's own reading facts: private to that reader's For you, kept for the interest window. */
export function createEngagement(transaction: Transaction) {
  return {
    recordReading: (p: Principal, id: string, reading: Reading) =>
      attempt(() => transaction((db) => record(db, p, id, reading))),
    recordCardActivity: (p: Principal, activity: CardActivity) =>
      attempt(() => transaction((db) => recordCards(db, p, activity))),
    /** What this reader searched for within the window (ADR 0080), newest first; only ever their own. */
    recentSearches: (p: Principal) =>
      attempt(() =>
        transaction(async (db) => ({
          items: (
            await db.query(
              `SELECT query,searched_at AS "searchedAt" FROM reader_searches WHERE organization_id=$1 AND actor_id=$2
               AND searched_at>now()-interval '${readerSearches.days} days' ORDER BY searched_at DESC LIMIT ${readerSearches.limit}`,
              [p.organization.id, p.actor.id],
            )
          ).rows as RecentSearch[],
        })),
      ),
    clearRecentSearches: (p: Principal) =>
      attempt(() =>
        transaction(async (db) => ({
          cleared: (
            await db.query('DELETE FROM reader_searches WHERE organization_id=$1 AND actor_id=$2', [
              p.organization.id,
              p.actor.id,
            ])
          ).rowCount,
        })),
      ),
  }
}
/** Adds a reader's Continue reading counts to the organization's daily totals, unless that reader turned reading off. */
async function recordCards(db: pg.PoolClient, p: Principal, a: CardActivity) {
  const enabled = await db.query(
    `SELECT COALESCE((preferences->>'readingSignals')::boolean,true) AS enabled FROM memberships
     WHERE organization_id=$1 AND actor_id=$2 AND active FOR SHARE`,
    [p.organization.id, p.actor.id],
  )
  if (!enabled.rows[0]?.enabled) return { recorded: false }
  if (a.shown + a.expanded + a.collapsed + a.opened)
    await db.query(
      `INSERT INTO card_stats(organization_id,day,surface,shown,expanded,collapsed,opened)
       VALUES($1,(now() AT TIME ZONE 'UTC')::date,$2,$3,$4,$5,$6) ON CONFLICT(organization_id,day,surface) DO UPDATE SET
       shown=card_stats.shown+excluded.shown,expanded=card_stats.expanded+excluded.expanded,
       collapsed=card_stats.collapsed+excluded.collapsed,opened=card_stats.opened+excluded.opened`,
      [p.organization.id, a.surface, a.shown, a.expanded, a.collapsed, a.opened],
    )
  return { recorded: true }
}
export type CardTotals = Record<CardSurface, Omit<CardActivity, 'surface'>>
/** An organization's Continue reading totals per surface over the last `days` days, for `pnpm feed:report`. */
export async function cardTelemetry(pool: pg.Pool, organizationId: string, days = 7): Promise<Partial<CardTotals>> {
  const rows = await pool.query(
    `SELECT surface,sum(shown)::int AS shown,sum(expanded)::int AS expanded,sum(collapsed)::int AS collapsed,
     sum(opened)::int AS opened FROM card_stats WHERE organization_id=$1 AND day>(now() AT TIME ZONE 'UTC')::date-$2::int
     GROUP BY surface ORDER BY surface`,
    [organizationId, days],
  )
  return Object.fromEntries(rows.rows.map(({ surface, ...totals }) => [surface, totals]))
}
async function record(db: pg.PoolClient, p: Principal, id: string, reading: Reading): Promise<ReadingEngagement> {
  // Any visible contribution identifies its story; a foreign or deleted one is not found. The shared lock on the
  // membership makes a concurrent "reading off" wait for this report, then delete what it stored.
  const found = await db.query(
    `SELECT e.conversation_id,(SELECT max(x.sequence) FROM events x WHERE x.organization_id=$1 AND x.conversation_id=e.conversation_id)::text AS latest,
           COALESCE((m.preferences->>'readingSignals')::boolean,true) AS enabled
           FROM events e JOIN memberships m ON m.organization_id=e.organization_id AND m.actor_id=$2 AND m.active
           WHERE e.organization_id=$1 AND e.id=$3 AND e.deleted_at IS NULL AND ${visible('e', '$2')} FOR SHARE OF m`,
    [p.organization.id, p.actor.id, id],
  )
  if (!found.rowCount) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
  const { conversation_id: conversationId, latest, enabled } = found.rows[0]
  if (!enabled) return { conversationId, recorded: false }
  const deepest = reading.deepestSequence ?? '0'
  const rows = await db.query(
    `INSERT INTO reading_engagement(organization_id,actor_id,conversation_id,day,opens,dwell_seconds,deepest_sequence)
           VALUES($1,$2,$3,(now() AT TIME ZONE 'UTC')::date,$4,$5,LEAST($6::bigint,$7::bigint))
           ON CONFLICT(organization_id,actor_id,conversation_id,day) DO UPDATE SET
           opens=LEAST(1000,reading_engagement.opens+excluded.opens),
           dwell_seconds=LEAST(3600,reading_engagement.dwell_seconds+excluded.dwell_seconds),
           deepest_sequence=GREATEST(reading_engagement.deepest_sequence,excluded.deepest_sequence),updated_at=now()
           RETURNING to_char(day,'YYYY-MM-DD') AS day,opens,dwell_seconds,deepest_sequence::text`,
    [p.organization.id, p.actor.id, conversationId, reading.opened ? 1 : 0, reading.dwellSeconds, deepest, latest],
  )
  // Only other people's live contributions in this story earn reading time; unknown sequences are ignored.
  const credited = reading.contributions?.length
    ? await db.query(
        `INSERT INTO reading_contributions(organization_id,actor_id,event_id,day,seconds)
               SELECT $1,$2,e.id,(now() AT TIME ZONE 'UTC')::date,r.seconds
               FROM (SELECT sequence,LEAST(600,sum(seconds))::int AS seconds FROM unnest($4::bigint[],$5::int[]) u(sequence,seconds)
                GROUP BY sequence) r
               JOIN events e ON e.organization_id=$1 AND e.conversation_id=$3 AND e.sequence=r.sequence
               WHERE e.deleted_at IS NULL AND e.actor_id<>$2
               ON CONFLICT(organization_id,actor_id,event_id,day) DO UPDATE SET
               seconds=LEAST(3600,reading_contributions.seconds+excluded.seconds),updated_at=now()`,
        [
          p.organization.id,
          p.actor.id,
          conversationId,
          reading.contributions.map((c) => c.sequence),
          reading.contributions.map((c) => c.seconds),
        ],
      )
    : { rowCount: 0 }
  const row = rows.rows[0]
  return {
    conversationId,
    recorded: true,
    day: row.day,
    opens: row.opens,
    dwellSeconds: row.dwell_seconds,
    deepestSequence: row.deepest_sequence,
    contributions: credited.rowCount ?? 0,
  }
}
