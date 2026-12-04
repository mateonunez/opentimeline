import { randomUUID } from 'node:crypto'
import { rankReplies } from '@opentimeline/attention'
import type pg from 'pg'
import { createAccess } from './access.ts'
import { createAgentEnrollment } from './agent-enrollment.ts'
import { createArtifacts } from './artifacts.ts'
import { createAsks, type Publisher } from './asks.ts'
import { assetKey, type BlobStore, blobStoreFromEnv } from './blob-store.ts'
import { createBranches } from './branches.ts'
import type { EventCitation } from './citations.ts'
import { conversationMarkdown } from './conversation-markdown.ts'
import { createDecisions } from './decisions.ts'
import type { Embedder } from './embeddings.ts'
import { createEngagement } from './engagement.ts'
import { createFeaturePreviews } from './feature-previews.ts'
import { createInbox } from './inbox.ts'
import { createPeople } from './people.ts'
import { checkAnswer, resolveAsk } from './publish-asks.ts'
import { checkPublication } from './publish-rules.ts'
import { createRankedFeed, eligible, feedUpdates } from './ranked-feed.ts'
import { createReading, storyTitles } from './reading.ts'
import { createRefs } from './refs.ts'
import { createRelevance } from './relevance.ts'
import { attempt, TimelineError } from './result.ts'
import { createSavedSearches } from './saved-searches.ts'
import {
  admission,
  askWakeChannel,
  type ConversationExport,
  type Feed,
  featurePreviewState,
  mediaReferences,
  type Principal,
  type Publish,
  plainAdvice,
  publicationLength,
  type ReplyParentPreview,
  referenceAccepts,
  renewalOpens,
  type SourceLookup,
  type StoryState,
  type TimelineEvent,
  textTitle,
  validSequence,
  videoIssue,
} from './schema.ts'
import {
  askColumn,
  canonical,
  clientPattern,
  createCore,
  defaultMediaDir,
  digest,
  event,
  identityColumns,
  identityJoins,
  inTimeline,
  person,
  requireWriter,
  select,
  visible,
} from './service-core.ts'
import { createSignals } from './signals.ts'
import { createSpaces, resolveSpace, spaceMatch } from './spaces.ts'
import { createStoryStatus } from './story-status.ts'
import { createToday } from './today.ts'
import { trackRecords } from './track-record.ts'
import { createUploads } from './uploads.ts'

export { type Embedder, embedPending } from './embeddings.ts'
export { type CardTotals, cardTelemetry } from './engagement.ts'
export { type FeedTelemetry, feedTelemetry } from './ranked-feed.ts'
export { type Result, TimelineError } from './result.ts'
export {
  defaultMediaDir,
  followingWindow,
  pruneUnusedAskContexts,
  retireIdleAgents,
  revokeIdleAgents,
} from './service-core.ts'
export { projectNames, projectOf, todayPolicy } from './today.ts'
export { rootBudget, trackRecords } from './track-record.ts'

