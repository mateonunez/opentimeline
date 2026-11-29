import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import {
  immersivePolicy,
  attentionPolicy as policy,
  type RankedConversation,
  type RankingActivity,
  type RankingCandidate,
  type ReasonCode,
  rankConversations,
} from '@opentimeline/attention'
import type pg from 'pg'
import { attempt, TimelineError } from './result.ts'
import { immersiveEvidenceIndex, type Principal, type RankedFeed, type TimelineEvent } from './schema.ts'
import { inTimeline, visible } from './service-core.ts'
import { resolveSpace } from './spaces.ts'
import { trackRecords } from './track-record.ts'

// The eligibility seam is server-owned. Policy inputs never confer access; a private space's story exists only for
// its members (ADR 0073), so every candidate and interest passes `visible` for the joined viewer. Activity facts count
// inside candidate conversations, already visible, whose contributions all share their story's space: they skip it.
export const eligible = (
  alias: string,
  spaceChecked = false,
  scoped = false,
) => `${alias}.deleted_at IS NULL ${spaceChecked ? '' : `AND ${visible(alias, '$2')} ${scoped ? '' : `AND ${inTimeline(alias)}`}`} AND NOT (
 viewer.preferences->'mutedActors' @> to_jsonb(${alias}.actor_id::text)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(viewer.preferences->'mutedTopics') t WHERE lower(t)=ANY(SELECT lower(topic) FROM unnest(${alias}.topics) topic)))`
const root = `JOIN LATERAL (SELECT r.* FROM events r WHERE r.organization_id=$1 AND r.conversation_id=e.conversation_id
 AND r.parent_id IS NULL AND r.sequence<=$3 ORDER BY r.sequence DESC LIMIT 1) root ON true`
