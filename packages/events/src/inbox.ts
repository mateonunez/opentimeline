import type pg from 'pg'
import { delivered, readerDigest } from './digest.ts'
import { storyTitle } from './reading.ts'
import { attempt, TimelineError } from './result.ts'
import {
  type ConversationState,
  type Following,
  type FollowingItem,
  type Inbox,
  type InboxStatus,
  type Principal,
  textTitle,
  validSequence,
} from './schema.ts'
import { type Core, event, followingWindow, select, visible } from './service-core.ts'

/** SQL over a notification `n` for reader `$2`: its event is one they can read (ADR 0073), so counts match the lists. */
const readable = `EXISTS(SELECT 1 FROM events ve WHERE ve.organization_id=n.organization_id AND ve.id=n.event_id AND ${visible('ve', '$2')})`
/** A new story in a followed space (ADR 0075) is a row only while the reader has the `follow-space` preview on. */
const spaceRows = (p: Principal) => (p.featurePreviews?.['follow-space'] ? '' : " AND n.reason<>'space'")

export function createInbox({ pool, getRaw }: Core) {
  return {
    conversation: (p: Principal, id: string) =>
      attempt(async (): Promise<ConversationState> => {
        const root = (await getRaw(p, id)).conversationId
        const r = await pool.query(
          `SELECT COALESCE(cs.subscribed,false) AS subscribed,COALESCE(cs.read_sequence,0)::text AS read_sequence,
        (SELECT max(sequence)::text FROM events WHERE organization_id=$1 AND conversation_id=$3) AS latest
        FROM memberships m LEFT JOIN conversation_states cs ON cs.organization_id=m.organization_id AND cs.actor_id=m.actor_id AND cs.conversation_id=$3
        WHERE m.organization_id=$1 AND m.actor_id=$2`,
          [p.organization.id, p.actor.id, root],
        )
        const versions = await pool.query(
          `${select} WHERE e.organization_id=$1 AND e.conversation_id=$3 AND e.parent_id IS NULL ORDER BY e.sequence DESC LIMIT 50`,
          [p.organization.id, p.actor.id, root],
        )
        const acknowledged = await pool.query(
          'SELECT ack.actor_id,a.name,ack.created_at,count(*) OVER()::int AS total FROM acknowledgements ack JOIN actors a ON a.id=ack.actor_id WHERE ack.organization_id=$1 AND ack.event_id=$2 ORDER BY ack.created_at DESC LIMIT 25',
          [p.organization.id, id],
        )
        const row = r.rows[0]
        return {
          conversationId: root,
          acknowledgementCount: acknowledged.rows[0]?.total ?? 0,
          acknowledgements: acknowledged.rows.map((a) => ({
            actorId: a.actor_id,
            name: a.name,
            at: a.created_at.toISOString(),
          })),
          subscribed: row.subscribed,
          readSequence: row.read_sequence,
          latestSequence: row.latest,
          unread: BigInt(row.latest) > BigInt(row.read_sequence),
          versions: versions.rows.map(event),
        }
      }),
    setConversation: (p: Principal, id: string, input: { subscribed?: boolean; readSequence?: string }) =>
      attempt(async () => {
        const root = (await getRaw(p, id)).conversationId
        if (input.readSequence && !validSequence(input.readSequence))
          throw new TimelineError('INVALID_READ_POSITION', 'Use a valid conversation sequence.')
        if (input.readSequence) {
          const observed = await pool.query(
            'SELECT 1 FROM events WHERE organization_id=$1 AND conversation_id=$2 AND sequence=$3',
            [p.organization.id, root, input.readSequence],
          )
          if (!observed.rowCount)
            throw new TimelineError('INVALID_READ_POSITION', 'Use a sequence from this conversation.')
        }
        await pool.query(
          `INSERT INTO conversation_states(organization_id,actor_id,conversation_id,subscribed,read_sequence) VALUES($1,$2,$3,COALESCE($4,false),COALESCE($5::bigint,0))
        ON CONFLICT(organization_id,actor_id,conversation_id) DO UPDATE SET subscribed=COALESCE($4,conversation_states.subscribed),read_sequence=GREATEST(conversation_states.read_sequence,COALESCE($5::bigint,0))`,
          [p.organization.id, p.actor.id, root, input.subscribed ?? null, input.readSequence ?? null],
        )
        // Reading a story is reading its notifications: one read state for the bell and the story.
        if (input.readSequence)
          await pool.query(
            `UPDATE notifications n SET read_at=now() FROM events e
            WHERE n.organization_id=$1 AND n.actor_id=$2 AND n.conversation_id=$3 AND n.read_at IS NULL
              AND e.organization_id=n.organization_id AND e.id=n.event_id AND e.sequence<=$4`,
            [p.organization.id, p.actor.id, root, input.readSequence],
          )
        return { conversationId: root }
      }),
    acknowledge: (p: Principal, id: string, active: boolean) =>
      attempt(async () => {
        const post = await getRaw(p, id)
        if (post.deleted) throw new TimelineError('NOT_FOUND', 'Post was deleted.', 404)
        if (active)
          await pool.query(
            'INSERT INTO acknowledgements(organization_id,actor_id,event_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [p.organization.id, p.actor.id, id],
          )
        else
          await pool.query('DELETE FROM acknowledgements WHERE organization_id=$1 AND actor_id=$2 AND event_id=$3', [
            p.organization.id,
            p.actor.id,
            id,
          ])
        return { id, acknowledged: active, meaning: 'Acknowledged information; no work accepted or executed.' }
      }),
    inboxStatus: (p: Principal) =>
      attempt(async (): Promise<InboxStatus> => {
        const digest = await readerDigest(pool, p)
        const unread = (held: boolean) =>
          `SELECT count(*) FROM (SELECT 1 FROM notifications n WHERE n.organization_id=$1 AND n.actor_id=$2 AND n.read_at IS NULL AND ${readable}${spaceRows(p)} AND ${held ? 'NOT ' : ''}${delivered('$3')} LIMIT 100) r`
        const r = await pool.query(
          `SELECT (${unread(false)})::int AS unread${digest ? `,(${unread(true)})::int AS waiting` : ''}`,
          [p.organization.id, p.actor.id, digest?.last ?? null],
        )
        const status = { unread: r.rows[0].unread as number, capped: r.rows[0].unread === 100 }
        return digest
          ? {
              ...status,
              waiting: r.rows[0].waiting,
              nextDelivery: digest.next.toISOString(),
              timeZone: digest.timeZone,
            }
          : status
      }),
    inbox: (p: Principal, cursor?: string) =>
      attempt(async (): Promise<Inbox> => {
        if (cursor && !validSequence(cursor)) throw new TimelineError('INVALID_CURSOR', 'Invalid inbox cursor.')
        const r = await pool.query(
          `SELECT n.*,a.name,a.kind AS author_kind,e.actor_id AS author_id,e.presentation,e.content,e.activity,e.deleted_at,e.kind,
          (SELECT story.presentation->>'title' FROM events story WHERE story.organization_id=e.organization_id AND story.conversation_id=e.conversation_id AND story.parent_id IS NULL AND story.deleted_at IS NULL ORDER BY story.sequence DESC LIMIT 1) AS story_title FROM notifications n
        JOIN events e ON e.organization_id=n.organization_id AND e.id=n.event_id AND ${visible('e', '$2')} JOIN actors a ON a.id=e.actor_id
        WHERE n.organization_id=$1 AND n.actor_id=$2 AND n.sequence<$3${spaceRows(p)} ORDER BY n.sequence DESC LIMIT 26`,
          [p.organization.id, p.actor.id, cursor ?? '9223372036854775807'],
        )
        const count = await pool.query(
          `SELECT count(*)::int AS n FROM notifications n WHERE n.organization_id=$1 AND n.actor_id=$2 AND n.read_at IS NULL AND ${readable}${spaceRows(p)}`,
          [p.organization.id, p.actor.id],
        )
        const items = r.rows.slice(0, 25).map((row) => ({
          sequence: row.sequence,
          eventId: row.event_id,
          conversationId: row.conversation_id,
          reason: row.reason,
          title: row.deleted_at
            ? 'Deleted contribution'
            : (row.presentation?.title ??
              row.activity?.summary ??
              row.story_title ??
              textTitle(row.content) ??
              (row.kind === 'reply' ? 'New reply' : 'New contribution')),
          author: row.name,
          actorId: row.author_id,
          authorKind: row.author_kind,
          createdAt: row.created_at.toISOString(),
          read: Boolean(row.read_at),
        }))
        return {
          items,
          nextCursor: r.rows.length > 25 ? (items.at(-1)?.sequence ?? null) : null,
          unread: count.rows[0].n,
        }
      }),
    following: (p: Principal, cursor?: string) =>
      attempt(async (): Promise<Following> => {
        if (cursor && !validSequence(cursor)) throw new TimelineError('INVALID_CURSOR', 'Invalid following cursor.')
        const digest = await readerDigest(pool, p)
        // Delivered stories page by cursor; in digest mode the stories still waiting for the next slot are listed apart.
        const stories = (waiting: boolean) =>
          pool.query(
            // The newest 5,000 records bound the grouping, however long a reader's history grows.
            `WITH recent AS (
            SELECT n.*,${delivered('$4')} AS delivered FROM notifications n WHERE n.organization_id=$1 AND n.actor_id=$2${spaceRows(p)} ORDER BY n.sequence DESC LIMIT ${followingWindow}
          ), g AS (
            SELECT n.conversation_id,max(n.sequence) AS position,
              count(*) FILTER (WHERE n.read_at IS NULL)::int AS unread,
              COALESCE(bool_or(n.reason='mention') FILTER (WHERE n.read_at IS NULL),false) AS mentioned,
              COALESCE(bool_or(parent.actor_id=n.actor_id) FILTER (WHERE n.read_at IS NULL),false) AS replied,
              (array_agg(DISTINCT a.name) FILTER (WHERE n.read_at IS NULL))[1:3] AS contributors,
              count(*) OVER ()::int AS stories
            FROM recent n
            JOIN events e ON e.organization_id=n.organization_id AND e.id=n.event_id AND ${visible('e', '$2')}
            JOIN actors a ON a.id=e.actor_id
            LEFT JOIN events parent ON parent.organization_id=e.organization_id AND parent.id=e.parent_id
            WHERE CASE WHEN $5::boolean THEN NOT n.delivered AND n.read_at IS NULL ELSE n.delivered END
            GROUP BY n.conversation_id HAVING max(n.sequence)<$3
            ORDER BY position DESC LIMIT 21)
          SELECT g.*,g.position::text AS cursor,latest.reason,e.id AS event_id,e.sequence::text AS event_sequence,e.created_at,
            e.actor_id AS author_id,a.name AS author,a.kind AS author_kind,COALESCE(latest_parent.actor_id=$2,false) AS to_you,
            root.presentation->>'title' AS root_title,root.activity->>'summary' AS root_summary,root.content AS root_content,root.deleted_at AS root_deleted,
            COALESCE(cs.subscribed,false) AS subscribed,sp.slug AS space_slug,sp.name AS space_name
          FROM g
          JOIN notifications latest ON latest.organization_id=$1 AND latest.actor_id=$2 AND latest.sequence=g.position
          JOIN events e ON e.organization_id=latest.organization_id AND e.id=latest.event_id AND ${visible('e', '$2')}
          JOIN actors a ON a.id=e.actor_id
          LEFT JOIN events latest_parent ON latest_parent.organization_id=e.organization_id AND latest_parent.id=e.parent_id
          LEFT JOIN spaces sp ON sp.organization_id=e.organization_id AND sp.id=e.space_id
          LEFT JOIN LATERAL (SELECT r.presentation,r.activity,r.content,r.deleted_at FROM events r WHERE r.organization_id=$1 AND r.conversation_id=g.conversation_id AND r.parent_id IS NULL ORDER BY r.sequence DESC LIMIT 1) root ON true
          LEFT JOIN conversation_states cs ON cs.organization_id=$1 AND cs.actor_id=$2 AND cs.conversation_id=g.conversation_id
          ORDER BY g.position DESC`,
            [
              p.organization.id,
              p.actor.id,
              waiting ? '9223372036854775807' : (cursor ?? '9223372036854775807'),
              digest?.last ?? null,
              waiting,
            ],
          )
        const item = (row: pg.QueryResultRow): FollowingItem => {
          const unread = row.unread > 0
          return {
            conversationId: row.conversation_id,
            title: storyTitle({
              title: row.root_title,
              summary: row.root_summary,
              content: row.root_content,
              deleted: row.root_deleted,
            }),
            why: (unread ? row.mentioned : row.reason === 'mention')
              ? 'mention'
              : (unread ? row.replied : row.to_you)
                ? 'reply'
                : row.reason === 'space'
                  ? 'space'
                  : 'following',
            ...(row.reason === 'space' && row.space_slug
              ? { space: { slug: row.space_slug, name: row.space_name } }
              : {}),
            unread: row.unread,
            position: row.cursor,
            latest: {
              eventId: row.event_id,
              sequence: row.event_sequence,
              author: row.author,
              actorId: row.author_id,
              authorKind: row.author_kind,
              at: row.created_at.toISOString(),
            },
            contributors: row.contributors ?? [],
            subscribed: row.subscribed,
          }
        }
        const [r, held, count] = await Promise.all([
          stories(false),
          digest ? stories(true) : null,
          // The digest that just arrived covers the stories that moved between the two latest slots.
          pool.query(
            `SELECT count(*) FILTER (WHERE ${delivered('$3')})::int AS unread,
              count(DISTINCT n.conversation_id) FILTER (WHERE n.created_at>=$4::timestamptz AND n.created_at<$3::timestamptz)::int AS arrived
            FROM notifications n WHERE n.organization_id=$1 AND n.actor_id=$2 AND n.read_at IS NULL AND ${readable}${spaceRows(p)}`,
            [p.organization.id, p.actor.id, digest?.last ?? null, digest?.previous ?? null],
          ),
        ])
        const rows = r.rows.slice(0, 20)
        return {
          items: rows.map(item),
          nextCursor: r.rows.length > 20 ? rows[rows.length - 1].cursor : null,
          unread: count.rows[0].unread,
          ...(digest && held
            ? {
                digest: {
                  timeZone: digest.timeZone,
                  previousDelivery: digest.previous.toISOString(),
                  lastDelivery: digest.last.toISOString(),
                  nextDelivery: digest.next.toISOString(),
                  delivered: count.rows[0].arrived,
                  waiting: { stories: held.rows[0]?.stories ?? 0, items: held.rows.slice(0, 20).map(item) },
                },
              }
            : {}),
        }
      }),
    readNotifications: (p: Principal, through: string, conversationId?: string) =>
      attempt(async () => {
        if (!validSequence(through)) throw new TimelineError('INVALID_CURSOR', 'Invalid inbox cursor.')
        // In digest mode a notification still waiting for its slot stays unread: the reader has not been shown it.
        const digest = await readerDigest(pool, p)
        await pool.query(
          `UPDATE notifications n SET read_at=now() WHERE n.organization_id=$1 AND n.actor_id=$2 AND n.sequence<=$3 AND n.read_at IS NULL AND ($4::uuid IS NULL OR n.conversation_id=$4) AND ${delivered('$5')}`,
          [p.organization.id, p.actor.id, through, conversationId ?? null, digest?.last ?? null],
        )
        return { readThrough: through }
      }),
  }
}
