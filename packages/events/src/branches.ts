import type pg from 'pg'
import { storyTitle } from './reading.ts'
import { attempt, TimelineError } from './result.ts'
import {
  type BranchState,
  type BranchWrite,
  type ConversationChanges,
  type ConversationChangesInput,
  type FollowedBranch,
  type Principal,
  type TimelineEvent,
  validSequence,
} from './schema.ts'
import { type Core, inTimeline, visible } from './service-core.ts'

const branchLimit = 32
const descendants = `SELECT e.id,e.parent_id,e.sequence FROM events e
 WHERE e.organization_id=$1 AND e.id=$3 AND ${visible('e', '$2')}
 UNION ALL
 SELECT child.id,child.parent_id,child.sequence FROM tree t
 JOIN events child ON child.organization_id=$1 AND child.parent_id=t.id`

const unmuted = (event: string) => `NOT (viewer.preferences->'mutedActors' @> to_jsonb(${event}.actor_id::text))
  AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(viewer.preferences->'mutedTopics') topic
    WHERE lower(topic)=ANY(SELECT lower(label) FROM unnest(${event}.topics) label))`
const listed = (event: string) => `${event}.deleted_at IS NULL AND ${inTimeline(event)} AND ${unmuted(event)}`
const branchMoves = `WITH RECURSIVE follows AS (
   SELECT b.branch_id,b.read_sequence FROM branch_follows b
   JOIN events e ON e.organization_id=b.organization_id AND e.id=b.branch_id
   JOIN memberships viewer ON viewer.organization_id=$1 AND viewer.actor_id=$2 AND viewer.active
   WHERE b.organization_id=$1 AND b.actor_id=$2 AND ${listed('e')}
 ), tree AS (
   SELECT branch_id,branch_id AS id,read_sequence FROM follows
   UNION ALL
   SELECT t.branch_id,c.id,t.read_sequence FROM tree t
   JOIN events c ON c.organization_id=$1 AND c.parent_id=t.id
 ), moves AS (
   SELECT t.branch_id,e.id,e.sequence,e.created_at
   FROM tree t JOIN events e ON e.organization_id=$1 AND e.id=t.id
   JOIN memberships viewer ON viewer.organization_id=$1 AND viewer.actor_id=$2 AND viewer.active
   WHERE e.sequence>t.read_sequence AND e.actor_id<>$2 AND ${listed('e')}
 )`

export async function branchUnreadCount(pool: pg.Pool, p: Principal): Promise<number> {
  const { rows } = await pool.query<{ unread: number }>(`${branchMoves} SELECT count(*)::int AS unread FROM moves`, [
    p.organization.id,
    p.actor.id,
  ])
  return rows[0].unread
}

/** Following stays in the global visibility boundary. Exact branch reads still work in an authorized private Space. */
export async function followedBranches(pool: pg.Pool, p: Principal): Promise<FollowedBranch[]> {
  const { rows } = await pool.query(
    `${branchMoves}, ranked AS (
       SELECT *, count(*) OVER(PARTITION BY branch_id)::int AS unread,
         row_number() OVER(PARTITION BY branch_id ORDER BY sequence DESC) AS position
       FROM moves
     )
     SELECT e.id,e.presentation->>'title' AS title,e.activity->>'summary' AS summary,e.content,
       b.read_sequence::text,COALESCE(m.unread,0) AS unread,m.id AS latest_id,m.sequence::text AS latest_sequence,m.created_at
     FROM follows b JOIN events e ON e.organization_id=$1 AND e.id=b.branch_id
     LEFT JOIN ranked m ON m.branch_id=e.id AND m.position=1
     ORDER BY m.sequence DESC NULLS LAST,e.sequence DESC`,
    [p.organization.id, p.actor.id],
  )
  return rows.map((row) => ({
    branchId: row.id,
    title: storyTitle({ title: row.title, summary: row.summary, content: row.content }),
    readSequence: row.read_sequence,
    unread: row.unread,
    ...(row.latest_id && {
      latest: { eventId: row.latest_id, sequence: row.latest_sequence, at: row.created_at.toISOString() },
    }),
  }))
}

