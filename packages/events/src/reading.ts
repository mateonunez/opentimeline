import { createHash } from 'node:crypto'
import type pg from 'pg'
import { type Embedder, similaritySql, vectorSchema } from './embeddings.ts'
import { attempt, TimelineError } from './result.ts'
import type {
  CatchUpFeed,
  CatchUpInput,
  ConversationChanges,
  ConversationChangesInput,
  Feed,
  Principal,
  SearchFeed,
  SearchInput,
  TimelineEvent,
} from './schema.ts'
import { readerSearches, textTitle, validSequence } from './schema.ts'
import { visible as inSpace, inTimeline } from './service-core.ts'
import { resolveSpace } from './spaces.ts'
import { trackRecords } from './track-record.ts'

/** Relevance ranks are integers below this: text score ≤ 1 × recency ≤ 1 × record weight ≤ 1.4, times a million. */
const maxRank = 10_000_000
/** Semantic lane (ADR 0055): candidates kept per search, and the similarity below which a match is noise. */
/** At most this many matching replies are shown under each collapsed search result. */
export const storyReplyLimit = 2
export const semanticSearch = { candidates: 20, minSimilarity: 0.8, related: 0.86, lexicalCandidates: 100, rrf: 60 }

/**
 * A reader's words for search v2 (ADR 0054), or null when they used search syntax: quotes, OR or -excluded words keep
 * websearch semantics exactly. Words keep letters, digits and . _ - (versions, SHAs, ticket ids); # is dropped.
 */