const utc = (column: string) => `to_char(${column} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
const fields = `root.conversation_id,root.id AS root_id,root.sequence::text AS root_sequence,root.actor_id,
 COALESCE(root.origin->>'updatedAt',${utc('root.created_at')}) AS published_at,
 COALESCE(root.provenance->'agent'->>'client',root.actor_id::text) AS publisher,
 e.id AS event_id,e.sequence::text AS sequence,root.topics`
const viewer = 'JOIN memberships viewer ON viewer.organization_id=$1 AND viewer.actor_id=$2 AND viewer.active'
const currentFeedPolicy = (version: string) => version === policy.version || version === immersivePolicy.version

// One bounded metadata read for candidate roots. The block order must match the reading edition or original card.
const immersiveFormats = `SELECT e.id,CASE WHEN edition.event_id IS NULL THEN (e.presentation->>'previewBlock')::int END AS preferred,
 ARRAY(SELECT block.value->>'type' FROM jsonb_array_elements(COALESCE(edition.content,e.content))
 WITH ORDINALITY block(value,ordinal) ORDER BY block.ordinal) AS types
 FROM events e LEFT JOIN event_reading_editions edition ON edition.organization_id=e.organization_id AND edition.event_id=e.id
 WHERE e.organization_id=$1 AND e.id=ANY($3::uuid[]) AND ${visible('e', '$2')}`
// A contribution shares its root's space, so only the root pays the visibility rule.
// Discovery has no age cutoff: freshness decay orders it and the feed keeps content while any eligible root exists.
const shared = (windowed = true, scoped = false) =>
  `e.organization_id=$1 AND e.sequence<=$3 ${windowed ? 'AND e.created_at>=$4' : ''} AND ${eligible('e', true)} AND ${eligible('root', false, scoped)}`
const boundedRoots = (
  following: boolean,
  scoped = false,
) => `SELECT ${fields},'${following ? 'followed' : 'discovery'}' AS code FROM
 (SELECT m.actor_id FROM feed_author_activity m
 WHERE m.organization_id=$1 ${
   following
     ? // People you follow, and agents you are responsible for: their stories reach you like a follow.
       `AND (EXISTS(SELECT 1 FROM follows f WHERE f.organization_id=m.organization_id AND f.target_id=m.actor_id AND f.actor_id=$2)
 OR EXISTS(SELECT 1 FROM memberships operated WHERE operated.organization_id=m.organization_id AND operated.actor_id=m.actor_id AND operated.responsible_actor_id=$2))`
     : ''
 }
 ORDER BY m.latest_sequence DESC,m.actor_id LIMIT ${policy.authorLimit}) authors
 ${viewer}
 JOIN LATERAL (SELECT * FROM events entry WHERE entry.organization_id=$1 AND entry.actor_id=authors.actor_id AND entry.parent_id IS NULL
 AND entry.deleted_at IS NULL AND entry.sequence<=$3 ${following ? 'AND entry.created_at>=$4' : ''}
 AND NOT EXISTS(SELECT 1 FROM events next WHERE next.organization_id=$1 AND next.supersedes_id=entry.id AND next.sequence<=$3)
 AND ${eligible('entry', false, scoped)}
 ORDER BY entry.sequence DESC LIMIT ${policy.perAuthorLimit}) e ON true
 ${root} WHERE ${shared(following, scoped)} ORDER BY e.sequence DESC LIMIT ${policy.candidateLimit}`
// An Ask answer or subscribed update leads for a bounded time; afterwards discovery recalls its story like any other.
const personalWindow = (alias: string) => `${alias}.created_at>=now()-interval '${policy.personal.hours} hours'`
const sources = (scoped = false) => [
  `SELECT ${fields},'direct_question' AS code FROM events e ${root} ${viewer}
 LEFT JOIN conversation_states cs ON cs.organization_id=$1 AND cs.actor_id=$2 AND cs.conversation_id=e.conversation_id
 WHERE ${shared(true, scoped)} AND e.kind='question' AND e.mentions @> ARRAY[$2::uuid] AND e.actor_id<>$2
 AND e.sequence>COALESCE(cs.read_sequence,0)
 AND NOT EXISTS(SELECT 1 FROM events next WHERE next.organization_id=$1 AND next.supersedes_id=e.id AND next.sequence<=$3)
 ORDER BY e.sequence DESC LIMIT ${policy.candidateLimit}`,
  `SELECT ${fields},'ask_answer' AS code FROM ask_requests q JOIN events e ON e.organization_id=q.organization_id AND e.id=q.reply_id ${root} ${viewer}
 LEFT JOIN conversation_states cs ON cs.organization_id=$1 AND cs.actor_id=$2 AND cs.conversation_id=e.conversation_id
 WHERE q.organization_id=$1 AND q.requester_actor_id=$2 AND q.state='answered' AND ${shared(true, scoped)}
 AND e.sequence>COALESCE(cs.read_sequence,0) AND ${personalWindow('e')} ORDER BY q.updated_at DESC LIMIT ${policy.candidateLimit}`,
  `SELECT ${fields},'subscribed' AS code FROM
 (SELECT conversation_id,read_sequence FROM conversation_states WHERE organization_id=$1 AND actor_id=$2 AND subscribed ORDER BY read_sequence DESC,conversation_id LIMIT ${policy.authorLimit}) cs
 ${viewer}
 JOIN LATERAL (SELECT * FROM events entry WHERE entry.organization_id=$1 AND entry.conversation_id=cs.conversation_id AND entry.sequence>cs.read_sequence
 AND entry.sequence<=$3 AND entry.created_at>=$4 AND ${personalWindow('entry')} AND entry.actor_id<>$2 AND ${eligible('entry', false, scoped)}
 AND (entry.parent_id IS NULL OR EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=$1 AND parent.id=entry.parent_id AND parent.deleted_at IS NULL))
 ORDER BY entry.sequence DESC LIMIT 1) e ON true
 ${root} WHERE ${shared(true, scoped)} ORDER BY e.sequence DESC LIMIT ${policy.candidateLimit}`,
  boundedRoots(true, scoped),
  boundedRoots(false, scoped),
  // Explicitly useful conversations retain bounded recall even without matching topics or author slots.
  `SELECT ${fields},'discovery' AS code FROM
 conversation_states preferred ${viewer}
 JOIN LATERAL (SELECT * FROM events entry WHERE entry.organization_id=$1 AND entry.conversation_id=preferred.conversation_id
 AND entry.parent_id IS NULL AND entry.sequence<=$3 ORDER BY entry.sequence DESC LIMIT 1) e ON true
 ${root} WHERE preferred.organization_id=$1 AND preferred.actor_id=$2 AND preferred.relevance='more' AND ${shared(false, scoped)}
 ORDER BY preferred.relevance_updated_at DESC,preferred.conversation_id LIMIT ${policy.candidateLimit}`,
  // Conversations other people keep replying to enter discovery through their latest reply, whatever the root's age.
  `SELECT ${fields},'discovery' AS code FROM
 (SELECT entry.conversation_id,max(entry.sequence) AS latest FROM events entry ${viewer}
 WHERE entry.organization_id=$1 AND entry.parent_id IS NOT NULL AND entry.deleted_at IS NULL AND entry.actor_id<>$2
 AND entry.sequence<=$3 AND entry.created_at>=$4 AND ${eligible('entry', false, scoped)}
 AND EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=$1 AND parent.id=entry.parent_id AND parent.deleted_at IS NULL)
 GROUP BY entry.conversation_id ORDER BY latest DESC LIMIT ${policy.candidateLimit}) active
 ${viewer}
 JOIN events e ON e.organization_id=$1 AND e.sequence=active.latest AND e.actor_id<>$2
 ${root} WHERE ${shared(true, scoped)}
 AND EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=$1 AND parent.id=e.parent_id AND parent.deleted_at IS NULL)
 ORDER BY e.sequence DESC`,
  // A person's own contribution from the last hour leads their selection, so they see it landed (agents excluded).
  `SELECT ${fields},'authored' AS code FROM events e ${root} ${viewer}
 JOIN actors self ON self.id=$2 AND self.kind='human'
 WHERE ${shared(false, scoped)} AND e.actor_id=$2 AND e.created_at>=now()-interval '${policy.authored.minutes} minutes'
 AND (e.parent_id IS NULL OR EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=$1 AND parent.id=e.parent_id AND parent.deleted_at IS NULL))
 AND NOT EXISTS(SELECT 1 FROM events next WHERE next.organization_id=$1 AND next.supersedes_id=e.id AND next.sequence<=$3)
 ORDER BY e.sequence DESC LIMIT ${policy.candidateLimit}`,
]
// Observed counts for the policy: bounded per candidate conversation, never post bodies or other readers' state.
const activityFacts = `SELECT c.id,a.replies,a.participants,a.people,a.latest_at,a.latest_sequence,r.reactions,feedback.relevance,m.media,
 ${utc(`GREATEST((SELECT max(re.updated_at) FROM reading_engagement re WHERE re.organization_id=$1 AND re.actor_id=$5 AND re.conversation_id=c.id),
  (SELECT max(own.created_at) FROM events own WHERE own.organization_id=$1 AND own.actor_id=$5 AND own.conversation_id=c.id))`)} AS visited_at,
 GREATEST((SELECT max(re.deepest_sequence) FROM reading_engagement re WHERE re.organization_id=$1 AND re.actor_id=$5 AND re.conversation_id=c.id),
  feedback.read_sequence)::text AS seen_sequence
 FROM unnest($4::uuid[]) c(id)
 JOIN memberships viewer ON viewer.organization_id=$1 AND viewer.actor_id=$5 AND viewer.active
 LEFT JOIN conversation_states feedback ON feedback.organization_id=$1 AND feedback.actor_id=$5 AND feedback.conversation_id=c.id
 CROSS JOIN LATERAL (SELECT count(*)::int AS replies,count(DISTINCT x.actor_id)::int AS participants,
  count(DISTINCT x.actor_id) FILTER (WHERE xa.kind='human')::int AS people,
  ${utc('max(x.created_at)')} AS latest_at,max(x.sequence)::text AS latest_sequence
  FROM events x JOIN actors xa ON xa.id=x.actor_id WHERE x.organization_id=$1 AND x.conversation_id=c.id AND x.parent_id IS NOT NULL AND x.deleted_at IS NULL
  AND x.sequence<=$2 AND x.created_at>=$3 AND x.actor_id<>$5 AND ${eligible('x', true)}
  AND EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=$1 AND parent.id=x.parent_id AND parent.deleted_at IS NULL)) a
 CROSS JOIN LATERAL (SELECT count(*)::int AS reactions FROM events x JOIN signals s ON s.organization_id=x.organization_id AND s.event_id=x.id
  WHERE x.organization_id=$1 AND x.conversation_id=c.id AND x.deleted_at IS NULL AND x.sequence<=$2 AND ${eligible('x', true)}
  AND (x.parent_id IS NULL OR EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=$1 AND parent.id=x.parent_id AND parent.deleted_at IS NULL))) r
 CROSS JOIN LATERAL (SELECT CASE WHEN bool_or(x.content @> '[{"type":"video"}]') THEN 'video'
  WHEN bool_or(x.content @> '[{"type":"image"}]' OR x.content @> '[{"type":"chart"}]') THEN 'visual' END AS media
  FROM events x WHERE x.organization_id=$1 AND x.conversation_id=c.id AND x.deleted_at IS NULL AND x.sequence<=$2
  AND x.actor_id<>$5 AND (x.parent_id IS NULL OR (x.created_at>=$3
   AND EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=$1 AND parent.id=x.parent_id AND parent.deleted_at IS NULL)))
  AND ${eligible('x', true)}
  AND NOT EXISTS(SELECT 1 FROM events next WHERE next.organization_id=$1 AND next.supersedes_id=x.id AND next.sequence<=$2)) m`
// Count only selections at/after the latest eligible contribution, never penalize a new change for an older capture.
const impressionFacts = `SELECT i.item->>'conversationId' AS id,count(*)::int AS impressions FROM feed_sessions fs
 CROSS JOIN LATERAL jsonb_array_elements(fs.items) WITH ORDINALITY i(item,n)
 JOIN unnest($3::uuid[],$4::bigint[]) current(id,latest) ON i.item->>'conversationId'=current.id::text
 WHERE fs.organization_id=$1 AND fs.actor_id=$2 AND i.n<=fs.served+1 AND fs.cutoff>=current.latest
 AND fs.id IN (SELECT r.id FROM feed_sessions r WHERE r.organization_id=$1 AND r.actor_id=$2
 ORDER BY r.created_at DESC,r.id DESC LIMIT ${policy.rankingSessions}) GROUP BY 1`
// Selections since the reader last opened, replied to, liked or saved in the story: retained sessions only.
const unopenedFacts = `SELECT c.id,count(fs.id)::int AS unopened FROM unnest($3::uuid[]) c(id)
 CROSS JOIN LATERAL (SELECT GREATEST(
  (SELECT max(r.updated_at) FROM reading_engagement r WHERE r.organization_id=$1 AND r.actor_id=$2 AND r.conversation_id=c.id),
  (SELECT max(x.created_at) FROM events x WHERE x.organization_id=$1 AND x.conversation_id=c.id AND x.actor_id=$2),
  (SELECT max(s.created_at) FROM signals s JOIN events x ON x.organization_id=s.organization_id AND x.id=s.event_id
   WHERE s.organization_id=$1 AND s.actor_id=$2 AND x.conversation_id=c.id)) AS at) engaged
 JOIN feed_sessions fs ON fs.organization_id=$1 AND fs.actor_id=$2 AND (engaged.at IS NULL OR fs.created_at>engaged.at)
 AND fs.id IN (SELECT r.id FROM feed_sessions r WHERE r.organization_id=$1 AND r.actor_id=$2
 ORDER BY r.created_at DESC,r.id DESC LIMIT ${policy.rankingSessions})
 CROSS JOIN LATERAL jsonb_array_elements(fs.items) WITH ORDINALITY i(item,n)
 WHERE i.item->>'conversationId'=c.id::text AND i.n<=fs.served+1 GROUP BY c.id`
const { votes } = policy.interests
// One vote per conversation/topic from the reader's own recent saves, replies, likes and engaged reads.
// Removing a like or save unlearns it; the reader's own stories never train it.
const interestFacts = `WITH recent AS ((
 SELECT e.conversation_id,e.topics,CASE WHEN s.kind='save' THEN ${votes.save} ELSE ${votes.like} END AS vote,s.created_at FROM signals s
 JOIN events e ON e.organization_id=s.organization_id AND e.id=s.event_id ${viewer}
 WHERE s.organization_id=$1 AND s.actor_id=$2 AND s.created_at>=$3 AND e.actor_id<>$2 AND ${eligible('e')}
 AND NOT EXISTS(SELECT 1 FROM events n WHERE n.organization_id=$1 AND n.supersedes_id=e.id)
 ORDER BY s.created_at DESC,s.event_id,s.kind LIMIT ${policy.interests.signalLimit}
) UNION ALL (
 SELECT e.conversation_id,e.topics,${votes.reply},e.created_at FROM events e
 WHERE e.organization_id=$1 AND e.actor_id=$2 AND e.parent_id IS NOT NULL AND e.deleted_at IS NULL AND e.created_at>=$3
 ORDER BY e.created_at DESC LIMIT ${policy.interests.signalLimit}
) UNION ALL (
 SELECT r.conversation_id,'{}'::text[],${votes.read},r.updated_at FROM reading_engagement r
 WHERE r.organization_id=$1 AND r.actor_id=$2 AND r.updated_at>=$3 AND r.dwell_seconds>=${policy.interests.readSeconds}
 ORDER BY r.updated_at DESC LIMIT ${policy.interests.signalLimit}
)), votes AS (
 SELECT r.conversation_id,lower(t.topic) AS topic,
 max(r.vote*power(0.5,extract(epoch FROM (now()-r.created_at))/86400/${policy.interests.halfLifeDays})) AS weight
 FROM recent r JOIN LATERAL (SELECT e.* FROM events e ${viewer}
 WHERE e.organization_id=$1 AND e.conversation_id=r.conversation_id AND e.parent_id IS NULL AND ${eligible('e')}
 ORDER BY e.sequence DESC LIMIT 1) root ON root.actor_id<>$2
 CROSS JOIN LATERAL unnest(r.topics || root.topics) t(topic)
 GROUP BY r.conversation_id,lower(t.topic)
) SELECT topic,sum(weight)::float AS weight FROM votes GROUP BY topic ORDER BY weight DESC,topic LIMIT ${policy.interests.topicLimit}`
// Decayed minutes the reader spent on each author's contributions; never the reader's own or muted content.
const authorFacts = `SELECT e.actor_id AS author_id,
 (sum(r.seconds*power(0.5,extract(epoch FROM (now()-r.updated_at))/86400/${policy.authors.halfLifeDays}))/60.0)::float AS minutes
 FROM reading_contributions r JOIN events e ON e.organization_id=r.organization_id AND e.id=r.event_id ${viewer}
 WHERE r.organization_id=$1 AND r.actor_id=$2 AND r.updated_at>=$3 AND e.actor_id<>$2 AND ${eligible('e')}
 GROUP BY e.actor_id ORDER BY minutes DESC,e.actor_id LIMIT ${policy.authors.limit}`
/** The longest highlight text For you sends; the card shows a few lines and links to the whole reply. */
export const highlightCharacters = 1200

/**
 * A story's highlighted reply as For you sends it (ADR 0067): its first text, at most 1,200 characters cut at a paragraph
 * or word, with `preview: true`. Other blocks stay with the reply itself, which the card links to.
 */
export function highlightPreview(event: TimelineEvent): TimelineEvent {
  const { readingEdition: _edition, ...rest } = event
  const first = (event.readingEdition?.content ?? event.content).find((block) => block.type === 'text')
  let content = first ? [first] : []
  if (first && first.text.length > highlightCharacters) {
    const head = first.text.slice(0, highlightCharacters),
      paragraph = head.lastIndexOf('\n\n'),
      word = head.lastIndexOf(' ')
    // A paragraph break in the second half wins; otherwise the last whole word.
    const cut = paragraph > highlightCharacters / 2 ? paragraph : word > 0 ? word : highlightCharacters
    content = [{ ...first, text: `${head.slice(0, cut).trimEnd()}…` }]
  }
  return { ...rest, content, preview: true }
}
export function createRankedFeed(
  pool: pg.Pool,
  hydrate: (db: pg.PoolClient, p: Principal, ids: string[]) => Promise<TimelineEvent[]>,
) {
  return (
    p: Principal,
    query: {
      session?: string
      after?: number | string
      limit?: number | string
      space?: string
      surface?: 'immersive'
    } = {},
  ) =>
    attempt(async (): Promise<RankedFeed> => {
      const started = performance.now()
      let diagnostic: Record<string, number> = {}
      const immersive = query.surface === 'immersive'
      const limit = Number(query.limit ?? 10),
        after = Number(query.after ?? -1)
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        !Number.isInteger(after) ||
        after < -1 ||
        after > 499 ||
        (!query.session && query.after !== undefined)
      )
        throw new TimelineError('INVALID_FEED_CURSOR', 'Use a feed session with its returned ordinal cursor.')
      const db = await pool.connect()
      const lockKey = `feed:${p.organization.id}:${p.actor.id}`
      let locked = false
      try {
        if (!query.session) {
          await db.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [lockKey])
          locked = true
        }
        await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
        const member = await db.query('SELECT 1 FROM memberships WHERE organization_id=$1 AND actor_id=$2 AND active', [
          p.organization.id,
          p.actor.id,
        ])
        if (!member.rowCount) throw new TimelineError('MEMBERSHIP_INACTIVE', 'This membership is suspended.', 403)
        const space = query.space ? await resolveSpace(db, p.organization.id, query.space, p.actor.id) : undefined
        let session: { id: string; policy: string; cutoff: string; items: RankedConversation[]; expires_at: Date }

        if (query.session) {
          const found = await db.query(
            'SELECT * FROM feed_sessions WHERE organization_id=$1 AND actor_id=$2 AND id=$3',
            [p.organization.id, p.actor.id, query.session],
          )
          if (!found.rowCount)
            throw new TimelineError('FEED_SESSION_NOT_FOUND', 'This feed session is unavailable. Refresh For you.', 404)
          if ((found.rows[0].diagnostics?.spaceId ?? null) !== (space?.id ?? null))
            throw new TimelineError(
              'FEED_SESSION_EXPIRED',
              'Refresh this view to start a session in its current space.',
              410,
            )
          session = found.rows[0]
          if (
            session.expires_at <= new Date() ||
            !currentFeedPolicy(session.policy) ||
            (immersive && session.policy !== immersivePolicy.version)
          )
            throw new TimelineError('FEED_SESSION_EXPIRED', 'This feed session has expired. Refresh For you.', 410)
          if (after >= session.items.length)
            throw new TimelineError('INVALID_FEED_CURSOR', 'Use the ordinal returned by this session.')
        } else {
          const boundary = await db.query(
            `SELECT COALESCE(max(e.sequence),0)::text AS cutoff FROM events e WHERE e.organization_id=$1 AND ${visible('e', '$2')} ${space ? 'AND e.space_id=$3' : `AND ${inTimeline('e')}`}`,
            [p.organization.id, p.actor.id, ...(space ? [space.id] : [])],
          )
          const cutoff = boundary.rows[0].cutoff as string
          const since = new Date(Date.now() - policy.windowDays * 86400000).toISOString()
          const interests = await db.query(interestFacts, [
            p.organization.id,
            p.actor.id,
            new Date(Date.now() - policy.interests.days * 86400000).toISOString(),
          ])
          const readAuthors = await db.query(authorFacts, [
            p.organization.id,
            p.actor.id,
            new Date(Date.now() - policy.authors.days * 86400000).toISOString(),
          ])
          const personalized = interests.rows.length
            ? [
                `SELECT ${fields},'discovery' AS code FROM events e ${root} ${viewer}
                WHERE ${shared(false, Boolean(space))} AND e.parent_id IS NULL AND e.id=root.id
                AND normalized_topics(e.topics) && $4::text[]
                ORDER BY e.sequence DESC LIMIT ${policy.candidateLimit}`,
              ]
            : []
          let candidates: RankingCandidate[] = []
          const sourceQueries = sources(Boolean(space))
          for (const [index, sql] of [...sourceQueries, ...personalized].entries()) {
            const params = [
              p.organization.id,
              p.actor.id,
              cutoff,
              index < sourceQueries.length ? since : interests.rows.map((i) => i.topic),
            ]
            const rows = await db.query(sql, sql.includes('$4') ? params : params.slice(0, 3))
            diagnostic[`source${index}`] = rows.rowCount ?? 0
            for (const r of rows.rows)
              candidates.push({
                conversationId: r.conversation_id,
                rootId: r.root_id,
                rootSequence: r.root_sequence,
                authorId: r.actor_id,
                publisher: r.publisher,
                publishedAt: r.published_at,
                topics: r.topics,
                reason: { code: r.code as ReasonCode, eventId: r.event_id, sequence: r.sequence },
              })
          }
          if (space) {
            // shortcut: a space's selection keeps For you's usual candidates that are in the space, so a quiet space
            // may show fewer stories than its Latest; push the filter into each source when spaces get their own For you.
            const inSpace = await db.query(
              'SELECT id FROM events WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND space_id=$3',
              [p.organization.id, [...new Set(candidates.map((c) => c.rootId))], space.id],
            )
            const kept = new Set<string>(inSpace.rows.map((r) => r.id))
            candidates = candidates.filter((c) => kept.has(c.rootId))
          }
          const conversations = [...new Set(candidates.map((c) => c.conversationId))]
          const activity = new Map<string, RankingActivity>()
          const feedback = new Map<string, 'more' | 'less'>()
          if (conversations.length) {
            const facts = await db.query(activityFacts, [p.organization.id, cutoff, since, conversations, p.actor.id])
            const latest = new Map<string, string>(facts.rows.map((r) => [r.id, r.latest_sequence ?? '0']))
            for (const c of candidates)
              if (BigInt(c.rootSequence) > BigInt(latest.get(c.conversationId)!))
                latest.set(c.conversationId, c.rootSequence)
            const impressions = await db.query(impressionFacts, [
              p.organization.id,
              p.actor.id,
              conversations,
              conversations.map((id) => latest.get(id)),
            ])
            const served = new Map<string, number>(impressions.rows.map((r) => [r.id, r.impressions]))
            const ignored = await db.query(unopenedFacts, [p.organization.id, p.actor.id, conversations])
            const unopened = new Map<string, number>(ignored.rows.map((r) => [r.id, r.unopened]))
            for (const r of facts.rows) {
              if (r.relevance) feedback.set(r.id, r.relevance)
              activity.set(r.id, {
                replies: r.replies,
                participants: r.participants,
                people: r.people,
                reactions: r.reactions,
                impressions: served.get(r.id) ?? 0,
                unopened: unopened.get(r.id) ?? 0,
                latestAt: r.latest_at ?? undefined,
                ...(r.media ? { media: r.media } : {}),
                ...(r.seen_sequence && r.seen_sequence !== '0' ? { seenSequence: r.seen_sequence } : {}),
                ...(r.visited_at ? { visitedAt: r.visited_at } : {}),
              })
            }
          }
          // Stories in spaces the reader follows get a modest lift, only while the `follow-space` preview is on (ADR 0075).
          const inFollowed = new Set<string>()
          if (p.featurePreviews?.['follow-space'] && candidates.length) {
            const rows = await db.query(
              `SELECT e.id FROM events e JOIN space_follows f ON f.organization_id=e.organization_id AND f.space_id=e.space_id
               AND f.actor_id=$2 WHERE e.organization_id=$1 AND e.id=ANY($3::uuid[])`,
              [p.organization.id, p.actor.id, [...new Set(candidates.map((c) => c.rootId))]],
            )
            for (const r of rows.rows) inFollowed.add(r.id)
          }
          // Agents' track records (ADR 0040); people have none and stay neutral.
          const records = await trackRecords(db, p.organization.id)
          const formats = new Map<string, RankingCandidate['immersiveFormat']>()
          if (immersive && candidates.length) {
            const roots = [...new Set(candidates.map((candidate) => candidate.rootId))]
            const rows = await db.query<{ id: string; types: string[]; preferred: number | null }>(immersiveFormats, [
              p.organization.id,
              p.actor.id,
              roots,
            ])
            for (const row of rows.rows) {
              const index = immersiveEvidenceIndex(row.types, row.preferred ?? undefined)
              const kind = index === undefined ? 'text' : row.types[index]
              if (kind === 'chart' || kind === 'table') formats.set(row.id, 'data')
              else if (kind === 'artifact') formats.set(row.id, 'document')
              else if (kind === 'video' || kind === 'image') formats.set(row.id, kind)
            }
          }
          for (const c of candidates) {
            c.activity = activity.get(c.conversationId)
            c.feedback = feedback.get(c.conversationId)
            c.immersiveFormat = formats.get(c.rootId)
            if (inFollowed.has(c.rootId)) c.followedSpace = true
            const record = records.get(c.authorId)
            if (record) c.record = { stories: record.stories, opened: record.opened, minutes: record.readerMinutes }
          }
          const ranked = rankConversations(candidates, {
            immersive: immersive ? { readerId: p.actor.id } : undefined,
            interests: interests.rows,
            authors: readAuthors.rows.map((r) => ({ authorId: r.author_id, minutes: r.minutes })),
          })
          diagnostic = {
            ...diagnostic,
            ...ranked.diagnostics,
            active: [...activity.values()].filter((a) => a.replies > 0).length,
            seen: [...activity.values()].filter((a) => a.impressions > 0).length,
            unopened: [...activity.values()].filter((a) => (a.unopened ?? 0) >= policy.fatigue.after).length,
            readAuthors: readAuthors.rows.length,
            seenPersonal: ranked.items.filter((i) => i.seen).length,
            caughtUp: ranked.items.filter((i) => i.caughtUp).length,
            continued: ranked.items.filter((i) => i.continued).length,
            followedSpace: ranked.items.filter((i) => i.followedSpace).length,
            relevanceMore: [...feedback.values()].filter((v) => v === 'more').length,
            relevanceLess: [...feedback.values()].filter((v) => v === 'less').length,
          }
          session = {
            id: randomUUID(),
            policy: ranked.policy,
            cutoff,
            items: ranked.items,
            expires_at: new Date(Date.now() + policy.sessionMinutes * 60000),
          }
          await db.query(
            'DELETE FROM feed_sessions WHERE organization_id=$1 AND actor_id=$2 AND id IN (SELECT id FROM feed_sessions WHERE organization_id=$1 AND actor_id=$2 ORDER BY created_at DESC,id DESC OFFSET $3)',
            [p.organization.id, p.actor.id, policy.sessionsPerReader - 1],
          )
          await db.query(
            'INSERT INTO feed_sessions(organization_id,actor_id,id,policy,cutoff,items,expires_at,diagnostics) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
            [
              p.organization.id,
              p.actor.id,
              session.id,
              session.policy,
              session.cutoff,
              JSON.stringify(session.items),
              session.expires_at,
              JSON.stringify({
                ...diagnostic,
                ...(space ? { spaceId: space.id } : {}),
                elapsedMs: Math.round((performance.now() - started) * 100) / 100,
              }),
            ],
          )
        }
        // At most 500 lightweight IDs; hydrate only this page. A mute/delete removes, never replaces or reorders.
        const remaining = session.items.slice(after + 1)
        const ids = [...new Set(remaining.flatMap((i) => [i.rootId, ...i.reasons.map((r) => r.eventId)]))]
        const live = ids.length
          ? await db.query(
              `SELECT e.id FROM events e ${viewer}
        WHERE e.organization_id=$1 AND e.id=ANY($3::uuid[]) AND ${eligible('e', false, Boolean(space))}
        AND (e.parent_id IS NULL OR EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=$1 AND parent.id=e.parent_id AND parent.deleted_at IS NULL))
        AND (e.parent_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM events n WHERE n.organization_id=$1 AND n.supersedes_id=e.id))`,
              [p.organization.id, p.actor.id, ids],
            )
          : { rows: [] }
        const shown = new Set<string>(live.rows.map((r) => r.id))
        const selected: RankedConversation[] = []
        let ordinal = after
        for (const item of remaining) {
          ordinal++
          const reasons = item.reasons.filter((r) => shown.has(r.eventId))
          // Do not silently promote a weaker, possibly stale explanation inside a frozen session.
          if (shown.has(item.rootId) && reasons[0]?.eventId === item.reasons[0]?.eventId)
            selected.push({ ...item, reasons })
          if (selected.length === limit) break
        }
        // The highlight is the placing reason, or the newest other activity when that reason is the root itself.
        const spotlight = (i: RankedConversation) =>
          i.reasons[0].eventId !== i.rootId
            ? i.reasons[0]
            : (i.reasons
                .filter((r) => r.eventId !== i.rootId)
                .reduce<(typeof i.reasons)[number] | undefined>(
                  (best, r) => (!best || BigInt(r.sequence) > BigInt(best.sequence) ? r : best),
                  undefined,
                ) ?? i.reasons[0])
        const events = await hydrate(db, p, [...new Set(selected.flatMap((i) => [i.rootId, spotlight(i).eventId]))])
        const byId = new Map(events.map((e) => [e.id, e]))
        const items = selected.flatMap((i) => (byId.has(i.rootId) ? [byId.get(i.rootId)!] : []))
        await db.query('COMMIT')
        // Outside the repeatable-read snapshot: concurrent pages of one session would otherwise fail to serialize.
        // GREATEST only moves forward, so the last writer cannot undo another page.
        // shortcut: skipped ineligible entries count as served too; they were never shown and never return.
        await db.query(
          'UPDATE feed_sessions SET served=GREATEST(served,$4) WHERE organization_id=$1 AND actor_id=$2 AND id=$3',
          [p.organization.id, p.actor.id, session.id, ordinal],
        )
        return {
          items,
          nextCursor: ordinal < session.items.length - 1 ? String(ordinal) : null,
          ranking: {
            policy: session.policy,
            sessionId: session.id,
            cutoff: session.cutoff,
            expiresAt: session.expires_at.toISOString(),
            windowDays: policy.windowDays,
            diagnostics: { ...diagnostic, elapsedMs: Math.round((performance.now() - started) * 100) / 100 },
          },
          explanations: Object.fromEntries(selected.map((i) => [i.rootId, i])),
          highlights: Object.fromEntries(
            selected
              .filter((i) => spotlight(i).eventId !== i.rootId && byId.has(spotlight(i).eventId))
              .map((i) => [i.rootId, highlightPreview(byId.get(spotlight(i).eventId)!)]),
          ),
        }
      } catch (error) {
        await db.query('ROLLBACK')
        throw error
      } finally {
        try {
          if (locked) await db.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lockKey])
        } finally {
          db.release()
        }
      }
    })
}

export function feedUpdates(pool: pg.Pool, p: Principal, sessionId: string) {
  return attempt(async () => {
    const result = await pool.query(
      `SELECT s.expires_at,s.policy,EXISTS(SELECT 1 FROM events e
     JOIN memberships viewer ON viewer.organization_id=$1 AND viewer.actor_id=$2 AND viewer.active
     WHERE e.organization_id=$1 AND e.sequence>s.cutoff AND ${eligible('e', false, true)}
 AND CASE WHEN s.diagnostics->>'spaceId' IS NOT NULL THEN e.space_id::text=s.diagnostics->>'spaceId' ELSE ${inTimeline('e')} END LIMIT 1) AS available
     FROM feed_sessions s WHERE s.organization_id=$1 AND s.actor_id=$2 AND s.id=$3`,
      [p.organization.id, p.actor.id, sessionId],
    )
    if (!result.rowCount)
      throw new TimelineError('FEED_SESSION_NOT_FOUND', 'Refresh For you to start a new reading session.', 404)
    return {
      available: result.rows[0].available,
      expired: result.rows[0].expires_at <= new Date() || !currentFeedPolicy(result.rows[0].policy),
    }
  })
}

export interface FeedTelemetry {
  organization: string
  days: number
  sessions: number
  readers: number
  /** Average retrieval diagnostics per selection, keyed as the feed reports them (source0…, candidates, elapsedMs…). */
  retrieval: Record<string, { avg: number; p95: number }>
  /** Served entries the reader later opened, and replied to or reacted to, after the selection, by primary reason;
   * gems and continued stories count under their own key. */
  outcomes: Record<string, { served: number; opened: number; engaged: number }>
}
/** Internal aggregate report over persisted selections; no bodies, reader lists or credentials. */
export function feedTelemetry(pool: pg.Pool, days = 7) {
  return attempt(async (): Promise<FeedTelemetry[]> => {
    const since = new Date(Date.now() - days * 86400000)
    const [totals, retrieval, outcomes] = await Promise.all([
      pool.query(
        `SELECT o.slug,count(*)::int AS sessions,count(DISTINCT fs.actor_id)::int AS readers FROM feed_sessions fs
   JOIN organizations o ON o.id=fs.organization_id WHERE fs.created_at>=$1 GROUP BY o.slug`,
        [since],
      ),
      pool.query(
        `SELECT o.slug,d.key,round(avg(d.value::numeric),2)::float AS avg,
   round(percentile_cont(0.95) WITHIN GROUP (ORDER BY d.value::numeric)::numeric,2)::float AS p95
   FROM feed_sessions fs JOIN organizations o ON o.id=fs.organization_id CROSS JOIN LATERAL jsonb_each_text(fs.diagnostics) d
   WHERE fs.created_at>=$1 GROUP BY o.slug,d.key`,
        [since],
      ),
      pool.query(
        `SELECT o.slug,CASE WHEN i.item ? 'gem' THEN 'gem' WHEN i.item ? 'continued' THEN 'continued'
   ELSE i.item->'reasons'->0->>'code' END AS reason,count(*)::int AS served,count(*) FILTER (WHERE EXISTS(
    SELECT 1 FROM events x WHERE x.organization_id=fs.organization_id AND x.conversation_id=(i.item->>'conversationId')::uuid
    AND x.actor_id=fs.actor_id AND x.created_at>fs.created_at)
   OR EXISTS(SELECT 1 FROM signals s JOIN events x ON x.organization_id=s.organization_id AND x.id=s.event_id
    WHERE s.organization_id=fs.organization_id AND s.actor_id=fs.actor_id AND s.created_at>fs.created_at
    AND x.conversation_id=(i.item->>'conversationId')::uuid))::int AS engaged,
   count(*) FILTER (WHERE EXISTS(SELECT 1 FROM reading_engagement r WHERE r.organization_id=fs.organization_id
    AND r.actor_id=fs.actor_id AND r.conversation_id=(i.item->>'conversationId')::uuid AND r.updated_at>fs.created_at))::int AS opened
   FROM feed_sessions fs JOIN organizations o ON o.id=fs.organization_id
   CROSS JOIN LATERAL jsonb_array_elements(fs.items) WITH ORDINALITY i(item,n)
   WHERE fs.created_at>=$1 AND i.n<=fs.served+1 GROUP BY o.slug,reason`,
        [since],
      ),
    ])
    return totals.rows.map((t) => ({
      organization: t.slug,
      days,
      sessions: t.sessions,
      readers: t.readers,
      retrieval: Object.fromEntries(
        retrieval.rows.filter((r) => r.slug === t.slug).map((r) => [r.key, { avg: r.avg, p95: r.p95 }]),
      ),
      outcomes: Object.fromEntries(
        outcomes.rows
          .filter((r) => r.slug === t.slug)
          .map((r) => [r.reason, { served: r.served, opened: r.opened, engaged: r.engaged }]),
      ),
    }))
  })
}