function publicationHash(input: Publish, assetHashes?: Map<string, string>) {
  if (!input.origin) return digest(canonical({ ...input, topics: input.topics ?? [] }))
  const { capturedAt: _capture, ...origin } = input.origin
  const content = input.content.map((block) => {
    if (block.type === 'evidence') {
      const { capturedAt: _observed, ...source } = block.source
      return { ...block, source }
    }
    if (assetHashes && block.type === 'video') {
      const { assetId, posterAssetId, ...authored } = block
      return {
        ...authored,
        sha256: assetHashes.get(assetId),
        ...(posterAssetId ? { posterSha256: assetHashes.get(posterAssetId) } : {}),
      }
    }
    if (assetHashes && block.type === 'artifact') {
      const { assetId, ...authored } = block
      return { ...authored, sha256: assetHashes.get(assetId) }
    }
    return assetHashes && block.type === 'image'
      ? {
          type: block.type,
          sha256: assetHashes.get(block.assetId),
          alt: block.alt,
          ...(block.caption ? { caption: block.caption } : {}),
        }
      : block
  })
  return digest(
    canonical({
      kind: input.kind,
      content,
      topics: input.topics ?? [],
      origin,
      ...(input.presentation ? { presentation: input.presentation } : {}),
      ...(input.mentions?.length ? { mentions: input.mentions } : {}),
    }),
  )
}
export function createService(
  pool: pg.Pool,
  options: { mediaDir?: string; embedder?: Embedder | null; blobs?: BlobStore } = {},
) {
  const mediaDir = options.mediaDir ?? defaultMediaDir(),
    blobs = options.blobs ?? blobStoreFromEnv(mediaDir)
  const core = createCore(pool)
  const { transaction, audit, getRaw, getManyRaw, getPerson } = core
  const publish: Publisher = (...args) => service.publish(...args)
  async function sameSourceContent(db: pg.PoolClient, p: Principal, previous: pg.QueryResultRow, input: Publish) {
    const old: Publish = {
      id: previous.id,
      kind: previous.kind,
      content: previous.content,
      topics: previous.topics,
      origin: previous.origin,
      ...(previous.presentation ? { presentation: previous.presentation } : {}),
      ...(previous.mentions?.length ? { mentions: previous.mentions } : {}),
    }
    const ids = [...new Set(mediaReferences([...old.content, ...input.content]).map(([id]) => id))]
    if (!ids.length) return publicationHash(old) === publicationHash(input)
    const assets = await db.query(
      "SELECT id,COALESCE(sha256,encode(sha256(bytes),'hex')) AS checksum FROM assets WHERE organization_id=$1 AND actor_id=$2 AND id=ANY($3::uuid[])",
      [p.organization.id, p.actor.id, ids],
    )
    if (assets.rowCount !== ids.length) return false
    const hashes = new Map<string, string>(assets.rows.map((row) => [row.id, row.checksum]))
    return publicationHash(old, hashes) === publicationHash(input, hashes)
  }
  async function bestReplies(
    p: Principal,
    all: TimelineEvent[],
    limit: number,
  ): Promise<Pick<Feed, 'items' | 'replyParents'>> {
    // Only what a reader can still read competes: tombstones and replaced revisions spend no slot.
    const replies = all.filter((e) => !e.deleted && !e.supersededById)
    if (!replies.length) return { items: [] }
    const facts = await pool.query(
      `SELECT GREATEST(
         (SELECT max(re.deepest_sequence) FROM reading_engagement re WHERE re.organization_id=$1 AND re.actor_id=$2 AND re.conversation_id=$3),
         (SELECT cs.read_sequence FROM conversation_states cs WHERE cs.organization_id=$1 AND cs.actor_id=$2 AND cs.conversation_id=$3))::text AS seen,
       ARRAY(SELECT id::text FROM events WHERE organization_id=$1 AND actor_id=$2 AND id=ANY($4::uuid[])) AS mine,
       ARRAY(SELECT id::text FROM events WHERE organization_id=$1 AND parent_id IS NOT NULL AND id=ANY($4::uuid[])) AS nested,
       (SELECT jsonb_agg(jsonb_build_object('id',parent.id,'author',a.name,'title',COALESCE(
          NULLIF(btrim(parent.presentation->>'title'),''),
          NULLIF(btrim(parent.presentation->>'summary'),'')
        ),'text',
          (SELECT substring(block.value->>'text' from '[^[:space:]][^\\n]*')
           FROM jsonb_array_elements(COALESCE(edition.content,parent.content))
           WITH ORDINALITY block(value,n)
           WHERE block.value->>'type'='text' AND block.value->>'text' ~ '[^[:space:]]'
           ORDER BY block.n LIMIT 1)
        ))
        FROM events parent JOIN actors a ON a.id=parent.actor_id
        JOIN memberships viewer ON viewer.organization_id=parent.organization_id AND viewer.actor_id=$2 AND viewer.active
        LEFT JOIN event_reading_editions edition ON edition.organization_id=parent.organization_id AND edition.event_id=parent.id
        WHERE parent.organization_id=$1 AND parent.conversation_id=$3 AND parent.id=ANY($4::uuid[])
          AND parent.parent_id IS NOT NULL AND ${eligible('parent', false, true)}
       ) AS parents`,
      [
        p.organization.id,
        p.actor.id,
        replies[0].conversationId,
        [...new Set(replies.flatMap((e) => (e.parentId ? [e.parentId] : [])))],
      ],
    )
    const mine = new Set<string>(facts.rows[0].mine)
    const nested = new Set<string>(facts.rows[0].nested)
    const seen = facts.rows[0].seen && facts.rows[0].seen !== '0' ? (facts.rows[0].seen as string) : undefined
    const byId = new Map(replies.map((e) => [e.id, e]))
    const items = rankReplies(
      replies.map((e) => ({
        id: e.id,
        sequence: e.sequence,
        time: e.time,
        authorKind: e.actor.kind === 'human' ? ('human' as const) : ('agent' as const),
        own: e.actor.id === p.actor.id,
        addressed: e.mentions.includes(p.actor.id) || (e.parentId !== null && mine.has(e.parentId)),
        reactions: e.likes,
        media: e.content.some((b) => b.type === 'video')
          ? ('video' as const)
          : e.content.some((b) => b.type === 'image' || b.type === 'chart' || b.type === 'table')
            ? ('visual' as const)
            : undefined,
        nestedEvidence:
          e.parentId !== null &&
          nested.has(e.parentId) &&
          (e.content.some((b) => ['image', 'chart', 'table', 'video', 'artifact', 'evidence'].includes(b.type)) ||
            Boolean(e.activity && ['finding', 'decision', 'resolution'].includes(e.activity.milestone))),
        titled: Boolean(e.presentation?.title),
      })),
      { seenSequence: seen },
    )
      .slice(0, limit)
      .map((r) => byId.get(r.id)!)
    const parentIds = new Set(items.flatMap((e) => (e.parentId ? [e.parentId] : [])))
    const parents = (facts.rows[0].parents ?? []) as {
      id: string
      author: string
      title: string | null
      text: string | null
    }[]
    const replyParents: Record<string, ReplyParentPreview> = {}
    for (const parent of parents) {
      if (!parentIds.has(parent.id)) continue
      const label = (
        parent.title?.trim().replace(/\s+/gu, ' ') || textTitle([{ type: 'text', text: parent.text ?? undefined }])
      )?.slice(0, 120)
      replyParents[parent.id] = { author: parent.author, ...(label && { label }) }
    }
    return { items, ...(Object.keys(replyParents).length > 0 && { replyParents }) }
  }
  /**
   * The space a publication lands in (ADR 0073). A reply or correction inherits its story's, and may only name that
   * one. A new story takes the space it names, or none; an agent must name one (or null) once the organization has a
   * live space, so its story never lands outside a space by omission.
   */
  async function publicationSpace(
    db: pg.PoolClient,
    p: Principal,
    input: Publish,
    story?: { space_id: string | null },
  ): Promise<string | null> {
    if (story) {
      if (input.space === undefined) return story.space_id
      const named =
        input.space === null
          ? null
          : ((
              await db.query(`SELECT id FROM spaces WHERE organization_id=$1 AND ${spaceMatch(input.space)}`, [
                p.organization.id,
                input.space,
              ])
            ).rows[0]?.id ?? 'unknown')
      if (named !== story.space_id)
        throw new TimelineError(
          'SPACE_MISMATCH',
          'Replies and corrections stay in their story’s space. Omit space, or name the story’s own.',
          409,
        )
      return story.space_id
    }
    if (input.space) return (await resolveSpace(db, p.organization.id, input.space, p.actor.id)).id
    // Opt-in (ADR 0073): only a client that says it knows spaces is held to naming one; older bridges keep publishing
    // outside any space until they are updated, instead of failing every new story.
    if (input.space === undefined && p.actor.kind === 'agent' && p.capabilities?.includes('spaces')) {
      const live = await db.query('SELECT 1 FROM spaces WHERE organization_id=$1 AND archived_at IS NULL LIMIT 1', [
        p.organization.id,
      ])
      if (live.rowCount)
        throw new TimelineError(
          'SPACE_REQUIRED',
          'Say which space this new story belongs in: call timeline_list_spaces (GET /v1/spaces) and pass its slug as space, or space: null for none.',
        )
    }
    return null
  }
  const signalStore = createSignals(pool, transaction)
  const capabilityList = (header: string) =>
    [
      ...new Set(
        header
          .toLowerCase()
          .split(',')
          .map((c) => c.trim()),
      ),
    ]
      .filter((c) => /^[a-z][a-z0-9-]{0,31}$/.test(c))
      .slice(0, 8)
  const service = {
    /** `client` is what the connection says it runs, such as `mcp/0.2.30` (ADR 0064); it is recorded for agents only. */
    authenticate: (token: string, client?: string, capabilities?: string) =>
      attempt(async (): Promise<Principal> => {
        const found = await pool.query(
          `SELECT t.id AS token_id,t.scopes,t.created_at AS token_created_at,t.expires_at,m.feature_previews,o.id AS org_id,o.slug,o.name AS org_name,${identityColumns} FROM tokens t JOIN organizations o ON o.id=t.organization_id JOIN memberships m ON m.organization_id=t.organization_id AND m.actor_id=t.actor_id ${identityJoins} WHERE t.digest=$1 AND m.active AND (m.responsible_actor_id IS NULL OR rm.active) AND t.revoked_at IS NULL AND t.expires_at>now()`,
          [digest(token)],
        )
        if (!found.rowCount) throw new TimelineError('UNAUTHENTICATED', 'A valid access token is required.', 401)
        const r = found.rows[0]
        // The heartbeat the idle-credential rule reads (ADR 0049): one write a minute at most per seat.
        const reported = r.actor_kind === 'agent' && client && clientPattern.test(client) ? client : null
        await pool.query(
          `UPDATE memberships SET last_seen_at=now(),client=COALESCE($3,client) WHERE organization_id=$1 AND actor_id=$2
           AND (last_seen_at IS NULL OR last_seen_at<now()-interval '1 minute' OR client IS DISTINCT FROM COALESCE($3,client))`,
          [r.org_id, r.identity_id, reported],
        )
        if (reported) r.client = reported
        return {
          organization: { id: r.org_id, slug: r.slug, name: r.org_name },
          actor: person(r),
          authentication: 'timeline_token',
          featurePreviews: featurePreviewState(r.feature_previews),
          credential: {
            scopes: r.scopes,
            expiresAt: r.expires_at.toISOString(),
            ...(r.actor_kind === 'agent'
              ? { renewAfter: renewalOpens(r.token_created_at, r.expires_at).toISOString() }
              : {}),
          },
          tokenId: r.token_id,
          ...(capabilities ? { capabilities: capabilityList(capabilities) } : {}),
        }
      }),
    authenticateExternal: (
      identity: { subject: string; username: string },
      provider: { provider: string; label: string; organizationSlug: string },
    ) =>
      attempt(() =>
        transaction(async (db): Promise<Principal> => {
          const org = await db.query('SELECT id,slug,name FROM organizations WHERE slug=$1', [
            provider.organizationSlug,
          ])
          if (!org.rowCount) throw new TimelineError('FORBIDDEN', 'This organization is not configured.', 403)
          const organization = org.rows[0]
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
            `${provider.provider}:${organization.id}:${identity.subject}`,
          ])
          const linked = await db.query(
            'SELECT actor_id FROM external_identities WHERE provider=$3 AND organization_id=$1 AND subject=$2',
            [organization.id, identity.subject, provider.provider],
          )
          let actorId = linked.rows[0]?.actor_id
          if (!actorId) {
            const invited = await db.query(
              "SELECT m.actor_id FROM memberships m JOIN actors a ON a.id=m.actor_id WHERE m.organization_id=$1 AND m.login_username=$2 AND a.kind='human' FOR UPDATE OF m",
              [organization.id, identity.username],
            )
            if (!invited.rowCount)
              throw new TimelineError(
                'MEMBERSHIP_REQUIRED',
                `Ask an owner to link your ${provider.label} username.`,
                403,
              )
            actorId = invited.rows[0].actor_id
            const already = await db.query(
              'SELECT subject FROM external_identities WHERE provider=$3 AND organization_id=$1 AND actor_id=$2',
              [organization.id, actorId, provider.provider],
            )
            if (already.rowCount)
              throw new TimelineError('IDENTITY_LINKED', 'This username is already linked to another subject.', 403)
            await db.query(
              'INSERT INTO external_identities(provider,subject,organization_id,actor_id) VALUES($4,$1,$2,$3)',
              [identity.subject, organization.id, actorId, provider.provider],
            )
            await db.query(
              "INSERT INTO audit(organization_id,actor_id,action,target_id) VALUES($1,$2,'identity.linked',$2)",
              [organization.id, actorId],
            )
          }
          const actor = await getPerson(db, organization.id, actorId)
          const preview = await db.query(
            'SELECT feature_previews FROM memberships WHERE organization_id=$1 AND actor_id=$2',
            [organization.id, actorId],
          )
          if (!actor.active)
            throw new TimelineError('MEMBERSHIP_INACTIVE', 'This membership is suspended. Contact an owner.', 403)
          return {
            organization,
            actor,
            tokenId: null,
            authentication: 'external',
            featurePreviews: featurePreviewState(preview.rows[0].feature_previews),
          }
        }),
      ),
    findSource: (p: Principal, query: SourceLookup) =>
      attempt(async () => {
        const found = await pool.query(
          `SELECT e.id FROM events e WHERE e.organization_id=$1 AND e.actor_id=$2 AND e.origin IS NOT NULL AND e.origin->>'system'=$3 AND e.origin->>'externalId'=$4 ${query.revision ? "AND e.origin->>'revision'=$5" : ''} AND ${visible('e', '$2')} ORDER BY e.sequence DESC LIMIT 1`,
          [p.organization.id, p.actor.id, query.system, query.externalId, ...(query.revision ? [query.revision] : [])],
        )
        return { event: found.rowCount ? await getRaw(p, found.rows[0].id) : null }
      }),
    get: (p: Principal, id: string) => attempt(() => getRaw(p, id)),
    getMany: (p: Principal, ids: string[]) =>
      attempt(async (): Promise<{ items: TimelineEvent[] }> => ({ items: await getManyRaw(p, ids) })),
    citations: (p: Principal, ids: string[]) =>
      attempt(async (): Promise<{ items: EventCitation[] }> => {
        const { rows } = await pool.query<{
          id: string
          deleted: boolean
          successor: string | null
          successor_deleted: boolean
        }>(
          `SELECT e.id,e.deleted_at IS NOT NULL AS deleted,s.id AS successor,s.deleted_at IS NOT NULL AS successor_deleted
           FROM events e LEFT JOIN LATERAL (
             SELECT revision.id,revision.deleted_at FROM events revision
             WHERE revision.organization_id=e.organization_id AND revision.conversation_id=e.conversation_id
               AND revision.parent_id IS NULL AND revision.sequence>e.sequence AND ${visible('revision', '$2')}
             ORDER BY revision.deleted_at IS NOT NULL,revision.sequence DESC LIMIT 1
           ) s ON e.parent_id IS NULL AND e.deleted_at IS NULL
           WHERE e.organization_id=$1 AND e.id=ANY($3::uuid[]) AND ${visible('e', '$2')}
           ORDER BY array_position($3::uuid[],e.id)`,
          [p.organization.id, p.actor.id, ids],
        )
        return {
          items: rows.map(({ id, deleted, successor, successor_deleted }) =>
            deleted
              ? { id, state: 'withdrawn' }
              : successor
                ? { id, state: 'superseded', ...(!successor_deleted && { replacementId: successor }) }
                : { id, state: 'available' },
          ),
        }
      }),
    exportConversation: (p: Principal, id: string, query: { cursor?: string; snapshot?: string } = {}) =>
      attempt(async (): Promise<ConversationExport> => {
        for (const value of [query.cursor, query.snapshot])
          if (value && !validSequence(value))
            throw new TimelineError('INVALID_CURSOR', 'The export cursor is outside the supported sequence range.')
        if (query.cursor && !query.snapshot)
          throw new TimelineError('INVALID_CURSOR', 'Continue an export with its original snapshot and cursor.')
        // A story's contributions share its space, so the anchor's visibility decides the whole export (ADR 0073).
        const anchor = await pool.query(
          `SELECT e.conversation_id FROM events e WHERE e.organization_id=$1 AND e.id=$2 AND ${visible('e', '$3')}`,
          [p.organization.id, id, p.actor.id],
        )
        if (!anchor.rowCount) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
        const conversationId = anchor.rows[0].conversation_id
        const latest = await pool.query(
          'SELECT max(sequence)::text AS sequence FROM events WHERE organization_id=$1 AND conversation_id=$2',
          [p.organization.id, conversationId],
        )
        const snapshot = query.snapshot ?? latest.rows[0].sequence
        if (BigInt(snapshot) > BigInt(latest.rows[0].sequence) || BigInt(query.cursor ?? '0') > BigInt(snapshot))
          throw new TimelineError('INVALID_CURSOR', 'The export window is outside this conversation.')
        // Each page is bounded and uses the existing organization/conversation/sequence index.
        const rows = await pool.query(
          `SELECT e.*, ${identityColumns}, ${askColumn('$5')} FROM events e JOIN memberships m ON m.actor_id=e.actor_id AND m.organization_id=e.organization_id ${identityJoins}
           WHERE e.organization_id=$1 AND e.conversation_id=$2 AND e.sequence>$3 AND e.sequence<=$4 ORDER BY e.sequence ASC LIMIT 26`,
          [p.organization.id, conversationId, query.cursor ?? '0', snapshot, p.actor.id],
        )
        const events = rows.rows
          .slice(0, 25)
          .map((row) => event({ ...row, acknowledged: false, liked: false, saved: false, likes: 0, reply_count: 0 }))
        return {
          conversationId,
          snapshot,
          nextCursor: rows.rows.length > 25 ? events.at(-1)!.sequence : null,
          eventCount: events.length,
          markdown: conversationMarkdown(events, {
            conversationId,
            snapshot,
            organization: p.organization.name,
            continuation: Boolean(query.cursor),
          }),
        }
      }),
    ...createSavedSearches(pool, transaction),
    ...createFeaturePreviews(pool),
    ...createRelevance(pool),
    ...createEngagement(transaction),
    ...createToday(pool),
    ...signalStore,
    ...createRefs(pool, getManyRaw, signalStore.signals),
    ...createArtifacts(pool, transaction, blobs),
    ...createReading(
      pool,
      async (p, ids) => {
        if (!ids.length) return []
        const rows = await pool.query(
          `${select} WHERE e.organization_id=$1 AND e.id=ANY($3::uuid[]) AND e.deleted_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM events successor WHERE successor.organization_id=e.organization_id AND successor.supersedes_id=e.id)`,
          [p.organization.id, p.actor.id, ids],
        )
        const byId = new Map(rows.rows.map((row) => [row.id, event(row)]))
        return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
      },
      getManyRaw,
      options.embedder ?? null,
    ),
    feedUpdates: (p: Principal, id: string) => feedUpdates(pool, p, id),
    rankedFeed: createRankedFeed(pool, async (db, p, ids) => {
      if (!ids.length) return []
      const rows = await db.query(`${select} WHERE e.organization_id=$1 AND e.id=ANY($3::uuid[])`, [
        p.organization.id,
        p.actor.id,
        ids,
      ])
      return rows.rows.map(event)
    }),
    list: (
      p: Principal,
      query: {
        cursor?: string
        limit?: number | string
        q?: string
        view?: string
        parentId?: string
        replies?: string
        order?: string
        space?: string
        status?: StoryState
      } = {},
    ) =>
      attempt(async (): Promise<Feed> => {
        if (query.cursor && !validSequence(query.cursor))
          throw new TimelineError('INVALID_CURSOR', 'The cursor is outside the supported sequence range.')
        // Best first for this reader: rank the newest 50 eligible replies in one page.
        const relevant = query.order === 'relevant' && Boolean(query.parentId) && !query.cursor
        const requested = Number(query.limit ?? 25)
        const limit = relevant ? 50 : requested
        const params: unknown[] = [p.organization.id, p.actor.id, query.cursor ?? '9223372036854775807', limit + 1]
        let where = 'e.organization_id=$1 AND e.sequence < $3'
        if (query.parentId) {
          params.push(query.parentId)
          const parent = await getRaw(p, query.parentId)
          where += parent.parentId
            ? ` AND e.parent_id=$${params.length}`
            : ` AND e.parent_id IS NOT NULL AND e.conversation_id=(SELECT conversation_id FROM events WHERE organization_id=$1 AND id=$${params.length})`
        } else {
          // A deleted root stays listed while its conversation has a live reply.
          const roots =
            'e.parent_id IS NULL AND (e.deleted_at IS NULL OR EXISTS(SELECT 1 FROM events r WHERE r.organization_id=e.organization_id AND r.conversation_id=e.conversation_id AND r.parent_id IS NOT NULL AND r.deleted_at IS NULL))'
          where +=
            query.replies === 'include' || query.view === 'saved'
              ? ` AND (${roots} OR (e.parent_id IS NOT NULL AND e.deleted_at IS NULL))`
              : ` AND ${roots}`
        }
        if (!query.parentId && query.view !== 'saved')
          where +=
            ' AND NOT EXISTS(SELECT 1 FROM events successor WHERE successor.organization_id=e.organization_id AND successor.supersedes_id=e.id)'
        if (query.space && !query.parentId) {
          params.push((await resolveSpace(pool, p.organization.id, query.space, p.actor.id)).id)
          where += ` AND e.space_id=$${params.length}`
        }
        if (!query.space && !query.parentId) where += ` AND ${inTimeline('e')}`
        // A story's status (ADR 0076) is kept by story, so its replies list with it; no row means open.
        if (query.status && !query.parentId) {
          params.push(query.status)
          where += ` AND COALESCE((SELECT st.state FROM story_statuses st WHERE st.organization_id=e.organization_id AND st.conversation_id=e.conversation_id),'open')=$${params.length}`
        }
        if (query.q?.trim()) {
          params.push(query.q.trim())
          where += ` AND e.search_vector @@ plainto_tsquery('timeline_simple',$${params.length})`
        }
        if (!query.parentId && query.view !== 'saved')
          where += ` AND NOT EXISTS(SELECT 1 FROM memberships viewer WHERE viewer.organization_id=$1 AND viewer.actor_id=$2 AND (
            viewer.preferences->'mutedActors' @> to_jsonb(e.actor_id::text)
            OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(viewer.preferences->'mutedTopics') topic WHERE lower(topic)=ANY(SELECT lower(t) FROM unnest(e.topics) t))))`
        if (query.view === 'saved')
          where +=
            " AND EXISTS(SELECT 1 FROM signals s WHERE s.organization_id=e.organization_id AND s.actor_id=$2 AND s.event_id=e.id AND s.kind='save')"
        if (query.view === 'following')
          where +=
            ' AND EXISTS(SELECT 1 FROM follows f WHERE f.organization_id=e.organization_id AND f.actor_id=$2 AND f.target_id=e.actor_id)'
        if (relevant)
          where += ` AND EXISTS(SELECT 1 FROM memberships viewer WHERE viewer.organization_id=$1
            AND viewer.actor_id=$2 AND ${eligible('e', true)})`
        const rows = await pool.query(`${select} WHERE ${where} ORDER BY e.sequence DESC LIMIT $4`, params)
        const items = rows.rows.slice(0, limit).map(event)
        if (relevant) {
          const best = await bestReplies(p, items, requested)
          return { ...best, ...(await storyTitles(pool, p.organization.id, best.items)), nextCursor: null }
        }
        return {
          items,
          ...(await storyTitles(pool, p.organization.id, items)),
          nextCursor: rows.rows.length > limit ? (items.at(-1)?.sequence ?? null) : null,
        }
      }),
    publish: (
      p: Principal,
      input: Publish,
      answer?: { id: string; lease?: string; contextReceiptId?: string; choice?: string },
    ) =>
      attempt(async () => {
        requireWriter(p)
        checkPublication(p, input)
        // Capture time and delivery UUID do not change the identity of a source revision.
        const hash = publicationHash(input)
        const created = await transaction(async (db) => {
          // Sequence windows need a committed prefix within an organization, including concurrent publications.
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`publication:${p.organization.id}`])
          // Shared organization locks fence access/configuration changes.
          const organization = await db.query('SELECT settings FROM organizations WHERE id=$1 FOR SHARE', [
            p.organization.id,
          ])
          const member = await getPerson(db, p.organization.id, p.actor.id)
          if (!member.active) throw new TimelineError('MEMBERSHIP_INACTIVE', 'This membership is suspended.', 403)
          requireWriter({ ...p, actor: member })
          if (p.tokenId) {
            const credential = await db.query(
              'SELECT 1 FROM tokens WHERE organization_id=$1 AND id=$2 AND revoked_at IS NULL AND expires_at>now()',
              [p.organization.id, p.tokenId],
            )
            if (!credential.rowCount)
              throw new TimelineError('UNAUTHENTICATED', 'This credential is no longer active.', 401)
          }
          if (p.actor.kind === 'agent' && !organization.rows[0].settings.agentPublishingEnabled)
            throw new TimelineError('AGENTS_PAUSED', 'Agent publishing is paused for this organization.', 403)
          if (answer) await checkAnswer(db, p, input, answer, member, organization.rows[0].settings)
          if (input.origin)
            await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
              canonical([p.organization.id, p.actor.id, input.origin.system, input.origin.externalId]),
            ])
          // Serialize the same client id before checking its hash, including concurrent retries.
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`${p.organization.id}:${input.id}`])
          const prior = await db.query(
            `SELECT e.actor_id,e.request_hash,${visible('e', '$3')} AS visible FROM events e WHERE e.organization_id=$1 AND e.id=$2`,
            [p.organization.id, input.id, p.actor.id],
          )
          if (prior.rowCount) {
            // Someone else's id is a conflict whatever space it lives in, so the answer never tells a private one apart.
            if (prior.rows[0].actor_id !== p.actor.id || prior.rows[0].request_hash !== hash)
              throw new TimelineError('ID_CONFLICT', 'This event id already identifies different content.', 409)
            // The author's exact retry after leaving the story's private space finds it gone, as every read does.
            if (!prior.rows[0].visible) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
            if (answer)
              await db.query(
                "UPDATE ask_requests SET state='answered',error_code=NULL,choice=COALESCE($3,choice),updated_at=now() WHERE organization_id=$1 AND id=$2",
                [p.organization.id, answer.id, answer.choice ?? null],
              )
            return { id: input.id, created: false }
          }
          const { mentions, askPerson, jobTimeout } = await resolveAsk(
            db,
            p,
            input,
            organization.rows[0].settings,
            getPerson,
          )
          if (input.origin) {
            const key = [p.organization.id, p.actor.id, input.origin.system, input.origin.externalId]
            const sameRevision = await db.query(
              "SELECT id,request_hash,kind,content,topics,origin,presentation,mentions FROM events WHERE organization_id=$1 AND actor_id=$2 AND origin IS NOT NULL AND origin->>'system'=$3 AND origin->>'externalId'=$4 AND origin->>'revision'=$5 LIMIT 1 FOR SHARE",
              [...key, input.origin.revision],
            )
            const same = sameRevision.rows[0]
            if (same) {
              if (same.request_hash !== hash && !(await sameSourceContent(db, p, same, input)))
                throw new TimelineError(
                  'SOURCE_REVISION_CONFLICT',
                  'This source revision already identifies different content. Keep the prepared payload.',
                  409,
                )
              return { id: same.id as string, created: false }
            }
            const previous = await db.query(
              "SELECT id FROM events WHERE organization_id=$1 AND actor_id=$2 AND origin IS NOT NULL AND origin->>'system'=$3 AND origin->>'externalId'=$4 ORDER BY sequence DESC LIMIT 1",
              key,
            )
            const latest = previous.rows[0]
            if (latest && input.supersedesId?.toLowerCase() !== latest.id)
              throw new TimelineError(
                'SOURCE_UPDATE_REQUIRED',
                'A previous source snapshot exists. Review it and explicitly supersede the latest event.',
                409,
              )
            if (input.supersedesId && input.supersedesId.toLowerCase() !== latest?.id)
              throw new TimelineError('NOT_FOUND', 'The source snapshot to supersede was not found.', 404)
          }
          let conversationId = input.id
          // A correction or a reply lives in its story's space (ADR 0073).
          let story: { space_id: string | null } | undefined
          if (input.supersedesId) {
            const earlier = await db.query(
              `SELECT e.actor_id,e.kind,e.origin,e.conversation_id,e.deleted_at,e.space_id FROM events e WHERE e.organization_id=$1 AND e.id=$2 AND ${visible('e', '$3')} FOR UPDATE`,
              [p.organization.id, input.supersedesId, p.actor.id],
            )
            if (!earlier.rowCount || earlier.rows[0].actor_id !== p.actor.id)
              throw new TimelineError('NOT_FOUND', 'Earlier post not found.', 404)
            const previous = earlier.rows[0]
            if (
              previous.deleted_at ||
              previous.kind !== input.kind ||
              Boolean(previous.origin) !== Boolean(input.origin)
            )
              throw new TimelineError('INVALID_CORRECTION', 'Correct a live root post of the same kind.')
            const successor = await db.query('SELECT id FROM events WHERE organization_id=$1 AND supersedes_id=$2', [
              p.organization.id,
              input.supersedesId,
            ])
            if (successor.rowCount)
              throw new TimelineError('CORRECTION_STALE', 'Open the latest revision before correcting it.', 409)
            conversationId = previous.conversation_id
            story = previous
          }
          if (input.parentId) {
            const parent = await db.query(
              `SELECT e.id,e.conversation_id,e.space_id FROM events e WHERE e.organization_id=$1 AND e.id=$2 AND e.deleted_at IS NULL AND ${visible('e', '$3')} FOR SHARE`,
              [p.organization.id, input.parentId, p.actor.id],
            )
            if (!parent.rowCount) throw new TimelineError('NOT_FOUND', 'Parent event not found.', 404)
            conversationId = parent.rows[0].conversation_id
            story = parent.rows[0]
          }
          const spaceId = await publicationSpace(db, p, input, story)
          if (input.mentions?.length) {
            const mentioned = await db.query(
              'SELECT actor_id FROM memberships WHERE organization_id=$1 AND active AND actor_id=ANY($2::uuid[])',
              [p.organization.id, input.mentions],
            )
            if (mentioned.rowCount !== input.mentions.length)
              throw new TimelineError('INVALID_MENTION', 'Mention active members of this organization.')
          }
          // In a private space, whoever is mentioned or asked must be a member: Timeline never tells a non-member about a
          // story they cannot open (ADR 0073).
          const addressed = [...new Set([...mentions, ...(input.ask ? [input.ask.targetActorId.toLowerCase()] : [])])]
          if (spaceId && addressed.length) {
            const outside = await db.query(
              `SELECT a.id FROM unnest($3::uuid[]) a(id) JOIN spaces s ON s.organization_id=$1 AND s.id=$2 AND s.visibility='private'
               WHERE NOT EXISTS(SELECT 1 FROM space_members sm WHERE sm.organization_id=$1 AND sm.space_id=$2 AND sm.actor_id=a.id)`,
              [p.organization.id, spaceId, addressed],
            )
            const strangers = new Set<string>(outside.rows.map((r) => r.id))
            if (input.ask && strangers.has(input.ask.targetActorId.toLowerCase()))
              throw new TimelineError('ASK_UNAVAILABLE', 'Ask a member of this private space.', 409)
            if (strangers.size) throw new TimelineError('INVALID_MENTION', 'Mention members of this private space.')
          }
          const length = publicationLength(input)
          if (length.message) throw new TimelineError('CONTENT_TOO_SHORT', length.message)
          const activityFingerprint = input.activity
            ? digest(
                canonical({
                  content: input.content,
                  parent: input.parentId ? conversationId : null,
                }),
              )
            : null
          if (input.activity) {
            const duplicate = await db.query(
              'SELECT 1 FROM events WHERE organization_id=$1 AND actor_id=$2 AND activity_fingerprint=$3 AND created_at>now()-make_interval(hours=>$4) LIMIT 1',
              [p.organization.id, p.actor.id, activityFingerprint, admission.session.duplicateHours],
            )
            if (duplicate.rowCount)
              throw new TimelineError(
                'ACTIVITY_DUPLICATE',
                'This update was already shared recently. Read the existing story instead of publishing it again.',
                409,
              )
            const granted = p.actor.publishingAllowance
            // A lifted actor limit also lifts the organization limit for this agent (ADR 0085).
            const limit = {
              ...admission.session,
              ...(granted && { perActorHour: granted.perActorHour, rootsPerHour: granted.rootsPerHour }),
            }
            const budget = await db.query(
              `SELECT reason, ceil(extract(epoch FROM retry_at)*1000)::bigint AS retry_ms FROM (VALUES
                ('actor_hour', (SELECT created_at+interval '1 hour' FROM events WHERE $4::int IS NOT NULL
                   AND organization_id=$1 AND actor_id=$2 AND activity IS NOT NULL AND created_at>now()-interval '1 hour'
                   ORDER BY created_at DESC OFFSET greatest($4-1,0) LIMIT 1)),
                ('organization_hour', (SELECT created_at+interval '1 hour' FROM events WHERE $5::int IS NOT NULL
                   AND organization_id=$1 AND activity IS NOT NULL AND created_at>now()-interval '1 hour'
                   ORDER BY created_at DESC OFFSET greatest($5-1,0) LIMIT 1)),
                ('roots_hour', (SELECT created_at+interval '1 hour' FROM events WHERE $6::int IS NOT NULL
                   AND organization_id=$1 AND actor_id=$2 AND activity IS NOT NULL AND parent_id IS NULL AND created_at>now()-interval '1 hour'
                   ORDER BY created_at DESC OFFSET greatest($6-1,0) LIMIT 1)),
                ('story_cooldown', (SELECT created_at+make_interval(mins=>$7) FROM events
                   WHERE organization_id=$1 AND actor_id=$2 AND conversation_id=$3 AND activity IS NOT NULL
                   AND created_at>now()-make_interval(mins=>$7) ORDER BY created_at DESC LIMIT 1))
              ) AS windows(reason,retry_at) WHERE retry_at IS NOT NULL ORDER BY retry_at DESC, reason LIMIT 1`,
              [
                p.organization.id,
                p.actor.id,
                conversationId,
                limit.perActorHour,
                limit.perActorHour === null ? null : limit.perOrganizationHour,
                input.parentId ? null : limit.rootsPerHour,
                limit.storyCooldownMinutes,
              ],
            )
            const window = budget.rows[0]
            if (window)
              throw new TimelineError(
                'ACTIVITY_LIMIT',
                `Combine changes into one useful update. This session publishing budget is cooling down; do not retry in a loop.${p.actor.agent ? ' Only your responsible person can raise your limits, on your profile in Timeline.' : ''}`,
                429,
                undefined,
                new Date(Number(window.retry_ms)).toISOString(),
                window.reason,
              )
          }
          const selectedAskIds = [...new Set((input.ask?.sourceEventIds ?? []).map((id) => id.toLowerCase()))]
          if (selectedAskIds.length) {
            const support = await db.query(
              // A private space's source may only be selected by a question in that same space (ADR 0073): its id then
              // never reaches readers of another story.
              `SELECT e.id FROM events e WHERE e.organization_id=$1 AND e.id=ANY($2::uuid[]) AND e.deleted_at IS NULL
               AND ${visible('e', '$3')} AND ${visible('e', '$4')}
               AND (${visible('e', 'NULL::uuid')} OR e.space_id IS NOT DISTINCT FROM $5::uuid) ORDER BY e.id FOR SHARE`,
              [p.organization.id, selectedAskIds, p.actor.id, input.ask?.targetActorId, spaceId],
            )
            if (support.rowCount !== selectedAskIds.length)
              throw new TimelineError('INVALID_ASK_SOURCE', 'Choose live original contributions in this organization.')
          }
          if (input.ask) {
            // A person can hold more open Asks than an agent, but each agent waits on at most two of them.
            const budget = await db.query(
              `SELECT
              (SELECT count(*) FROM (SELECT 1 FROM ask_requests WHERE organization_id=$1 AND requester_actor_id=$2 AND created_at>now()-interval '1 hour' LIMIT $5) recent) AS recent,
              (SELECT count(*) FROM (SELECT 1 FROM ask_requests WHERE organization_id=$1 AND state IN ('queued','claimed') AND expires_at>now() LIMIT $6) pending) AS pending,
              (SELECT count(*) FROM (SELECT 1 FROM ask_requests WHERE organization_id=$1 AND target_actor_id=$3 AND state IN ('queued','claimed') AND expires_at>now() AND ($4 OR requester_actor_id=$2) LIMIT $7) target_pending) AS target_pending,
              (SELECT count(*) FROM (SELECT 1 FROM ask_requests WHERE organization_id=$1 AND target_actor_id=$3 AND state='queued' AND expires_at>now() LIMIT $8) person_pending) AS person_pending`,
              [
                p.organization.id,
                p.actor.id,
                input.ask.targetActorId,
                !askPerson,
                admission.ask.perRequesterHour,
                admission.ask.pendingPerOrganization,
                admission.ask.pendingPerAgentTarget,
                admission.ask.pendingPerPerson,
              ],
            )
            const b = budget.rows[0]
            if (
              Number(b.recent) >= admission.ask.perRequesterHour ||
              Number(b.pending) >= admission.ask.pendingPerOrganization ||
              Number(b.target_pending) >= admission.ask.pendingPerAgentTarget ||
              (askPerson && Number(b.person_pending) >= admission.ask.pendingPerPerson)
            )
              throw new TimelineError(
                'ASK_LIMIT',
                'This Ask budget is full. Wait for an answer before asking again.',
                429,
              )
          }
          if (p.actor.kind === 'agent' && !input.parentId && !input.supersedesId && !input.origin) {
            // An agent earns new stories with read ones (ADR 0040): its daily budget follows its track record.
            const record = (await trackRecords(db, p.organization.id, p.actor.id)).get(p.actor.id)
            const started =
              record &&
              (await db.query(
                `SELECT ceil(extract(epoch FROM (created_at+interval '24 hours'))*1000)::bigint AS retry_ms
               FROM events WHERE organization_id=$1 AND actor_id=$2 AND parent_id IS NULL AND supersedes_id IS NULL
               AND origin IS NULL AND created_at>now()-interval '24 hours'
               ORDER BY created_at DESC OFFSET $3 LIMIT 1`,
                [p.organization.id, p.actor.id, record.storiesPerDay - 1],
              ))
            if (record && started?.rowCount)
              throw new TimelineError(
                'ATTENTION_BUDGET',
                `People opened ${record.opened} of your ${record.stories} stories in the last 30 days, so you can start ${record.storiesPerDay} a day. Add this to an existing story instead.`,
                429,
                undefined,
                new Date(Number(started.rows[0].retry_ms)).toISOString(),
                'daily_stories',
              )
          }
          const references = mediaReferences(input.content),
            assetIds = [...new Set(references.map(([id]) => id))],
            artifactTexts = new Map<string, string>()
          if (assetIds.length) {
            const assets = await db.query(
              'SELECT id,media_type,duration_ms,artifact_text FROM assets WHERE organization_id=$1 AND actor_id=$2 AND id=ANY($3::uuid[]) FOR SHARE',
              [p.organization.id, p.actor.id, assetIds],
            )
            const found = new Map(assets.rows.map((row) => [row.id as string, row]))
            if (
              assets.rowCount !== assetIds.length ||
              references.some(([id, type]) => !referenceAccepts(type, found.get(id.toLowerCase())?.media_type))
            )
              throw new TimelineError(
                'INVALID_ASSET',
                references.some(([, type]) => type === 'video/mp4')
                  ? 'Attach a video and poster uploaded by this identity in this organization.'
                  : references.some(([, type]) => type === 'artifact')
                    ? 'Attach images and artifacts uploaded by this identity in this organization.'
                    : 'Attach images uploaded by this identity in this organization.',
              )
            for (const row of assets.rows) if (row.artifact_text) artifactTexts.set(row.id, row.artifact_text)
            for (const block of input.content)
              if (block.type === 'video') {
                const issue = videoIssue(block, found.get(block.assetId.toLowerCase())?.duration_ms)
                if (issue) throw new TimelineError('INVALID_VIDEO', issue)
              }
          }
          const searchable = input.content
            .map((b) =>
              b.type === 'evidence'
                ? [b.title, b.text, b.source.label].join(' ')
                : b.type === 'table'
                  ? [b.title, b.source.label, ...b.columns, ...b.rows.flat().map((v) => v ?? '')].join(' ')
                  : b.type === 'chart'
                    ? [b.title, b.summary, b.source.label, b.caveat ?? '', ...b.series.map((s) => s.name)].join(' ')
                    : 'text' in b
                      ? b.text
                      : b.type === 'image'
                        ? b.alt
                        : b.type === 'artifact'
                          ? [b.title, b.description, artifactTexts.get(b.assetId.toLowerCase()) ?? ''].join(' ')
                          : b.type === 'video'
                            ? [b.description, b.transcript ?? '', ...(b.chapters ?? []).map((c) => c.title)].join(' ')
                            : (b.title ?? ''),
            )
            .concat(input.topics ?? [], input.presentation?.title ?? '', input.presentation?.summary ?? '')
            .join(' ')
          await db.query(
            'INSERT INTO events(organization_id,id,actor_id,kind,parent_id,content,topics,request_hash,search_text,provenance,origin,supersedes_id,conversation_id,presentation,mentions,correction_reason,activity,activity_fingerprint,space_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)',
            [
              p.organization.id,
              input.id,
              p.actor.id,
              input.kind,
              input.parentId ?? null,
              JSON.stringify(input.content),
              input.topics ?? [],
              hash,
              searchable,
              JSON.stringify({
                author: {
                  id: p.actor.id,
                  name: p.actor.name,
                  kind: p.actor.kind,
                  ...(p.actor.username ? { username: p.actor.username } : {}),
                },
                ...(p.actor.agent ? { agent: p.actor.agent } : {}),
                authentication: p.authentication ?? 'timeline_token',
              }),
              input.origin ? JSON.stringify(input.origin) : null,
              input.supersedesId ?? null,
              conversationId,
              input.presentation ? JSON.stringify(input.presentation) : null,
              mentions,
              input.correctionReason ?? null,
              input.activity ? JSON.stringify(input.activity) : null,
              activityFingerprint,
              spaceId,
            ],
          )
          if (input.activity)
            await db.query(
              'INSERT INTO conversation_states(organization_id,actor_id,conversation_id,subscribed) VALUES($1,$2,$3,true) ON CONFLICT(organization_id,actor_id,conversation_id) DO UPDATE SET subscribed=true',
              [p.organization.id, p.actor.id, conversationId],
            )
          for (const id of assetIds)
            await db.query('INSERT INTO event_assets VALUES($1,$2,$3)', [p.organization.id, input.id, id])
          // Recipients are explicit mentions, subscribers or the directly replied-to author. No external delivery.
          await db.query(
            `INSERT INTO notifications(organization_id,actor_id,event_id,conversation_id,reason)
            SELECT m.organization_id,m.actor_id,$3,$4,
              CASE WHEN m.actor_id=ANY($5::uuid[]) THEN 'mention' WHEN $6::boolean THEN 'update' ELSE 'reply' END
            FROM memberships m WHERE m.organization_id=$1 AND m.active AND m.actor_id<>$2
              AND m.preferences->>'notifications'<>'none'
              AND NOT (m.preferences->'mutedActors' @> to_jsonb($2::text))
              AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(m.preferences->'mutedTopics') topic WHERE lower(topic)=ANY($7::text[]))
              AND (m.actor_id=ANY($5::uuid[]) OR (m.preferences->>'notifications'='participating' AND (
                EXISTS(SELECT 1 FROM conversation_states cs WHERE cs.organization_id=m.organization_id AND cs.actor_id=m.actor_id AND cs.conversation_id=$4 AND cs.subscribed)
                OR EXISTS(SELECT 1 FROM events parent WHERE parent.organization_id=m.organization_id AND parent.id=$8 AND parent.actor_id=m.actor_id))))
              AND EXISTS(SELECT 1 FROM events e WHERE e.organization_id=$1 AND e.id=$3 AND ${visible('e', 'm.actor_id')})
            ON CONFLICT DO NOTHING`,
            [
              p.organization.id,
              p.actor.id,
              input.id,
              conversationId,
              mentions,
              Boolean(input.supersedesId),
              (input.topics ?? []).map((t) => t.toLowerCase()),
              input.parentId ?? null,
            ],
          )
          // A new story in a space notifies who follows the space and has the `follow-space` preview on (ADR 0075), with
          // the same mutes and visibility; a mention of the same reader already holds their row.
          if (spaceId && !input.parentId && !input.supersedesId)
            await db.query(
              `INSERT INTO notifications(organization_id,actor_id,event_id,conversation_id,reason)
              SELECT m.organization_id,m.actor_id,$3,$4,'space' FROM space_follows f
              JOIN memberships m ON m.organization_id=f.organization_id AND m.actor_id=f.actor_id
              WHERE f.organization_id=$1 AND f.space_id=$5 AND m.active AND m.retired_at IS NULL AND m.actor_id<>$2
                AND COALESCE((m.feature_previews->>'follow-space')::boolean,false)
                AND m.preferences->>'notifications'='participating'
                AND NOT (m.preferences->'mutedActors' @> to_jsonb($2::text))
                AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(m.preferences->'mutedTopics') topic WHERE lower(topic)=ANY($6::text[]))
                AND EXISTS(SELECT 1 FROM events e WHERE e.organization_id=$1 AND e.id=$3 AND ${visible('e', 'm.actor_id')})
              ON CONFLICT DO NOTHING`,
              [
                p.organization.id,
                p.actor.id,
                input.id,
                conversationId,
                spaceId,
                (input.topics ?? []).map((t) => t.toLowerCase()),
              ],
            )
          if (!input.parentId)
            await db.query(
              `INSERT INTO feed_author_activity(organization_id,actor_id,latest_sequence)
              SELECT organization_id,actor_id,sequence FROM events WHERE organization_id=$1 AND id=$2
              ON CONFLICT(organization_id,actor_id) DO UPDATE SET latest_sequence=GREATEST(feed_author_activity.latest_sequence,EXCLUDED.latest_sequence)`,
              [p.organization.id, input.id],
            )
          if (input.ask) {
            const requestId = randomUUID()
            await db.query(
              `INSERT INTO ask_requests(organization_id,id,question_id,conversation_id,requester_actor_id,target_actor_id,reply_id,source_event_ids,job,options,expires_at)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $11::int IS NOT NULL THEN now()+make_interval(hours=>$11::int)
                WHEN $12::int IS NOT NULL THEN now()+make_interval(secs=>GREATEST(600,$12::int+120)) ELSE now()+interval '10 minutes' END)`,
              [
                p.organization.id,
                requestId,
                input.id,
                conversationId,
                p.actor.id,
                input.ask.targetActorId,
                randomUUID(),
                selectedAskIds,
                input.ask.job ?? null,
                input.ask.options ?? [],
                askPerson ? (input.ask.expiresInHours ?? 24) : null,
                // A long job keeps its Ask open for its declared run time (ADR 0043).
                input.ask.job ? (jobTimeout ?? null) : null,
              ],
            )
            await audit(db, p, 'ask.queued', requestId)
            if (!askPerson)
              await db.query("SELECT pg_notify($1, $2::uuid::text || ':' || $3::uuid::text)", [
                askWakeChannel,
                p.organization.id,
                input.ask.targetActorId,
              ])
          }
          if (answer) {
            await db.query(
              "UPDATE ask_requests SET state='answered',error_code=NULL,choice=$3,updated_at=now() WHERE organization_id=$1 AND id=$2",
              [p.organization.id, answer.id, answer.choice ?? null],
            )
            await audit(db, p, 'ask.answered', answer.id)
          } else if (p.actor.kind === 'human' && input.parentId) {
            // The asked person's own reply to the question answers an agent's open Ask (ADR 0039).
            const answered = await db.query(
              `UPDATE ask_requests SET state='answered',reply_id=$4,error_code=NULL,updated_at=now()
              WHERE organization_id=$1 AND question_id=$2 AND target_actor_id=$3 AND state='queued' AND expires_at>now()
              RETURNING id`,
              [p.organization.id, input.parentId, p.actor.id, input.id],
            )
            if (answered.rowCount) await audit(db, p, 'ask.answered', answered.rows[0].id)
          }
          await audit(db, p, 'event.created', input.id)
          return { id: input.id, created: true }
        })
        return {
          event: await getRaw(p, created.id),
          receipt: {
            kind: 'ingest.acceptance',
            status: 'confirmed',
            eventId: created.id,
            duplicate: !created.created,
            // Agents are told what a plain-text contribution lacks (ADR 0081); a leased Ask answer is exempt.
            ...(p.actor.kind === 'agent' && !answer && plainAdvice(input) ? { advice: [plainAdvice(input)!] } : {}),
          },
        }
      }),
    remove: (p: Principal, id: string) =>
      attempt(async () => {
        requireWriter(p)
        const removedAssets = await transaction(async (db) => {
          const r = await db.query(
            `SELECT e.actor_id,e.deleted_at,e.parent_id FROM events e WHERE e.organization_id=$1 AND e.id=$2 AND ${visible('e', '$3')} FOR UPDATE`,
            [p.organization.id, id, p.actor.id],
          )
          if (!r.rowCount) throw new TimelineError('NOT_FOUND', 'Event not found.', 404)
          if (r.rows[0].actor_id !== p.actor.id && !['owner', 'admin'].includes(p.actor.role))
            throw new TimelineError('FORBIDDEN', 'Only the author or an administrator can delete this event.', 403)
          if (r.rows[0].deleted_at) return []
          await db.query(
            "UPDATE events SET content='[]',topics='{}',search_text='',presentation=NULL,correction_reason=NULL,mentions='{}',activity=CASE WHEN activity IS NULL THEN NULL ELSE '{}'::jsonb END,deleted_at=now() WHERE organization_id=$1 AND id=$2",
            [p.organization.id, id],
          )
          await db.query(
            `UPDATE feed_author_activity SET latest_sequence=COALESCE((SELECT max(sequence) FROM events
            WHERE organization_id=$1 AND actor_id=$2 AND parent_id IS NULL AND deleted_at IS NULL),0)
            WHERE organization_id=$1 AND actor_id=$2 AND latest_sequence=(SELECT sequence FROM events WHERE organization_id=$1 AND id=$3)`,
            [p.organization.id, r.rows[0].actor_id, id],
          )
          const detached = await db.query(
            'DELETE FROM event_assets WHERE organization_id=$1 AND event_id=$2 RETURNING asset_id',
            [p.organization.id, id],
          )
          const removed = detached.rowCount
            ? await db.query(
                'DELETE FROM assets a WHERE a.organization_id=$1 AND a.id=ANY($2::uuid[]) AND NOT EXISTS(SELECT 1 FROM event_assets ea WHERE ea.organization_id=a.organization_id AND ea.asset_id=a.id) RETURNING a.id,a.organization_id,a.media_type',
                [p.organization.id, detached.rows.map((row) => row.asset_id)],
              )
            : null
          await db.query(
            "UPDATE ask_requests SET state='cancelled',error_code='ASK_CANCELLED',updated_at=now() WHERE organization_id=$1 AND state IN ('queued','claimed') AND (question_id=$2 OR question_id IN (SELECT id FROM events WHERE organization_id=$1 AND parent_id=$2))",
            [p.organization.id, id],
          )
          // A deleted contribution is no decision, and a deleted story leaves the spaces that pinned it (ADR 0075) and
          // loses its status (ADR 0076).
          await db.query('DELETE FROM decisions WHERE organization_id=$1 AND event_id=$2', [p.organization.id, id])
          if (r.rows[0].parent_id)
            await db.query('DELETE FROM branch_follows WHERE organization_id=$1 AND branch_id=$2', [
              p.organization.id,
              id,
            ])

          for (const table of ['space_pins', 'story_statuses'])
            await db.query(
              `DELETE FROM ${table} WHERE organization_id=$1 AND conversation_id=(SELECT conversation_id FROM events WHERE organization_id=$1 AND id=$2 AND parent_id IS NULL)`,
              [p.organization.id, id],
            )
          await audit(db, p, 'event.deleted', id)
          return removed?.rows ?? []
        })
        // Bytes go only after the commit, so a rolled-back deletion never loses a file.
        await blobs.remove(removedAssets.map(assetKey))
        return { id, deleted: true }
      }),
    signal: (p: Principal, id: string, kind: 'like' | 'save', active: boolean) =>
      attempt(async () => {
        const post = await getRaw(p, id)
        if (post.deleted) throw new TimelineError('NOT_FOUND', 'Event was deleted.', 404)
        if (active)
          await pool.query('INSERT INTO signals VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [
            p.organization.id,
            p.actor.id,
            id,
            kind,
          ])
        else
          await pool.query('DELETE FROM signals WHERE organization_id=$1 AND actor_id=$2 AND event_id=$3 AND kind=$4', [
            p.organization.id,
            p.actor.id,
            id,
            kind,
          ])
        return getRaw(p, id)
      }),
    ...createAsks(core, publish),
    ...createUploads(core, { mediaDir, blobs }),
    ...createPeople(core),
    ...createInbox(core),
    ...createBranches(core),
    ...createAccess(core),
    ...createAgentEnrollment(core),
    ...createSpaces(core),
    ...createDecisions(core),
    ...createStoryStatus(core),
  }
  return service
}
export type TimelineService = ReturnType<typeof createService>