export function searchWords(q: string): string[] | null {
  if (/["]|(^|\s)-\S|\sOR\s/u.test(q)) return null
  const words = q
    .normalize('NFKC')
    .split(/\s+/u)
    .map((w) => w.replace(/[^\p{L}\p{N}._-]/gu, '').replace(/^[._-]+|[._-]+$/gu, ''))
    .filter(Boolean)
  return [...new Set(words.map((w) => w.toLowerCase()))].slice(0, 8)
}

/** A story's title from its current root: its title, then its summary, then the start of its text. */
export function storyTitle(root: {
  title?: string | null
  summary?: string | null
  content?: unknown
  deleted?: unknown
}) {
  if (root.deleted) return 'Deleted conversation'
  return (
    root.title ?? root.summary ?? textTitle((root.content as { type: string; text?: string }[]) ?? []) ?? 'Conversation'
  )
}
/** Titles and topics of the stories the replies on a page belong to, so each reply names its story. */
export async function storyTitles(
  db: pg.Pool,
  organizationId: string,
  items: readonly TimelineEvent[],
): Promise<Pick<Feed, 'stories' | 'storyTopics'>> {
  const ids = [...new Set(items.filter((e) => e.parentId).map((e) => e.conversationId))]
  if (!ids.length) return {}
  const roots = await db.query(
    `SELECT DISTINCT ON (conversation_id) conversation_id,presentation->>'title' AS title,activity->>'summary' AS summary,content,topics,deleted_at AS deleted
     FROM events WHERE organization_id=$1 AND conversation_id=ANY($2::uuid[]) AND parent_id IS NULL ORDER BY conversation_id,sequence DESC`,
    [organizationId, ids],
  )
  return {
    stories: Object.fromEntries(roots.rows.map((root) => [root.conversation_id, storyTitle(root)])),
    storyTopics: Object.fromEntries(
      roots.rows
        .filter((root) => !root.deleted && root.topics?.length)
        .map((root) => [root.conversation_id, root.topics]),
    ),
  }
}

// A private space's stories exist only for its members (ADR 0073): every reading and search path passes this.
const visible = `e.deleted_at IS NULL AND ${inSpace('e', '$2')}
 AND NOT (viewer.preferences->'mutedActors' @> to_jsonb(e.actor_id::text))
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(viewer.preferences->'mutedTopics') t
   WHERE lower(t)=ANY(SELECT lower(topic) FROM unnest(e.topics) topic))`
const eligible = `${visible}
 AND NOT EXISTS(SELECT 1 FROM events successor WHERE successor.organization_id=e.organization_id AND successor.supersedes_id=e.id)`
function sequence(value: string | undefined) {
  if (value !== undefined && !validSequence(value))
    throw new TimelineError('INVALID_CURSOR', 'This reading window is outside the supported sequence range.')
}
export function createReading(
  pool: pg.Pool,
  hydrate: (p: Principal, ids: string[]) => Promise<TimelineEvent[]>,
  readHistory: (p: Principal, ids: string[]) => Promise<TimelineEvent[]>,
  embedder: Embedder | null = null,
) {
  return {
    conversationChanges: (p: Principal, id: string, query: ConversationChangesInput = {}) =>
      attempt(async (): Promise<ConversationChanges> => {
        for (const value of [query.since, query.snapshot, query.cursor]) sequence(value)
        if (query.cursor !== undefined && (query.since === undefined || query.snapshot === undefined))
          throw new TimelineError('INVALID_CURSOR', 'Continue with the original since, snapshot and cursor.')
        const [anchor] = await readHistory(p, [id])
        if (!anchor) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
        const conversationId = anchor.conversationId
        const state = await pool.query(
          `SELECT COALESCE(cs.read_sequence,0)::text AS read_sequence,
           (SELECT max(sequence)::text FROM events WHERE organization_id=$1 AND conversation_id=$3) AS latest
           FROM memberships m LEFT JOIN conversation_states cs ON cs.organization_id=m.organization_id
           AND cs.actor_id=m.actor_id AND cs.conversation_id=$3
           WHERE m.organization_id=$1 AND m.actor_id=$2 AND m.active`,
          [p.organization.id, p.actor.id, conversationId],
        )
        if (!state.rowCount) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
        const since = query.since ?? (state.rows[0].read_sequence as string)
        const snapshot = query.snapshot ?? (state.rows[0].latest as string)
        const cursor = query.cursor ?? since
        if (
          BigInt(since) > BigInt(snapshot) ||
          BigInt(cursor) < BigInt(since) ||
          BigInt(cursor) > BigInt(snapshot) ||
          BigInt(snapshot) > BigInt(state.rows[0].latest)
        )
          throw new TimelineError('INVALID_CURSOR', 'Use a reading window from this conversation.')
        const boundaries = [...new Set([since, snapshot, cursor].filter((value) => value !== '0'))]
        const valid = await pool.query(
          'SELECT count(*)::int AS total FROM events WHERE organization_id=$1 AND conversation_id=$2 AND sequence=ANY($3::bigint[])',
          [p.organization.id, conversationId, boundaries],
        )
        if (snapshot === '0' || valid.rows[0].total !== boundaries.length)
          throw new TimelineError('INVALID_CURSOR', 'Use publication sequences from this conversation.')
        const limit = query.limit ?? 10
        const rows = await pool.query(
          `SELECT id,parent_id,sequence FROM events WHERE organization_id=$1 AND conversation_id=$2
           AND sequence>$3 AND sequence<=$4 ORDER BY sequence ASC LIMIT $5`,
          [p.organization.id, conversationId, cursor, snapshot, limit + 1],
        )
        const root = await pool.query(
          `SELECT id FROM events WHERE organization_id=$1 AND conversation_id=$2 AND parent_id IS NULL
           AND sequence<=$3 ORDER BY sequence DESC LIMIT 1`,
          [p.organization.id, conversationId, snapshot],
        )
        if (!root.rowCount) throw new TimelineError('NOT_FOUND', 'Story root unavailable.', 404)
        const page = rows.rows.slice(0, limit)
        const highlights =
          query.highlights && query.cursor === undefined && since !== '0'
            ? await pool.query<{ id: string }>(
                `SELECT e.id FROM events e JOIN memberships viewer
                 ON viewer.organization_id=e.organization_id AND viewer.actor_id=$2 AND viewer.active
               WHERE e.organization_id=$1 AND e.conversation_id=$3 AND e.sequence>$4 AND e.sequence<=$5 AND ${eligible}
                 AND (e.supersedes_id IS NOT NULL
                   OR EXISTS(SELECT 1 FROM decisions d WHERE d.organization_id=e.organization_id AND d.event_id=e.id)
                   OR EXISTS(SELECT 1 FROM ask_requests a WHERE a.organization_id=e.organization_id
                     AND a.question_id=e.id AND a.state IN ('queued','claimed') AND a.expires_at>now()))
               ORDER BY e.sequence DESC LIMIT 3`,
                [p.organization.id, p.actor.id, conversationId, since, snapshot],
              )
            : undefined
        const highlightedIds = highlights?.rows.map((entry) => entry.id) ?? []
        const ids = [
          ...new Set<string>([
            root.rows[0].id,
            ...page.flatMap((e) => [e.id, ...(e.parent_id ? [e.parent_id] : [])]),
            ...highlightedIds,
          ]),
        ]
        const events = new Map((await readHistory(p, ids)).map((e) => [e.id, e]))
        return {
          conversationId,
          since,
          snapshot,
          basis: query.since !== undefined ? 'explicit' : since === '0' ? 'beginning' : 'saved-read-position',
          root: events.get(root.rows[0].id)!,
          items: page.map((e) => events.get(e.id)!),
          context: [...new Set<string>(page.map((e) => e.parent_id).filter(Boolean))].flatMap((parentId) =>
            events.has(parentId) ? [events.get(parentId)!] : [],
          ),
          nextCursor: rows.rows.length > limit ? page.at(-1)!.sequence : null,
          ...(highlights && {
            highlights: highlightedIds.flatMap((highlightId) => {
              const event = events.get(highlightId)
              if (!event || event.deleted) return []
              return event.decision ||
                event.supersedesId ||
                event.ask?.state === 'queued' ||
                event.ask?.state === 'claimed'
                ? [event]
                : []
            }),
          }),
        }
      }),
    search: (p: Principal, query: SearchInput) =>
      attempt(async (): Promise<SearchFeed> => {
        const q = query.q?.trim() ?? '',
          order = query.order ?? 'newest'
        if (
          (!q && !query.relatedTo && !query.conversationId && !query.authorId && !query.link && !query.media) ||
          (query.q !== undefined && !q)
        )
          throw new TimelineError(
            'INVALID_INPUT',
            'Enter a word or phrase, or choose a conversation, an author or a link.',
          )
        if (query.link?.includes('\0')) throw new TimelineError('INVALID_INPUT', 'Enter a web address.')
        if (query.relatedTo && query.conversationId)
          throw new TimelineError('INVALID_INPUT', 'Choose either related conversations or search within one story.')
        let conversation: SearchFeed['search']['conversation']
        if (query.conversationId) {
          const found = await pool.query(
            `SELECT e.conversation_id AS id,e.id AS "rootId",
             CASE WHEN e.deleted_at IS NOT NULL THEN 'Deleted contribution'
               ELSE COALESCE(e.presentation->>'title',NULLIF(left(e.search_text,100),''),'Conversation') END AS title
             FROM events e JOIN memberships viewer ON viewer.organization_id=e.organization_id AND viewer.actor_id=$2 AND viewer.active
             WHERE e.organization_id=$1 AND e.conversation_id=$3 AND e.parent_id IS NULL AND ${inSpace('e', '$2')}
             ORDER BY e.sequence DESC LIMIT 1`,
            [p.organization.id, p.actor.id, query.conversationId],
          )
          if (!found.rowCount) throw new TimelineError('EVENT_NOT_FOUND', 'This conversation is unavailable.', 404)
          conversation = found.rows[0]
        }
        let source: SearchFeed['search']['relatedTo']
        if (query.relatedTo) {
          // An earlier revision stays a valid source: its page links here, and the latest root supplies the title.
          const found = await pool.query(
            `SELECT e.id,COALESCE(CASE WHEN e.parent_id IS NULL THEN root.presentation->>'title' END,
               e.presentation->>'title',left(e.search_text,100),'Conversation') AS title,
             normalized_topics(e.topics || root.topics) AS topics FROM events e
             JOIN memberships viewer ON viewer.organization_id=e.organization_id AND viewer.actor_id=$2 AND viewer.active
             JOIN LATERAL (SELECT r.* FROM events r WHERE r.organization_id=$1 AND r.conversation_id=e.conversation_id
               AND r.parent_id IS NULL ORDER BY r.sequence DESC LIMIT 1) root ON true
             WHERE e.organization_id=$1 AND e.id=$3 AND ${visible} AND ${eligible.replaceAll('e.', 'root.')}`,
            [p.organization.id, p.actor.id, query.relatedTo],
          )
          if (!found.rowCount) throw new TimelineError('EVENT_NOT_FOUND', 'This contribution is unavailable.', 404)
          source = found.rows[0]
        }
        const space = query.space ? await resolveSpace(pool, p.organization.id, query.space, p.actor.id) : null
        const words = q ? searchWords(q) : null
        // One result per story, with how many of its contributions matched; not inside a single story.
        const collapse = query.collapse === 'story' && !conversation
        // Meaning joins words for plain-word relevance searches; quoted text, OR and exclusions stay exact (ADR 0055).
        const hybrid = Boolean(embedder && words?.length && order === 'relevance')
        const fingerprint = createHash('sha256')
          .update(
            JSON.stringify([
              p.organization.id,
              p.actor.id,
              q,
              order,
              collapse,
              hybrid ? embedder!.model : '',
              query.authorId ?? '',
              query.kind ?? '',
              query.topic?.toLowerCase() ?? '',
              query.link ?? '',
              space?.id ?? '',
              source ?? null,
              ...(conversation ? [conversation.id] : []),
              ...(query.media ? [query.media] : []),
            ]),
          )
          .digest('hex')
          .slice(0, 16)
        // A continuation repeats the first page's decisions: the reference time for recency and how the words matched
        // (every word, any word, close spellings or none). New contributions between pages cannot reorder or relax it.
        const modes = ['all', 'any', 'close', 'none'] as const
        let rank = maxRank + 1,
          before = '9223372036854775807',
          asof: number | undefined,
          continued: (typeof modes)[number] | undefined
        const invalid = () =>
          new TimelineError('INVALID_CURSOR', 'Continue with the same search and its returned cursor.')
        if (query.cursor) {
          if (order === 'newest') {
            const match = /^n2:([0-9]{1,19}):(all|any|close|none)$/.exec(query.cursor)
            before = match ? match[1] : query.cursor
            continued = match?.[2] as (typeof modes)[number] | undefined
            sequence(before)
          } else {
            const match = /^r2:([0-9]{1,8}):([0-9]{1,19}):([a-f0-9]{16}):([0-9]{1,15}):(all|any|close|none)$/.exec(
              query.cursor,
            )
            if (!match || match[3] !== fingerprint || Number(match[1]) > maxRank) throw invalid()
            rank = Number(match[1])
            before = match[2]
            asof = Number(match[4])
            continued = match[5] as (typeof modes)[number]
            sequence(before)
          }
        }
        if (asof === undefined && q) {
          const newest = await pool.query(
            `SELECT e.created_at FROM events e WHERE e.organization_id=$1 AND ${inSpace('e', '$2')} ${space || conversation ? '' : `AND ${inTimeline('e')}`} ORDER BY e.sequence DESC LIMIT 1`,
            [p.organization.id, p.actor.id],
          )
          asof = newest.rowCount ? (newest.rows[0].created_at as Date).getTime() : Date.now()
        }
        // Agents' track-record weights (ADR 0053) lift text relevance the same way they lift For you.
        const records = q ? [...(await trackRecords(pool, p.organization.id))] : []
        const values: unknown[] = [
          p.organization.id,
          p.actor.id,
          q,
          before,
          rank,
          source?.topics ?? [],
          words ?? [],
          records.map(([id]) => id),
          records.map(([, record]) => record.weight),
          new Date(asof ?? Date.now()).toISOString(),
        ]
        const typed = '$3::text,$4::bigint,$5::int,$6::text[],$7::text[],$8::uuid[],$9::float8[],$10::timestamptz'
        let where = `e.organization_id=$1 AND ${eligible}`
        if (!space && !conversation) where += ` AND ${inTimeline('e')}`
        if (conversation) {
          values.push(conversation.id)
          where += ` AND e.conversation_id=$${values.length}`
        }
        // How close a contribution's meaning is to the related source, when both have vectors (ADR 0055).
        let relatedSimilarity = '0'
        if (source) {
          values.push(source.id)
          const sourceParam = values.length
          if (embedder) {
            values.push(embedder.model)
            relatedSimilarity = `COALESCE(${similaritySql(
              await vectorSchema(pool),
              `(SELECT x.embedding FROM event_embeddings x WHERE x.organization_id=$1 AND x.event_id=e.id AND x.model=$${values.length})`,
              `(SELECT y.embedding FROM event_embeddings y WHERE y.organization_id=$1 AND y.event_id=$${sourceParam} AND y.model=$${values.length})`,
            )},0)`
          }
          where += ` AND e.parent_id IS NULL AND (normalized_topics(e.topics) && $6::text[]
            OR ${relatedSimilarity} >= ${semanticSearch.related})
            AND e.conversation_id<>(SELECT conversation_id FROM events WHERE organization_id=$1 AND id=$${sourceParam})`
        }
        for (const [column, value] of [
          ['actor_id', query.authorId],
          ['kind', query.kind],
        ] as const) {
          if (value) {
            values.push(value)
            where += ` AND e.${column}=$${values.length}`
          }
        }
        if (query.media) {
          values.push(query.media === 'files' ? ['image', 'video', 'artifact'] : [query.media])
          where += ` AND EXISTS(SELECT 1 FROM jsonb_array_elements(e.content) b WHERE b->>'type'=ANY($${values.length}::text[]))`
        }
        if (query.link) {
          values.push(query.link.split('#')[0])
          where += ` AND EXISTS(SELECT 1 FROM jsonb_array_elements(e.content) b
            WHERE b->>'type'='link' AND split_part(b->>'url','#',1)=$${values.length})`
        }
        if (query.topic) {
          values.push(query.topic)
          where += ` AND lower($${values.length})=ANY(SELECT lower(t) FROM unnest(e.topics) t)`
        }
        if (space) {
          values.push(space.id)
          where += ` AND e.space_id=$${values.length}`
        }
        // Every word, then any word, then close spellings: the first mode that finds something answers.
        const tsquery = (any: boolean) =>
          words ? `search_words($7::text[],${any})` : "websearch_to_tsquery('timeline_simple',$3)"
        const matching = {
          all: `e.search_vector @@ ${tsquery(false)}`,
          any: `e.search_vector @@ ${tsquery(true)}`,
          // shortcut: a scan of strict_word_similarity (whole words; 0.5 catches one dropped letter, the 0.6 default
          // does not), run only when no word matched at all; move to an indexed vocabulary if the corpus outgrows it.
          close:
            'EXISTS(SELECT 1 FROM unnest($7::text[]) w WHERE char_length(w)>=4 AND public.strict_word_similarity(w,e.search_text)>=0.5)',
        }
        const exists = (candidate: keyof typeof matching) =>
          `EXISTS(SELECT 1 FROM events e
            JOIN memberships viewer ON viewer.organization_id=e.organization_id AND viewer.actor_id=$2 AND viewer.active
            WHERE ${where} AND ${matching[candidate]})`
        // The CASE preserves fallback precedence in one round trip. Embedding the query does not depend on it.
        const [wordMode, vectors, vectorNamespace] = await Promise.all([
          q && words?.length && !continued
            ? pool
                .query<{ mode: (typeof modes)[number] }>(
                  `WITH bounds AS (SELECT ${typed}) SELECT CASE
                  WHEN ${exists('all')} THEN 'all' WHEN ${exists('any')} THEN 'any'
                  WHEN ${exists('close')} THEN 'close' ELSE 'none' END AS mode`,
                  values,
                )
                .then((result) => result.rows[0].mode)
            : (continued ?? 'all'),
          hybrid ? embedder!.embed([q], 'query') : [],
          hybrid ? vectorSchema(pool) : null,
        ])
        const mode = wordMode === 'none' ? 'close' : wordMode
        const lexical = wordMode !== 'none'
        // The filters without the words: the semantic lane searches the same scope by meaning.
        const scope = where
        let semantic = ''
        let queryVector: number[] | null = null
        if (hybrid) {
          const [vector] = vectors
          queryVector = vector
          values.push(vector, embedder!.model)
          semantic = `SELECT e.id,e.sequence,e.conversation_id,${similaritySql(vectorNamespace, 'x.embedding', `$${values.length - 1}::real[]`)} AS sim
            FROM events e JOIN memberships viewer ON viewer.organization_id=e.organization_id AND viewer.actor_id=$2 AND viewer.active
            JOIN event_embeddings x ON x.organization_id=e.organization_id AND x.event_id=e.id AND x.model=$${values.length}
            WHERE ${scope}`
        }
        // Words that reduce to nothing (only punctuation) match nothing rather than everything.
        if (q) where += ` AND ${words && !words.length ? 'false' : matching[mode]}`
        // Text relevance, softened by age (half after 30 days, never below half) and the author's record weight.
        const textScore =
          mode === 'close'
            ? '(SELECT max(public.strict_word_similarity(w,e.search_text)) FROM unnest($7::text[]) w)'
            : `ts_rank_cd(e.search_vector,${tsquery(mode === 'any')},32)`
        const textRank = `floor(${textScore}
          * (0.5 + 0.5 * power(0.5, GREATEST(0, extract(epoch FROM $10::timestamptz - e.created_at)) / 2592000))
          * COALESCE((SELECT x.weight FROM unnest($8::uuid[],$9::float8[]) x(id,weight) WHERE x.id=e.actor_id),1)
          * 1000000)::int`
        const relevance = q
          ? textRank
          : source
            ? `cardinality(ARRAY(SELECT unnest(normalized_topics(e.topics)) INTERSECT SELECT unnest($6::text[])))*100000
               + floor(${relatedSimilarity}*100000)::int`
            : '0'
        const limit = query.limit ?? 25
        values.push(limit + 1)
        const sort = order === 'newest' ? 'sequence DESC' : 'rank DESC,sequence DESC'
        const headline = (config: string, tsq: string) =>
          `ts_headline('${config}',e.search_text,${tsq},'StartSel="",StopSel="",MaxWords=40,MinWords=15,MaxFragments=1')`
        const excerpt =
          !q || mode === 'close' || !lexical
            ? 'left(e.search_text,300)'
            : words
              ? headline('english', tsquery(mode === 'any'))
              : headline('timeline_simple', tsquery(false))
        // Excerpts are computed for the returned page only, never for every match.
        const rows = await pool.query(
          `WITH bounds AS (SELECT ${typed}),
           ${hybrid ? 'words' : 'matches'} AS (SELECT e.id,e.sequence,e.conversation_id,${relevance} AS rank
            FROM events e JOIN memberships viewer ON viewer.organization_id=e.organization_id AND viewer.actor_id=$2 AND viewer.active
            WHERE ${where}${lexical ? '' : ' AND false'}${hybrid ? ` ORDER BY rank DESC,sequence DESC LIMIT ${semanticSearch.lexicalCandidates}` : ''}),${
              hybrid
                ? `
           meaning AS (${semantic} ORDER BY sim DESC,e.sequence DESC LIMIT ${semanticSearch.candidates}),
           -- Reciprocal rank fusion: each lane contributes 1/(k + its rank); a contribution both lanes found leads.
           -- Equal weights measured best on the evaluation set (ADR 0055); halving relaxed word matches scored lower.
           matches AS (SELECT COALESCE(w.id,m.id) AS id,COALESCE(w.sequence,m.sequence) AS sequence,
             COALESCE(w.conversation_id,m.conversation_id) AS conversation_id,
             floor(1000000*(COALESCE(1.0/(${semanticSearch.rrf}+w.r),0)+COALESCE(1.0/(${semanticSearch.rrf}+m.r),0)))::int AS rank
             FROM (SELECT *,row_number() OVER (ORDER BY rank DESC,sequence DESC) AS r FROM words) w
             FULL JOIN (SELECT *,row_number() OVER (ORDER BY sim DESC,sequence DESC) AS r FROM meaning
               WHERE sim>=${semanticSearch.minSimilarity}) m ON m.id=w.id),`
                : ''
            }
           ranked AS (SELECT *,count(*) OVER (PARTITION BY conversation_id)::int AS story_matches,
            row_number() OVER (PARTITION BY conversation_id ORDER BY ${sort}) AS story_rank FROM matches),
           page AS (SELECT * FROM ranked WHERE ${collapse ? 'story_rank=1 AND ' : ''}${
             order === 'newest' ? 'sequence<$4' : '(rank,sequence)<($5::int,$4::bigint)'
           } ORDER BY ${sort} LIMIT $${values.length})
           SELECT page.*,${excerpt} AS excerpt${
             collapse && q
               ? // Replies the story card would hide: up to two other matching replies, a video or image first (the
                 // newest of those), then the closest text match, so a story's outcome surfaces under its card.
                 `,ARRAY(SELECT r.id FROM ranked r JOIN events x ON x.organization_id=$1 AND x.id=r.id
                   WHERE r.conversation_id=page.conversation_id AND r.id<>page.id AND x.parent_id IS NOT NULL
                   ORDER BY CASE WHEN x.content @> '[{"type":"video"}]' THEN 2 WHEN x.content @> '[{"type":"image"}]' THEN 1 ELSE 0 END DESC,
                     -- Among pictures the newest is usually the outcome (the final cut); among text, the closest match.
                     CASE WHEN x.content @> '[{"type":"video"}]' OR x.content @> '[{"type":"image"}]' THEN r.sequence END DESC NULLS LAST,
                     r.rank DESC,r.sequence DESC LIMIT ${storyReplyLimit}) AS reply_ids`
               : ''
           } FROM page JOIN events e ON e.organization_id=$1 AND e.id=page.id
           ORDER BY ${order === 'newest' ? 'page.sequence DESC' : 'page.rank DESC,page.sequence DESC'}`,
          values,
        )
        if (q && !query.cursor)
          await pool.query(
            `INSERT INTO search_stats(organization_id,searches,any_word,close_spelling,empty) VALUES($1,1,$2,$3,$4)
             ON CONFLICT (organization_id,day) DO UPDATE SET searches=search_stats.searches+1,
             any_word=search_stats.any_word+$2,close_spelling=search_stats.close_spelling+$3,empty=search_stats.empty+$4`,
            [
              p.organization.id,
              Number(lexical && mode === 'any'),
              Number(lexical && mode === 'close'),
              Number(!rows.rowCount),
            ],
          )
        // A person's own search words tune their own For you (ADR 0080). Never an agent's, a search inside one story
        // or inside a private space; the shared membership lock lets "reading off" wait and delete what this stores.
        if (q && !query.cursor && p.actor.kind === 'human' && !conversation && space?.visibility !== 'private') {
          await pool.query(
            `WITH kept AS (INSERT INTO reader_searches(organization_id,actor_id,query,model,embedding)
               SELECT $1,$2,$3,$4,$5 FROM memberships m WHERE m.organization_id=$1 AND m.actor_id=$2 AND m.active
               AND COALESCE((m.preferences->>'readingSignals')::boolean,true) FOR SHARE OF m
               ON CONFLICT (organization_id,actor_id,query) DO UPDATE SET searched_at=now(),
               model=COALESCE(excluded.model,reader_searches.model),embedding=COALESCE(excluded.embedding,reader_searches.embedding))
             DELETE FROM reader_searches WHERE organization_id=$1 AND actor_id=$2 AND (searched_at<now()-interval '${readerSearches.days} days'
               OR searched_at<(SELECT searched_at FROM reader_searches WHERE organization_id=$1 AND actor_id=$2
                 ORDER BY searched_at DESC OFFSET ${readerSearches.limit - 1} LIMIT 1))`,
            [p.organization.id, p.actor.id, q.toLowerCase(), queryVector && embedder!.model, queryVector],
          )
        }
        // Every word matched: nothing to report. Otherwise which relaxation, or meaning alone, answered.
        const reported = !lexical ? ('meaning' as const) : mode === 'all' ? undefined : mode
        const page = rows.rows.slice(0, limit),
          last = page.at(-1)
        const matched = lexical ? mode : 'none'
        const items = await hydrate(
          p,
          page.map((e) => e.id),
        )
        const replyIds = page.flatMap((r) => (r.reply_ids as string[] | undefined) ?? [])
        const replies = new Map((await hydrate(p, replyIds)).map((e) => [e.id, e]))
        return {
          items,
          ...(await storyTitles(pool, p.organization.id, items)),
          nextCursor:
            rows.rowCount! > limit && last
              ? order === 'newest'
                ? q
                  ? `n2:${last.sequence}:${matched}`
                  : last.sequence
                : `r2:${last.rank}:${last.sequence}:${fingerprint}:${asof ?? 0}:${matched}`
              : null,
          search: {
            order,
            ...(q && rows.rowCount && reported ? { mode: reported } : {}),
            ...(collapse
              ? {
                  storyMatches: Object.fromEntries(
                    page.filter((r) => r.story_matches > 1).map((r) => [r.id, r.story_matches as number]),
                  ),
                  ...(replyIds.length
                    ? {
                        storyReplies: Object.fromEntries(
                          page
                            .filter((r) => r.reply_ids?.length)
                            .map((r) => [
                              r.id,
                              (r.reply_ids as string[]).flatMap((id) => (replies.has(id) ? [replies.get(id)!] : [])),
                            ]),
                        ),
                      }
                    : {}),
                }
              : {}),
            excerpts: q
              ? Object.fromEntries(
                  items.map((e) => {
                    const excerpt = page.find((r) => r.id === e.id)!.excerpt as string
                    const metadata = [...e.topics, e.presentation?.title ?? '', e.presentation?.summary ?? '']
                      .join(' ')
                      .trim()
                    return [
                      e.id,
                      metadata && excerpt.endsWith(metadata) ? excerpt.slice(0, -metadata.length).trimEnd() : excerpt,
                    ]
                  }),
                )
              : {},
            ...(source ? { relatedTo: source } : {}),
            ...(conversation ? { conversation } : {}),
          },
        }
      }),
    catchUp: (p: Principal, query: CatchUpInput = {}) =>
      attempt(async (): Promise<CatchUpFeed> => {
        for (const value of [query.since, query.snapshot, query.cursor]) sequence(value)
        if (query.cursor && (query.since === undefined || query.snapshot === undefined))
          throw new TimelineError('INVALID_CURSOR', 'Continue catch-up with its original since and snapshot.')
        const checkpoint = await pool.query(
          'SELECT sequence,updated_at FROM reading_checkpoints WHERE organization_id=$1 AND actor_id=$2',
          [p.organization.id, p.actor.id],
        )
        const latest = await pool.query(
          `SELECT COALESCE(max(e.sequence),0)::text AS sequence FROM events e WHERE e.organization_id=$1 AND ${inTimeline('e')}`,
          [p.organization.id],
        )
        const snapshot = query.snapshot ?? latest.rows[0].sequence,
          stored: string = checkpoint.rows[0]?.sequence ?? '0'
        // A checkpoint can sit above what the reader may now see (a space went private, or they left it): caught up.
        const since = query.since ?? (BigInt(stored) > BigInt(snapshot) ? snapshot : stored)
        if (
          BigInt(snapshot) > BigInt(latest.rows[0].sequence) ||
          BigInt(since) > BigInt(snapshot) ||
          (query.cursor && (BigInt(query.cursor) > BigInt(snapshot) || BigInt(query.cursor) <= BigInt(since)))
        )
          throw new TimelineError('INVALID_CURSOR', 'The catch-up window is invalid. Start a fresh catch-up.')
        const limit = query.limit ?? 15
        // One exact latest eligible change per conversation. Cursor applies after grouping in the frozen window.
        const rows = await pool.query(
          `SELECT e.id,e.sequence FROM events e
        JOIN memberships viewer ON viewer.organization_id=e.organization_id AND viewer.actor_id=$2
        WHERE e.organization_id=$1 AND e.sequence>$3 AND e.sequence<=$4 AND e.sequence<$5
          AND e.actor_id<>$2 AND ${eligible} AND ${inTimeline('e')}
          -- An agent's open Ask to you is in Needs you (ADR 0041), not repeated as a change.
          AND NOT EXISTS(SELECT 1 FROM ask_requests q WHERE q.organization_id=e.organization_id
            AND q.conversation_id=e.conversation_id AND q.target_actor_id=$2 AND q.state='queued' AND q.expires_at>now())
          AND NOT EXISTS(SELECT 1 FROM events newer WHERE newer.organization_id=e.organization_id
            AND newer.conversation_id=e.conversation_id AND newer.sequence>e.sequence AND newer.sequence<=$4
            AND newer.actor_id<>$2 AND ${eligible.replaceAll('e.', 'newer.')})
        ORDER BY e.sequence DESC LIMIT $6`,
          [p.organization.id, p.actor.id, since, snapshot, query.cursor ?? '9223372036854775807', limit + 1],
        )
        const page = rows.rows.slice(0, limit)
        return {
          items: await hydrate(
            p,
            page.map((e) => e.id),
          ),
          nextCursor: rows.rowCount! > limit ? page.at(-1)!.sequence : null,
          catchUp: {
            since,
            snapshot,
            checkpointAt: checkpoint.rows[0]?.updated_at.toISOString() ?? null,
            completed: Boolean(checkpoint.rows[0] && BigInt(checkpoint.rows[0].sequence) >= BigInt(snapshot)),
          },
        }
      }),
    checkpoint: (p: Principal, through: string) =>
      attempt(async () => {
        sequence(through)
        const result = await pool.query(
          `INSERT INTO reading_checkpoints(organization_id,actor_id,sequence)
        SELECT $1,$2,$3 WHERE $3::bigint<=COALESCE((SELECT max(e.sequence) FROM events e WHERE e.organization_id=$1 AND ${inTimeline('e')}),0)
        ON CONFLICT(organization_id,actor_id) DO UPDATE SET sequence=GREATEST(reading_checkpoints.sequence,EXCLUDED.sequence),updated_at=now()
        RETURNING sequence,updated_at`,
          [p.organization.id, p.actor.id, through],
        )
        if (!result.rowCount) throw new TimelineError('INVALID_CURSOR', 'The checkpoint is beyond available activity.')
        return { sequence: result.rows[0].sequence, updatedAt: result.rows[0].updated_at.toISOString() }
      }),
  }
}