export function createBranches({ pool, transaction, getRaw, getManyRaw }: Core) {
  async function anchorFor(p: Principal, id: string) {
    const event = await getRaw(p, id)
    if (!event.parentId) throw new TimelineError('NOT_A_BRANCH', 'Choose a reply to open its branch.')
    return event
  }
  async function savedState(p: Principal, event: TimelineEvent): Promise<BranchState> {
    const state = await pool.query<{ read_sequence: string }>(
      'SELECT read_sequence::text FROM branch_follows WHERE organization_id=$1 AND actor_id=$2 AND branch_id=$3',
      [p.organization.id, p.actor.id, event.id],
    )
    return {
      branchId: event.id,
      subscribed: Boolean(state.rowCount),
      readSequence: state.rows[0]?.read_sequence ?? event.sequence,
    }
  }
  return {
    branch: (p: Principal, id: string) => attempt(async () => savedState(p, await anchorFor(p, id))),
    setBranch: (p: Principal, id: string, input: BranchWrite) =>
      attempt(async (): Promise<BranchState> => {
        const anchor = await anchorFor(p, id)
        if (input.subscribed === false && input.readSequence !== undefined)
          throw new TimelineError('INVALID_BRANCH_UPDATE', 'Unfollow or advance a branch in separate actions.')
        if (input.replaceHidden && input.subscribed !== true)
          throw new TimelineError('INVALID_BRANCH_UPDATE', 'Replace a hidden follow only when following a reply.')
        const keys = [p.organization.id, p.actor.id, anchor.id]
        return transaction(async (db) => {
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
            `branch-follows:${keys[0]}:${keys[1]}`,
          ])
          if (input.subscribed === false) {
            await db.query('DELETE FROM branch_follows WHERE organization_id=$1 AND actor_id=$2 AND branch_id=$3', keys)
            return { branchId: anchor.id, subscribed: false, readSequence: anchor.sequence }
          }
          if (input.subscribed === true) {
            // Share the rows that deletion and privacy changes lock before dropping follows.
            const space =
              anchor.space &&
              (
                await db.query(
                  "SELECT 1 FROM spaces WHERE organization_id=$1 AND id=$2 AND visibility='open' FOR SHARE",
                  [keys[0], anchor.space.id],
                )
              ).rowCount
            const live = await db.query(
              `SELECT 1 FROM events e JOIN memberships viewer ON viewer.organization_id=$1 AND viewer.actor_id=$2
               WHERE e.organization_id=$1 AND e.id=$3 AND ${listed('e')} FOR KEY SHARE OF e`,
              keys,
            )
            if (!live.rowCount || (anchor.space && !space))
              throw new TimelineError(
                'BRANCH_FOLLOW_UNAVAILABLE',
                'Follow a live, unmuted reply that can appear in Following.',
                409,
              )
          }
          const existing = await db.query<{ read_sequence: string }>(
            'SELECT read_sequence::text FROM branch_follows WHERE organization_id=$1 AND actor_id=$2 AND branch_id=$3',
            keys,
          )
          if (!existing.rowCount) {
            if (input.subscribed !== true)
              throw new TimelineError('BRANCH_NOT_FOLLOWED', 'Follow this branch before marking its updates read.', 409)
            const count = await db.query(
              'SELECT count(*)::int AS n FROM branch_follows WHERE organization_id=$1 AND actor_id=$2',
              keys.slice(0, 2),
            )
            if (count.rows[0].n >= branchLimit) {
              // Keep hidden follows during ordinary reads. A new follow at capacity can replace an unavailable one.
              const oldestHidden = `SELECT e.id FROM branch_follows b JOIN events e ON e.organization_id=$1 AND e.id=b.branch_id
                 JOIN memberships viewer ON viewer.organization_id=$1 AND viewer.actor_id=$2
                 WHERE b.organization_id=$1 AND b.actor_id=$2 AND NOT (${listed('e')})
                 ORDER BY e.sequence LIMIT 1`
              const hidden = await db.query(
                input.replaceHidden
                  ? `DELETE FROM branch_follows WHERE organization_id=$1 AND actor_id=$2 AND branch_id=(${oldestHidden})`
                  : oldestHidden,
                keys.slice(0, 2),
              )
              if (!hidden.rowCount)
                throw new TimelineError(
                  'BRANCH_FOLLOW_LIMIT',
                  `You can follow up to ${branchLimit} branches. Unfollow one in Following first.`,
                  409,
                )
              if (!input.replaceHidden)
                throw new TimelineError(
                  'BRANCH_REPLACEMENT_AVAILABLE',
                  'Replace a hidden follow or unfollow a branch to make room.',
                  409,
                )
            }
          }
          if (input.readSequence !== undefined) {
            if (!validSequence(input.readSequence))
              throw new TimelineError('INVALID_READ_POSITION', 'Use a valid branch sequence.')
            const observed = await db.query(
              `WITH RECURSIVE tree AS (${descendants}) SELECT 1 FROM tree t
             JOIN events e ON e.organization_id=$1 AND e.id=t.id AND ${visible('e', '$2')} WHERE t.sequence=$4 LIMIT 1`,
              [...keys, input.readSequence],
            )
            if (!observed.rowCount)
              throw new TimelineError('INVALID_READ_POSITION', 'Use a publication sequence from this branch.')
          }
          const checkpoint = [...keys, input.readSequence ?? anchor.sequence]
          const saved = existing.rowCount
            ? await db.query<{ read_sequence: string }>(
                `UPDATE branch_follows SET read_sequence=GREATEST(read_sequence,$4)
                 WHERE organization_id=$1 AND actor_id=$2 AND branch_id=$3 RETURNING read_sequence::text`,
                checkpoint,
              )
            : await db.query<{ read_sequence: string }>(
                `INSERT INTO branch_follows(organization_id,actor_id,branch_id,read_sequence) VALUES($1,$2,$3,$4)
                 RETURNING read_sequence::text`,
                checkpoint,
              )
          if (!saved.rowCount)
            throw new TimelineError('BRANCH_NOT_FOLLOWED', 'Follow this branch before marking its updates read.', 409)
          return { branchId: anchor.id, subscribed: true, readSequence: saved.rows[0].read_sequence }
        })
      }),
    branchChanges: (p: Principal, id: string, query: ConversationChangesInput) =>
      attempt(async (): Promise<ConversationChanges> => {
        for (const value of [query.since, query.snapshot, query.cursor]) {
          if (value !== undefined && !validSequence(value))
            throw new TimelineError('INVALID_CURSOR', 'Use publication sequences from this branch.')
        }
        if (query.cursor !== undefined && (query.since === undefined || query.snapshot === undefined))
          throw new TimelineError('INVALID_CURSOR', 'Continue with the original since, snapshot and cursor.')
        const anchor = await anchorFor(p, id)
        const keys = [p.organization.id, p.actor.id, anchor.id]
        const boundaries = [
          ...new Set([query.since, query.snapshot, query.cursor].filter((value) => value !== undefined)),
        ]
        const window = await pool.query<{
          latest: string | null
          valid: number
          saved: string | null
          story_root_id: string
        }>(
          `WITH RECURSIVE tree AS (${descendants})
           SELECT max(sequence)::text AS latest,count(*) FILTER(WHERE sequence=ANY($4::bigint[]))::int AS valid,
           (SELECT read_sequence::text FROM branch_follows WHERE organization_id=$1 AND actor_id=$2 AND branch_id=$3) AS saved,
           (SELECT s.id FROM events s WHERE s.organization_id=$1 AND s.conversation_id=$5 AND s.parent_id IS NULL
              AND ${visible('s', '$2')} ORDER BY s.sequence DESC LIMIT 1) AS story_root_id
           FROM tree`,
          [...keys, boundaries, anchor.conversationId],
        )
        const { latest, valid, saved, story_root_id } = window.rows[0]
        if (latest === null) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
        const since = query.since ?? saved ?? anchor.sequence
        const snapshot = query.snapshot ?? latest
        const cursor = query.cursor ?? since
        if (
          valid !== boundaries.length ||
          BigInt(since) > BigInt(snapshot) ||
          BigInt(cursor) < BigInt(since) ||
          BigInt(cursor) > BigInt(snapshot)
        )
          throw new TimelineError('INVALID_CURSOR', 'Use a reading window from this branch.')
        const limit = query.limit ?? 10
        const { rows } = await pool.query<{ id: string; parent_id: string; sequence: string }>(
          `WITH RECURSIVE tree AS (${descendants})
           SELECT t.id,t.parent_id,t.sequence::text FROM tree t
           JOIN events e ON e.organization_id=$1 AND e.id=t.id AND ${visible('e', '$2')}
           WHERE t.sequence>$4 AND t.sequence<=$5 ORDER BY t.sequence LIMIT $6`,
          [...keys, cursor, snapshot, limit + 1],
        )
        const page = rows.slice(0, limit)
        const contextIds = [...new Set(page.map(({ parent_id }) => parent_id).filter((parent) => parent !== anchor.id))]
        const events = new Map(
          (await getManyRaw(p, [...new Set([...page.map(({ id }) => id), ...contextIds])])).map((e) => [e.id, e]),
        )
        return {
          conversationId: anchor.conversationId,
          branchId: anchor.id,
          storyRootId: story_root_id ?? anchor.conversationId,
          root: anchor,
          since,
          snapshot,
          basis: query.since !== undefined ? 'explicit' : saved ? 'saved-read-position' : 'beginning',
          items: page.flatMap(({ id }) => events.get(id) ?? []),
          context: contextIds.flatMap((id) => events.get(id) ?? []),
          nextCursor: rows.length > limit ? page.at(-1)!.sequence : null,
        }
      }),
  }
}
