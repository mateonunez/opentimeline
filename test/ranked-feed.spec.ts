import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Publish, RankedFeed, Role } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `rank_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
const app = await buildApp(pool)
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
})
after(async () => {
  await app.close()
  await pool.end()
  await admin.query(`DROP SCHEMA ${schema} CASCADE`)
  await admin.end()
})
async function identity(org = randomUUID(), role: Role = 'owner') {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
    org,
    org,
    'Ranking test',
  ])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, 'Synthetic human', 'human'])
  await pool.query('INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,$3)', [org, id, role])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, headers: { authorization: `Bearer ${token}` } }
}
type Identity = Awaited<ReturnType<typeof identity>>
async function call(who: Identity, path: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', payload?: object) {
  const response = await app.inject({ url: `/v1/${path}`, headers: who.headers, method, payload })
  assert.ok(response.statusCode < 300, response.body)
  return response.json()
}
async function publish(who: Identity, extra: Partial<Publish> = {}) {
  return (
    await call(who, 'events', 'POST', {
      id: randomUUID(),
      kind: 'post',
      content: [{ type: 'text', text: 'A synthetic finding. No production data.' }],
      ...extra,
    })
  ).event
}
const feed = (who: Identity, q = '') => call(who, `feed${q ? `?${q}` : ''}`) as Promise<RankedFeed>
test('personal relevance is private, reversible and idempotent without changing other personal state', async () => {
  const owner = await identity(),
    reader = await identity(owner.org, 'reader'),
    foreign = await identity()
  const root = await publish(owner),
    reply = await publish(owner, { kind: 'reply', parentId: root.id })
  await call(reader, `events/${root.id}/save`, 'PUT', { active: true })
  await call(reader, `events/${root.id}/conversation`, 'PUT', { subscribed: true, readSequence: reply.sequence })
  const before = await call(reader, `events/${root.id}/conversation`)
  const path = `events/${root.id}/relevance`
  assert.deepEqual(await call(reader, path), { conversationId: root.id, value: null, updatedAt: null })
  const more = await call(reader, path, 'PUT', { value: 'more' })
  assert.equal(more.value, 'more')
  assert.ok(more.updatedAt)
  const concurrent = await Promise.all(Array.from({ length: 4 }, () => call(reader, path, 'PUT', { value: 'more' })))
  assert.ok(
    concurrent.every((value) => JSON.stringify(value) === JSON.stringify(more)),
    'concurrent retries retain one receipt',
  )
  assert.deepEqual(await call(reader, `events/${reply.id}/relevance`, 'PUT', { value: 'more' }), more)
  await call(reader, `events/${root.id}/conversation`, 'PUT', { subscribed: true })
  assert.deepEqual(await call(reader, path), more, 'existing read/follow writes preserve the additive preference')
  assert.deepEqual(await call(owner, path), { conversationId: root.id, value: null, updatedAt: null })
  for (const method of ['GET', 'PUT'] as const) {
    const r = await app.inject({
      method,
      url: `/v1/${path}`,
      headers: foreign.headers,
      ...(method === 'PUT' ? { payload: { value: null } } : {}),
    })
    assert.equal(r.statusCode, 404)
  }
  for (const payload of [{}, { value: 'invalid' }, { value: 'more', actorId: owner.id }])
    assert.equal(
      (await app.inject({ method: 'PUT', url: `/v1/${path}`, headers: reader.headers, payload })).statusCode,
      400,
    )
  assert.equal((await call(reader, path, 'PUT', { value: 'less' })).value, 'less')
  assert.deepEqual(await call(reader, path, 'PUT', { value: null }), {
    conversationId: root.id,
    value: null,
    updatedAt: null,
  })
  assert.deepEqual(await call(reader, path, 'PUT', { value: null }), await call(reader, path))
  assert.deepEqual(await call(reader, `events/${root.id}/conversation`), before)
  assert.equal((await call(reader, `events/${root.id}`)).saved, true)
  await pool.query("UPDATE tokens SET scopes=ARRAY['read'] WHERE organization_id=$1 AND actor_id=$2", [
    reader.org,
    reader.id,
  ])
  assert.equal(
    (await app.inject({ method: 'PUT', url: `/v1/${path}`, headers: reader.headers, payload: { value: 'more' } }))
      .statusCode,
    403,
  )
  assert.equal((await call(reader, path)).value, null)
})

test('explicit relevance recalls a useful story and changes only a fresh personal selection', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    other = await identity(reader.org)
  const retained = await publish(writer)
  for (let n = 0; n < 3; n++) await publish(writer)
  const neutral = await publish(other)
  const cold = await feed(reader)
  assert.ok(!cold.items.some((e) => e.id === retained.id))
  await call(reader, `events/${retained.id}/relevance`, 'PUT', { value: 'more' })
  const learned = await feed(reader)
  assert.ok(learned.items.some((e) => e.id === retained.id))
  assert.equal(learned.explanations[retained.id].feedback, 'more')
  assert.ok(!(await feed(other)).explanations[retained.id]?.feedback)
  const frozen = await feed(reader, `session=${cold.ranking.sessionId}`)
  assert.deepEqual(
    frozen.items.map((e) => e.id),
    cold.items.map((e) => e.id),
  )
  await call(reader, `events/${neutral.id}/relevance`, 'PUT', { value: 'less' })
  const reduced = await feed(reader)
  assert.equal(reduced.explanations[neutral.id].feedback, 'less')
  assert.ok(
    reduced.items.some((e) => e.id === neutral.id),
    'less relevant is a preference, not deletion or mute',
  )
  await call(reader, `events/${retained.id}/relevance`, 'PUT', { value: null })
  assert.equal(
    (await feed(reader, `session=${learned.ranking.sessionId}`)).explanations[retained.id].feedback,
    'more',
    'an open explanation retains its captured preference',
  )
  assert.ok(!(await feed(reader)).items.some((e) => e.id === retained.id), 'reset removes preference-only recall')
  await call(reader, `events/${retained.id}/relevance`, 'PUT', { value: 'more' })
  const correction = await publish(writer, {
    supersedesId: retained.id,
    correctionReason: 'Updated synthetic evidence.',
  })
  const revised = await feed(reader)
  assert.equal(
    revised.explanations[correction.id].feedback,
    'more',
    'the preference belongs to the stable conversation',
  )
  assert.equal(revised.ranking.diagnostics.relevanceMore, 1)
  await call(reader, 'preferences', 'PUT', {
    notifications: 'participating',
    mutedActors: [writer.id],
    mutedTopics: [],
  })
  assert.ok(!(await feed(reader)).items.some((e) => e.id === correction.id), 'relevance cannot bypass a mute')
})

test('excluded positive preferences do not consume the eligible relevance recall budget', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    noisy = await identity(reader.org)
  const target = await publish(writer)
  for (let n = 0; n < 3; n++) await publish(writer)
  await call(reader, `events/${target.id}/relevance`, 'PUT', { value: 'more' })
  await pool.query(
    `WITH fixtures AS (SELECT gen_random_uuid() AS id FROM generate_series(1,105)),
    inserted AS (INSERT INTO events(organization_id,id,actor_id,kind,content,topics,request_hash,search_text,conversation_id)
    SELECT $1,id,$2,'post','[{"type":"text","text":"Synthetic excluded preference fixture."}]'::jsonb,
    ARRAY['hidden'],id::text,'Synthetic excluded fixture',id FROM fixtures RETURNING organization_id,id)
    INSERT INTO conversation_states(organization_id,actor_id,conversation_id,relevance,relevance_updated_at)
    SELECT organization_id,$3,id,'more',now() FROM inserted`,
    [reader.org, noisy.id, reader.id],
  )
  await call(reader, 'preferences', 'PUT', { notifications: 'participating', mutedActors: [], mutedTopics: ['hidden'] })
  const selected = await feed(reader)
  assert.ok(
    selected.items.some((e) => e.id === target.id),
    'the first 105 muted preferences cannot hide an older eligible choice',
  )
  assert.equal(selected.ranking.diagnostics.relevanceMore, 1)
})

test('a genuinely new contribution resets discovery repetition without moving an existing selection', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    other = await identity(reader.org)
  const story = await publish(writer)
  for (let n = 0; n < 5; n++) await feed(reader)
  const quiet = await publish(other)
  const before = await feed(reader)
  assert.equal(before.items[0].id, quiet.id)
  // Skipped five times, the story stays down until the reader opens it; then new evidence starts fresh.
  await call(reader, `events/${story.id}/reading`, 'POST', { dwellSeconds: 3, opened: true })
  const state = await call(reader, `events/${story.id}/conversation`)
  const update = await publish(writer, { kind: 'reply', parentId: story.id })
  const resumed = await feed(reader)
  assert.equal(resumed.items[0].id, story.id, 'new evidence must not carry the penalty for earlier versions')
  assert.equal(resumed.highlights[story.id].id, update.id)
  const repeated = await feed(reader)
  assert.ok(repeated.explanations[story.id].score! < resumed.explanations[story.id].score!)
  const frozen = await feed(reader, `session=${before.ranking.sessionId}`)
  assert.deepEqual(
    frozen.items.map((e) => e.id),
    before.items.map((e) => e.id),
  )
  assert.deepEqual(frozen.highlights, before.highlights)
  const correction = await publish(writer, {
    supersedesId: story.id,
    correctionReason: 'The current finding has a corrected evidence window.',
  })
  const corrected = await feed(reader)
  assert.equal(corrected.items[0].id, correction.id)
  assert.ok(corrected.explanations[correction.id].score! > resumed.explanations[story.id].score! * 0.9)
  const after = await call(reader, `events/${story.id}/conversation`)
  for (const key of ['readSequence', 'subscribed', 'acknowledgementCount']) assert.deepEqual(after[key], state[key])
})

test('discovery falls back past muted, own and deleted-parent replies without learning their activity', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    muted = await identity(reader.org)
  const story = await publish(writer)
  for (let n = 0; n < 3; n++) await publish(writer)
  const visible = await publish(writer, { kind: 'reply', parentId: story.id })
  await pool.query("UPDATE events SET created_at=now()-interval '40 days' WHERE organization_id=$1 AND id=$2", [
    reader.org,
    story.id,
  ])
  await pool.query("UPDATE events SET created_at=now()-interval '7 days' WHERE organization_id=$1 AND id=$2", [
    reader.org,
    visible.id,
  ])
  await call(reader, 'preferences', 'PUT', {
    notifications: 'participating',
    mutedActors: [muted.id],
    mutedTopics: ['noise'],
  })
  async function unchanged() {
    const selection = await feed(reader)
    assert.ok(
      selection.items.some((e) => e.id === story.id),
      'the eligible earlier reply must recall its old root',
    )
    assert.equal(selection.highlights[story.id].id, visible.id)
    assert.ok(selection.explanations[story.id].score! < 0.3, 'excluded replies cannot add fresh activity')
  }
  await unchanged()
  await publish(writer, { kind: 'reply', parentId: story.id, topics: ['noise'] })
  await unchanged()
  await publish(muted, { kind: 'reply', parentId: story.id })
  await unchanged()
  const own = await publish(reader, { kind: 'reply', parentId: story.id })
  // A fresh own reply leads as "You just posted" for an hour; past that it supplies no discovery activity.
  assert.equal((await feed(reader)).explanations[story.id].reasons[0].code, 'authored')
  await pool.query("UPDATE events SET created_at=now()-interval '2 hours' WHERE organization_id=$1 AND id=$2", [
    reader.org,
    own.id,
  ])
  await unchanged()
  const parent = await publish(writer, { kind: 'reply', parentId: story.id })
  await publish(writer, { kind: 'reply', parentId: parent.id })
  await call(writer, `events/${parent.id}`, 'DELETE')
  await unchanged()
  const otherReader = await identity(reader.org)
  assert.equal((await feed(otherReader)).highlights[story.id].id, own.id, 'mutes and ownership stay reader-specific')
})

test('shared feed prioritizes exact questions/Ask answers, groups revisions, ignores likes and lets read items leave direct tier', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    outsider = await identity()
  const agent = await call(reader, 'people', 'POST', {
    name: 'Builder · synthetic',
    kind: 'agent',
    role: 'member',
    agent: { responsibleActorId: reader.id, client: 'fixture', instance: 'builder-fixture', environment: 'local' },
  })
  const issued = await call(reader, `people/${agent.id}/tokens`, 'POST', {})
  const responder = { org: reader.org, id: agent.id, headers: { authorization: `Bearer ${issued.token}` } }
  await call(reader, `people/${agent.id}/ask`, 'PUT', { active: true })
  const root = await publish(writer),
    subscribed = await publish(writer),
    followed = await publish(writer)
  await call(reader, `people/${writer.id}/follow`, 'PUT', { active: true })
  await call(reader, `events/${subscribed.id}/conversation`, 'PUT', {
    subscribed: true,
    readSequence: subscribed.sequence,
  })
  const change = await publish(writer, { kind: 'reply', parentId: subscribed.id })
  const question = await publish(writer, { kind: 'question', mentions: [reader.id] })
  const ask = await publish(reader, { kind: 'reply', parentId: root.id, ask: { targetActorId: agent.id } })
  const { delivery: job } = await call(responder, 'asks/claim', 'POST', {})
  const answer = await call(responder, `asks/${job.id}/answer`, 'POST', {
    lease: job.lease,
    text: 'Synthetic answer based only on the local fixture.',
  })
  const revision = await publish(writer, {
    supersedesId: followed.id,
    correctionReason: 'Correct the synthetic sample.',
  })
  await call(reader, `events/${revision.id}/like`, 'PUT', { active: true })
  const result = await feed(reader)
  assert.equal(result.ranking.policy, 'attention-v16')
  // The personal lane is newest first: the followed author's fresh revision, the answer, the question, the update.
  assert.deepEqual(
    result.items.slice(0, 4).map((e) => e.id),
    [revision.id, root.id, question.id, subscribed.id],
  )
  assert.equal(result.explanations[revision.id].reasons[0].code, 'followed')
  assert.equal(result.explanations[root.id].reasons[0].code, 'ask_answer')
  assert.equal(result.explanations[root.id].reasons[0].eventId, answer.event.id)
  assert.equal(result.highlights[root.id].id, answer.event.id)
  assert.deepEqual(result.highlights[root.id].content, answer.event.content)
  assert.equal(answer.event.parentId, ask.id)
  assert.equal(result.explanations[subscribed.id].reasons[0].eventId, change.id)
  assert.ok(!result.items.some((e) => e.id === followed.id))
  assert.equal(new Set(result.items.map((e) => e.conversationId)).size, result.items.length)
  await call(reader, `events/${root.id}/conversation`, 'PUT', { readSequence: answer.event.sequence })
  await call(reader, `events/${question.id}/conversation`, 'PUT', { readSequence: question.sequence })
  const next = await feed(reader)
  assert.notEqual(next.explanations[root.id]?.reasons[0].code, 'ask_answer')
  assert.notEqual(next.explanations[question.id]?.reasons[0].code, 'direct_question')
  assert.equal(
    (await app.inject({ url: `/v1/feed?session=${result.ranking.sessionId}`, headers: writer.headers })).statusCode,
    404,
  )
  assert.equal(
    (await app.inject({ url: `/v1/feed?session=${result.ranking.sessionId}`, headers: outsider.headers })).statusCode,
    404,
  )
  assert.equal((await app.inject('/v1/feed')).statusCode, 401)
  for (const query of ['after=0', 'limit=51', 'after=-1', 'session=bad', 'q=secret', `actorId=${writer.id}`])
    assert.equal((await app.inject({ url: `/v1/feed?${query}`, headers: reader.headers })).statusCode, 400)
})
test('session order survives new activity; mutes/deletion/supersession remove live entries and revocation denies access', async () => {
  const reader = await identity(randomUUID(), 'member'),
    a = await identity(reader.org),
    b = await identity(reader.org)
  const roots = []
  for (let n = 0; n < 3; n++) {
    roots.push(await publish(a))
    roots.push(await publish(b))
  }
  const full = await feed(reader)
  const first = await feed(reader, `session=${full.ranking.sessionId}&limit=1`)
  assert.equal(first.nextCursor, '0')
  const newcomer = await publish(a)
  const before = await pool.query(
    'SELECT read_sequence FROM conversation_states WHERE organization_id=$1 AND actor_id=$2',
    [reader.org, reader.id],
  )
  assert.equal(before.rowCount, 0, 'read-only feed must not advance conversation positions')
  const continued = await feed(reader, `session=${full.ranking.sessionId}&after=0&limit=50`)
  assert.deepEqual(
    continued.items.map((e) => e.id),
    full.items.slice(1).map((e) => e.id),
  )
  assert.ok(!continued.items.some((e) => e.id === newcomer.id))
  const removed = full.items[1]
  await call(removed.actor.id === a.id ? a : b, `events/${removed.id}`, 'DELETE')
  const corrected = full.items[2]
  await publish(corrected.actor.id === a.id ? a : b, {
    supersedesId: corrected.id,
    correctionReason: 'Synthetic correction.',
  })
  const filtered = await feed(reader, `session=${full.ranking.sessionId}&after=0&limit=50`)
  assert.ok(!filtered.items.some((e) => e.id === removed.id || e.id === corrected.id))
  await call(reader, 'preferences', 'PUT', { notifications: 'participating', mutedActors: [b.id], mutedTopics: [] })
  const muted = await feed(reader, `session=${full.ranking.sessionId}&limit=50`)
  assert.ok(muted.items.every((e) => e.actor.id !== b.id))
  await pool.query("UPDATE feed_sessions SET expires_at=now()-interval '1 second' WHERE organization_id=$1 AND id=$2", [
    reader.org,
    full.ranking.sessionId,
  ])
  assert.equal(
    (await app.inject({ url: `/v1/feed?session=${full.ranking.sessionId}`, headers: reader.headers })).statusCode,
    410,
  )
  const fresh = await feed(reader)
  await call(a, `people/${reader.id}/active`, 'PUT', { active: false })
  assert.ok(
    [401, 403].includes(
      (await app.inject({ url: `/v1/feed?session=${fresh.ranking.sessionId}`, headers: reader.headers })).statusCode,
    ),
  )
})
test('retrieval survives a noisy author; source dates, muted topics, independent readers and bounded session retention', async () => {
  const reader = await identity(),
    scout = await identity(reader.org),
    builder = await identity(reader.org),
    otherReader = await identity(reader.org, 'reader')
  const quiet = await publish(builder)
  for (let n = 0; n < 110; n++) await publish(scout)
  const old = await publish(builder, {
    origin: {
      system: 'fixture',
      externalId: 'old',
      url: 'https://example.com/old',
      revision: '1',
      publishedAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
      capturedAt: '2026-10-30T00:00:00.000Z',
    },
  })
  const sensitive = await publish(builder, { topics: ['Muted'] })
  await call(reader, 'preferences', 'PUT', { notifications: 'none', mutedActors: [], mutedTopics: ['muted'] })
  await call(reader, `people/${builder.id}/follow`, 'PUT', { active: true })
  const result = await feed(reader)
  assert.ok(
    result.items.some((e) => e.id === quiet.id),
    'per-author retrieval must recover the quiet author',
  )
  assert.ok(!result.items.some((e) => e.id === sensitive.id))
  assert.ok(result.items.findIndex((e) => e.id === quiet.id) < result.items.findIndex((e) => e.id === old.id))
  assert.ok(Object.values(result.ranking.diagnostics).every((n) => Number.isFinite(n)))
  const other = await feed(otherReader)
  assert.ok(
    other.items.some((e) => e.id === sensitive.id),
    'one reader mute does not affect another',
  )
  assert.equal(other.explanations[quiet.id].reasons[0].code, 'discovery')
  let latest = result
  for (let n = 0; n < 22; n++) latest = await feed(reader)
  assert.equal(
    (
      await pool.query('SELECT count(*)::int AS n FROM feed_sessions WHERE organization_id=$1 AND actor_id=$2', [
        reader.org,
        reader.id,
      ])
    ).rows[0].n,
    20,
    'twenty selections are kept for telemetry',
  )
  // Only the five most recent selections count skips, so keeping more history never pushes a story further down.
  assert.ok(Object.values(latest.explanations).every((x) => (x.unopened ?? 0) <= 5))
})

test('a removed or muted reason never survives through a highlight or a weaker frozen reason', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  const root = await publish(reader)
  await call(reader, `events/${root.id}/conversation`, 'PUT', { subscribed: true, readSequence: root.sequence })
  const reply = await publish(writer, {
    kind: 'reply',
    parentId: root.id,
    content: [{ type: 'text', text: 'Private-to-this-fixture explanation marker.' }],
  })
  const result = await feed(reader)
  assert.equal(result.highlights[root.id].id, reply.id)
  await call(reader, 'preferences', 'PUT', {
    notifications: 'participating',
    mutedActors: [writer.id],
    mutedTopics: [],
  })
  const next = await feed(reader, `session=${result.ranking.sessionId}`)
  assert.ok(!next.items.some((e) => e.id === root.id))
  assert.ok(!JSON.stringify(next).includes(reply.id))
  assert.ok(!JSON.stringify(next).includes('Private-to-this-fixture'))
  await call(reader, 'preferences', 'PUT', { notifications: 'participating', mutedActors: [], mutedTopics: [] })
  const fresh = await feed(reader)
  await call(writer, `events/${reply.id}`, 'DELETE')
  const deleted = await feed(reader, `session=${fresh.ranking.sessionId}`)
  assert.ok(!deleted.items.some((e) => e.id === root.id))
  assert.deepEqual(deleted.highlights, {})
  const status = await call(reader, `feed/${fresh.ranking.sessionId}/status`)
  assert.equal(status.available, false, 'deletion is not a new publication count')
  const newcomer = await publish(writer)
  assert.equal((await call(reader, `feed/${fresh.ranking.sessionId}/status`)).available, true)
  assert.ok(!(await feed(reader, `session=${fresh.ranking.sessionId}`)).items.some((e) => e.id === newcomer.id))
})

test('muted recent publications cannot exhaust an author slot or hide an earlier subscribed update', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    muted = await identity(reader.org)
  const visibleRoot = await publish(writer)
  for (let n = 0; n < 3; n++) await publish(writer, { topics: ['Hidden'] })
  await call(reader, 'preferences', 'PUT', {
    notifications: 'participating',
    mutedActors: [muted.id],
    mutedTopics: ['hidden'],
  })
  await call(reader, `people/${writer.id}/follow`, 'PUT', { active: true })
  const selected = await feed(reader)
  assert.ok(
    selected.items.some((e) => e.id === visibleRoot.id),
    'filter muted roots before applying the per-author budget',
  )
  const root = await publish(reader)
  await call(reader, `events/${root.id}/conversation`, 'PUT', { subscribed: true, readSequence: root.sequence })
  const change = await publish(writer, { kind: 'reply', parentId: root.id })
  await publish(muted, { kind: 'reply', parentId: root.id })
  const next = await feed(reader)
  assert.equal(next.explanations[root.id].reasons[0].code, 'subscribed')
  assert.equal(next.explanations[root.id].reasons[0].eventId, change.id)
})

test('a corrected question that no longer mentions the reader falls back to its real follow relationship', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  const question = await publish(writer, { kind: 'question', mentions: [reader.id] })
  await call(reader, `people/${writer.id}/follow`, 'PUT', { active: true })
  const corrected = await publish(writer, {
    kind: 'question',
    supersedesId: question.id,
    correctionReason: 'Make this a general question.',
    mentions: [],
  })
  const result = await feed(reader)
  assert.ok(result.items.some((e) => e.id === corrected.id))
  assert.equal(result.explanations[corrected.id].reasons[0].code, 'followed')
  assert.ok(!result.explanations[corrected.id].reasons.some((r) => r.code === 'direct_question'))
})

test('an empty reading session has no continuation ordinal', async () => {
  const reader = await identity()
  const empty = await feed(reader)
  assert.equal(empty.nextCursor, null)
  assert.equal(
    (await app.inject({ url: `/v1/feed?session=${empty.ranking.sessionId}&after=0`, headers: reader.headers }))
      .statusCode,
    400,
  )
})
test('discovery keeps content beyond the window, surfaces active old conversations and records telemetry', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    other = await identity(reader.org)
  const stale = await publish(writer),
    quiet = await publish(writer)
  await pool.query("UPDATE events SET created_at=now()-interval '40 days' WHERE organization_id=$1", [reader.org])
  const cold = await feed(reader)
  assert.deepEqual(
    cold.items.map((e) => e.id).sort(),
    [stale.id, quiet.id].sort(),
    'a cold reader still sees roots older than the window',
  )
  const reply = await publish(other, { kind: 'reply', parentId: stale.id })
  const revived = await feed(reader)
  assert.equal(revived.items[0].id, stale.id, 'a fresh reply revives an old conversation')
  assert.equal(revived.explanations[stale.id].reasons[0].code, 'discovery')
  assert.equal(revived.highlights[stale.id].id, reply.id)
  assert.ok((revived.explanations[stale.id].score ?? 0) > (revived.explanations[quiet.id].score ?? 0))
  assert.equal(revived.ranking.diagnostics.active, 1)
  assert.equal(revived.ranking.diagnostics.seen, 1, 'only the unchanged story keeps its earlier impressions')
  const sessions = await pool.query(
    'SELECT served,diagnostics FROM feed_sessions WHERE organization_id=$1 AND actor_id=$2 ORDER BY created_at DESC',
    [reader.org, reader.id],
  )
  assert.equal(sessions.rows[0].served, 1)
  assert.equal(sessions.rows[0].diagnostics.candidates, revived.ranking.diagnostics.candidates)
  await call(reader, `events/${stale.id}/like`, 'PUT', { active: true })
  const { feedTelemetry } = await import('@opentimeline/events/service')
  const report = await feedTelemetry(pool, 1)
  assert.ok(report.ok)
  const org = report.value.find((r) => r.organization === reader.org)
  assert.ok(org && org.sessions === 2 && org.readers === 1)
  assert.equal(org.outcomes.discovery.served, 4)
  assert.equal(org.outcomes.discovery.engaged, 2, 'the liked conversation counts once per selection that served it')
  assert.ok(org.retrieval.elapsedMs.avg >= 0)
})

test('only a reader’s own reversible recent signals learn topics, and old matching roots enter recall', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    other = await identity(reader.org)
  const matching = await publish(writer, { topics: ['QA'] }),
    unrelated = await publish(other, { topics: ['billing'] })
  // Move the matching root beyond the regular per-author recall budget.
  for (let n = 0; n < 3; n++) await publish(writer, { topics: ['misc'] })
  const signal = await publish(other, { kind: 'reply', parentId: matching.id, topics: ['QA'] })
  await pool.query("UPDATE events SET created_at=now()-interval '40 days' WHERE organization_id=$1 AND id=$2", [
    reader.org,
    signal.id,
  ])
  await call(other, `events/${matching.id}/save`, 'PUT', { active: true })
  const cold = await feed(reader)
  assert.ok(Object.values(cold.explanations).every((e) => !e.interests))
  assert.ok(!cold.items.some((e) => e.id === matching.id), 'outside ordinary author slots and active reply recall')
  await call(reader, `events/${signal.id}/save`, 'PUT', { active: true })
  const learned = await feed(reader)
  assert.ok(learned.items.some((e) => e.id === matching.id))
  assert.deepEqual(learned.explanations[matching.id].interests, ['qa'])
  assert.equal(learned.explanations[unrelated.id].interests, undefined)
  // Frozen pages retain their captured explanation; a fresh selection forgets removed signals.
  await call(reader, `events/${signal.id}/save`, 'PUT', { active: false })
  assert.deepEqual((await feed(reader, `session=${learned.ranking.sessionId}`)).explanations[matching.id].interests, [
    'qa',
  ])
  const reset = await feed(reader)
  assert.ok(Object.values(reset.explanations).every((e) => !e.interests))
  await call(reader, `events/${signal.id}/like`, 'PUT', { active: true })
  await pool.query("UPDATE signals SET created_at=now()-interval '31 days' WHERE organization_id=$1 AND actor_id=$2", [
    reader.org,
    reader.id,
  ])
  assert.ok(Object.values((await feed(reader)).explanations).every((e) => !e.interests))
  await call(reader, `events/${signal.id}/like`, 'PUT', { active: false })
  await call(reader, `events/${signal.id}/save`, 'PUT', { active: true })
  await call(reader, 'preferences', 'PUT', { notifications: 'participating', mutedActors: [], mutedTopics: ['qa'] })
  assert.ok(!JSON.stringify(await feed(reader)).includes('"interests":["qa"]'))
})

test('a new followed-conversation update is not buried behind four old unread Ask answers', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  const actor = await call(reader, 'people', 'POST', {
    name: 'Synthetic responder',
    kind: 'agent',
    role: 'member',
    agent: { responsibleActorId: reader.id, client: 'fixture', instance: 'freshness-regression', environment: 'local' },
  })
  await call(reader, `people/${actor.id}/ask`, 'PUT', { active: true })
  const issued = await call(reader, `people/${actor.id}/tokens`, 'POST', {})
  const responder = { org: reader.org, id: actor.id, headers: { authorization: `Bearer ${issued.token}` } }
  for (let n = 0; n < 4; n++) {
    const root = await publish(writer)
    await publish(reader, { kind: 'reply', parentId: root.id, ask: { targetActorId: actor.id } })
    const { delivery } = await call(responder, 'asks/claim', 'POST', {})
    await call(responder, `asks/${delivery.id}/answer`, 'POST', {
      lease: delivery.lease,
      text: 'An older synthetic answer, still unread.',
    })
  }
  const fresh = await publish(writer, { topics: ['ux', 'conversation'] })
  await call(reader, `events/${fresh.id}/like`, 'PUT', { active: true })
  await call(reader, `events/${fresh.id}/save`, 'PUT', { active: true })
  await call(reader, `events/${fresh.id}/conversation`, 'PUT', { subscribed: true, readSequence: fresh.sequence })
  const change = await publish(writer, { kind: 'reply', parentId: fresh.id })
  const before = await pool.query(
    'SELECT conversation_id,read_sequence FROM conversation_states WHERE organization_id=$1 AND actor_id=$2 ORDER BY conversation_id',
    [reader.org, reader.id],
  )
  const selected = await feed(reader)
  assert.equal(selected.items[0].id, fresh.id, 'fresh personal activity should lead older unread personal activity')
  assert.equal(selected.explanations[fresh.id].reasons[0].eventId, change.id)
  assert.equal(
    selected.items.filter((e) => selected.explanations[e.id].reasons[0].code === 'ask_answer').length,
    4,
    'old answers remain available and unread',
  )
  assert.deepEqual(
    (
      await pool.query(
        'SELECT conversation_id,read_sequence FROM conversation_states WHERE organization_id=$1 AND actor_id=$2 ORDER BY conversation_id',
        [reader.org, reader.id],
      )
    ).rows,
    before.rows,
  )
})

test('Immersive ranks rendered evidence and freezes its order independently of the classic policy', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    outsider = await identity()
  const question = await publish(writer, { kind: 'question', mentions: [reader.id] })
  const data = await publish(writer, {
    content: [
      { type: 'text', text: 'Synthetic comparison using native tabular evidence.' },
      { type: 'table', title: 'Measurements', columns: ['Count'], rows: [[3]], source: { label: 'Fixture' } },
    ],
  })
  const plain = await publish(writer)
  const classic = await feed(reader)
  const first = await feed(reader, 'surface=immersive&limit=1')
  const sessionId = first.ranking.sessionId
  assert.equal(classic.ranking.policy, 'attention-v16')
  assert.equal(classic.explanations[data.id].media, undefined)
  assert.equal(first.ranking.policy, 'attention-immersive-v1')
  assert.equal(first.items[0].id, question.id)
  assert.equal((await call(reader, `feed/${sessionId}/status`)).expired, false)
  assert.ok(first.nextCursor)
  const next = await feed(reader, `surface=immersive&session=${sessionId}&after=${first.nextCursor}`)
  assert.equal(next.ranking.policy, first.ranking.policy)
  assert.equal(next.ranking.sessionId, sessionId)
  assert.deepEqual(
    next.items.map((event) => event.id),
    [data.id, plain.id],
  )
  assert.equal(next.explanations[data.id].media, 'visual')
  const resumed = await feed(reader, `surface=immersive&session=${sessionId}`)
  assert.deepEqual(
    resumed.items.map((event) => event.id),
    [question.id, data.id, plain.id],
  )
  assert.equal(
    (
      await app.inject({
        url: `/v1/feed?surface=immersive&session=${classic.ranking.sessionId}`,
        headers: reader.headers,
      })
    ).statusCode,
    410,
  )
  assert.equal(
    (await app.inject({ url: `/v1/feed?surface=immersive&session=${sessionId}`, headers: outsider.headers }))
      .statusCode,
    404,
  )
})

test('the status endpoint offers refresh when a frozen selection belongs to the previous policy', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  await publish(writer)
  const selected = await feed(reader)
  await pool.query(
    "UPDATE feed_sessions SET policy='attention-v5' WHERE organization_id=$1 AND actor_id=$2 AND id=$3",
    [reader.org, reader.id, selected.ranking.sessionId],
  )
  const status = await call(reader, `feed/${selected.ranking.sessionId}/status`)
  assert.equal(status.expired, true)
})

test('reading is the reader’s own: tenant-scoped, bounded, and it lets a skipped update step aside until opened', async () => {
  const reader = await identity(),
    writer = await identity(reader.org),
    asker = await identity(reader.org),
    outsider = await identity()
  const question = await publish(asker, { kind: 'question', mentions: [reader.id] })
  const story = await publish(writer)
  await call(reader, `events/${story.id}/conversation`, 'PUT', { subscribed: true, readSequence: story.sequence })
  const update = await publish(writer, { kind: 'reply', parentId: story.id })
  const order = async () => {
    const selected = await feed(reader)
    return { ids: selected.items.map((e) => e.id), selected }
  }
  assert.deepEqual((await order()).ids.slice(0, 2), [story.id, question.id], 'the newest personal update leads')
  await feed(reader)
  await feed(reader)
  const skipped = await order()
  assert.deepEqual(skipped.ids.slice(0, 2), [question.id, story.id], 'served three times unopened, it steps aside')
  assert.equal(skipped.selected.explanations[story.id].reasons[0].code, 'subscribed')
  assert.equal(skipped.selected.explanations[story.id].unopened, 3)
  assert.equal(skipped.selected.explanations[question.id].unopened, undefined)

  const outside = await app.inject({
    url: `/v1/events/${update.id}/reading`,
    method: 'POST',
    headers: outsider.headers,
    payload: { dwellSeconds: 5, opened: true },
  })
  assert.equal(outside.statusCode, 404, 'another organization’s story is not found')
  const invalid = await app.inject({
    url: `/v1/events/${update.id}/reading`,
    method: 'POST',
    headers: reader.headers,
    payload: { dwellSeconds: 601 },
  })
  assert.equal(invalid.statusCode, 400)

  const opened = await call(reader, `events/${update.id}/reading`, 'POST', { dwellSeconds: 4, opened: true })
  assert.equal(opened.conversationId, story.id)
  assert.equal(opened.opens, 1)
  assert.deepEqual((await order()).ids.slice(0, 2), [story.id, question.id], 'opening it brings the update back')
  const reached = await call(reader, `events/${update.id}/reading`, 'POST', {
    dwellSeconds: 4,
    deepestSequence: '999999999',
  })
  assert.equal(reached.deepestSequence, update.sequence, 'the furthest contribution is clamped to the story')
  const read = await order()
  assert.equal(read.ids[0], question.id, 'once read, the update steps aside; the question for you stays')
  assert.equal(read.selected.explanations[story.id].reasons[0].code, 'subscribed')
  assert.equal(read.selected.explanations[story.id].seen, true)
  for (let n = 0; n < 6; n++) await call(reader, `events/${story.id}/reading`, 'POST', { dwellSeconds: 600 })
  const capped = await call(reader, `events/${story.id}/reading`, 'POST', { dwellSeconds: 600 })
  assert.equal(capped.dwellSeconds, 3600, 'a day of reading is capped at an hour')
  const state = await pool.query('SELECT count(*)::int AS n FROM reading_engagement WHERE organization_id=$1', [
    reader.org,
  ])
  assert.equal(state.rows[0].n, 1, 'one row per reader, story and day')
})

test('engaged reading and own replies teach topics, while own stories and short visits do not', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  const read = await publish(writer, { topics: ['latency'] }),
    replied = await publish(writer, { topics: ['billing'] }),
    glanced = await publish(writer, { topics: ['fonts'] }),
    own = await publish(reader, { topics: ['secrets'] })
  await call(reader, `events/${read.id}/reading`, 'POST', { dwellSeconds: 25, opened: true })
  await call(reader, `events/${glanced.id}/reading`, 'POST', { dwellSeconds: 5, opened: true })
  await call(reader, `events/${own.id}/reading`, 'POST', { dwellSeconds: 300, opened: true })
  await publish(reader, { kind: 'reply', parentId: replied.id })
  const matches = await Promise.all(
    ['latency', 'billing', 'fonts', 'secrets'].map((topic) => publish(writer, { topics: [topic] })),
  )
  const selected = await feed(reader)
  const learned = matches.map((m) => selected.explanations[m.id]?.interests ?? [])
  assert.deepEqual(learned, [['latency'], ['billing'], [], []])
})

test('time on other people’s contributions teaches authors; the reader can turn reading off and forget it', async () => {
  const reader = await identity(),
    favourite = await identity(reader.org),
    stranger = await identity(reader.org),
    outsider = await identity()
  const story = await publish(stranger)
  const reply = await publish(favourite, { kind: 'reply', parentId: story.id })
  const mine = await publish(reader, { kind: 'reply', parentId: story.id })
  const foreign = await publish(outsider)
  const credited = await call(reader, `events/${story.id}/reading`, 'POST', {
    dwellSeconds: 30,
    opened: true,
    contributions: [
      { sequence: reply.sequence, seconds: 100 },
      { sequence: reply.sequence, seconds: 80 },
      { sequence: mine.sequence, seconds: 60 },
      { sequence: foreign.sequence, seconds: 60 },
    ],
  })
  assert.equal(credited.recorded, true)
  assert.equal(credited.contributions, 1, 'only another person’s contribution in this story earns time')
  const stored = await pool.query(
    'SELECT event_id,seconds FROM reading_contributions WHERE organization_id=$1 AND actor_id=$2',
    [reader.org, reader.id],
  )
  assert.deepEqual(stored.rows, [{ event_id: reply.id, seconds: 180 }])

  const fromFavourite = await publish(favourite),
    fromStranger = await publish(stranger)
  const selected = await feed(reader)
  // Scores are compared before author diversity, which the reader's own fresh reply would otherwise dominate.
  const lift = selected.explanations[fromFavourite.id].score! / selected.explanations[fromStranger.id].score!
  assert.ok(lift > 1.2 && lift < 1.3, `the read author is lifted by a bounded factor (got ${lift})`)
  assert.equal(selected.explanations[fromFavourite.id].readAuthor, true)
  assert.equal(selected.explanations[fromStranger.id].readAuthor, undefined)

  const current = await call(reader, 'preferences')
  assert.equal(current.readingSignals, undefined, 'reading is on by default')
  const off = await call(reader, 'preferences', 'PUT', { ...current, readingSignals: false })
  assert.equal(off.readingSignals, false)
  for (const table of ['reading_engagement', 'reading_contributions'])
    assert.equal(
      (
        await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE organization_id=$1 AND actor_id=$2`, [
          reader.org,
          reader.id,
        ])
      ).rows[0].n,
      0,
      `turning reading off forgets ${table}`,
    )
  const ignored = await call(reader, `events/${story.id}/reading`, 'POST', {
    dwellSeconds: 30,
    opened: true,
    contributions: [{ sequence: reply.sequence, seconds: 30 }],
  })
  assert.deepEqual(ignored, { conversationId: story.id, recorded: false })
  const older = await call(reader, 'preferences', 'PUT', {
    notifications: 'mentions',
    mutedActors: [],
    mutedTopics: [],
  })
  assert.equal(older.readingSignals, false, 'a client that does not know the setting keeps it')
  assert.equal(older.notifications, 'mentions')
  const after = await feed(reader)
  assert.equal(after.explanations[fromFavourite.id].readAuthor, undefined, 'forgotten reading no longer lifts anyone')
  const on = await call(reader, 'preferences', 'PUT', { ...older, readingSignals: true })
  assert.equal(on.readingSignals, true)
  assert.equal((await call(reader, `events/${story.id}/reading`, 'POST', { dwellSeconds: 1 })).recorded, true)
})

test('a person’s own post or reply leads their For you for an hour; agents do not get the lane', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  const question = await publish(writer, { kind: 'question', mentions: [reader.id] })
  const story = await publish(writer)
  const mine = await publish(reader)
  const first = await feed(reader)
  assert.equal(first.items[0].id, mine.id, 'your new post comes first, above a question for you')
  assert.equal(first.explanations[mine.id].reasons[0].code, 'authored')
  assert.ok(first.items.some((e) => e.id === question.id))
  const reply = await publish(reader, { kind: 'reply', parentId: story.id })
  const replied = await feed(reader)
  assert.equal(replied.items[0].id, story.id, 'the story you just replied to comes first')
  assert.equal(replied.highlights[story.id].id, reply.id)
  await pool.query("UPDATE events SET created_at=now()-interval '2 hours' WHERE organization_id=$1 AND actor_id=$2", [
    reader.org,
    reader.id,
  ])
  const later = await feed(reader)
  for (const id of [mine.id, story.id])
    assert.notEqual(later.explanations[id]?.reasons[0].code, 'authored', 'after an hour it ranks like any story')

  const agent = await call(reader, 'people', 'POST', {
    name: 'Synthetic publisher',
    kind: 'agent',
    role: 'member',
    agent: { responsibleActorId: reader.id, client: 'fixture', instance: 'own-lane', environment: 'local' },
  })
  const issued = await call(reader, `people/${agent.id}/tokens`, 'POST', {})
  const bot = { org: reader.org, id: agent.id, headers: { authorization: `Bearer ${issued.token}` } }
  const posted = await publish(bot)
  const agentFeed = await feed(bot)
  assert.notEqual(agentFeed.explanations[posted.id]?.reasons[0].code, 'authored')
})

test('two pages of one selection can load at the same time', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  for (let n = 0; n < 6; n++) await publish(writer)
  const first = await call(reader, 'feed?limit=1')
  const page = () =>
    app.inject({
      url: `/v1/feed?session=${first.ranking.sessionId}&after=${first.nextCursor}&limit=1`,
      headers: reader.headers,
    })
  for (let round = 0; round < 5; round++) {
    const responses = await Promise.all([page(), page(), page()])
    assert.deepEqual(
      responses.map((r) => r.statusCode),
      [200, 200, 200],
      responses.map((r) => r.body).join('\n'),
    )
  }
})

test('turning reading off while reports are in flight leaves nothing behind', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  const story = await publish(writer)
  const base = { notifications: 'participating', mutedActors: [], mutedTopics: [] }
  for (let round = 0; round < 5; round++) {
    await call(reader, 'preferences', 'PUT', { ...base, readingSignals: true })
    await Promise.all([
      ...Array.from({ length: 4 }, () =>
        call(reader, `events/${story.id}/reading`, 'POST', {
          dwellSeconds: 5,
          contributions: [{ sequence: story.sequence, seconds: 5 }],
        }),
      ),
      call(reader, 'preferences', 'PUT', { ...base, readingSignals: false }),
    ])
    for (const table of ['reading_engagement', 'reading_contributions'])
      assert.equal(
        (
          await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE organization_id=$1 AND actor_id=$2`, [
            reader.org,
            reader.id,
          ])
        ).rows[0].n,
        0,
        `round ${round}: ${table} is empty once reading is off`,
      )
  }
})

test('a new story from an agent you operate reaches the top of your For you like a follow', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  const agent = await call(reader, 'people', 'POST', {
    name: 'Synthetic operated agent',
    kind: 'agent',
    role: 'member',
    agent: { responsibleActorId: reader.id, client: 'fixture', instance: 'operated', environment: 'local' },
  })
  const issued = await call(reader, `people/${agent.id}/tokens`, 'POST', {})
  const bot = { org: reader.org, id: agent.id, headers: { authorization: `Bearer ${issued.token}` } }
  const followed = await publish(writer)
  await call(reader, `events/${followed.id}/conversation`, 'PUT', { subscribed: true, readSequence: followed.sequence })
  await publish(writer, { kind: 'reply', parentId: followed.id })
  const report = await publish(bot)
  const answer = await publish(writer, { kind: 'reply', parentId: report.id })
  const selected = await feed(reader)
  assert.equal(selected.highlights[report.id].id, answer.id, 'the card previews the newest reply')
  assert.equal(selected.items[0].id, report.id, 'the newest personal item leads')
  assert.equal(selected.explanations[report.id].reasons[0].code, 'followed')
  assert.equal(selected.explanations[report.id].score, undefined, 'fresh follows sit in the personal lane')
  const other = await identity(reader.org)
  assert.notEqual((await feed(other)).explanations[report.id]?.reasons[0].code, 'followed', 'only its operator')
})
test('a story someone else illustrated is lifted in discovery and says so', async () => {
  const org = randomUUID()
  const reader = await identity(org),
    plainAuthor = await identity(org),
    chartAuthor = await identity(org)
  const chart = await publish(chartAuthor, {
    content: [
      { type: 'text', text: 'Retention moved this week. Synthetic numbers.' },
      {
        type: 'chart',
        chart: 'bar',
        title: 'Synthetic D1 retention',
        summary: 'Synthetic values only.',
        labels: ['Mon', 'Tue'],
        series: [{ name: 'D1', values: [40, 42] }],
        source: { label: 'Synthetic fixture' },
      },
    ],
  })
  const plain = await publish(plainAuthor, {
    content: [{ type: 'text', text: 'A newer synthetic finding, text only. No production data.' }],
  })
  const selected = await feed(reader)
  const order = selected.items.map((e) => e.conversationId)
  assert.ok(order.indexOf(chart.conversationId) < order.indexOf(plain.conversationId), 'the illustrated story leads')
  assert.equal(selected.explanations[chart.id].media, 'visual')
  assert.equal(selected.explanations[plain.id].media, undefined)
  assert.equal(
    (await feed(chartAuthor)).explanations[chart.id]?.media,
    undefined,
    'your own visual lifts nothing for you',
  )
  // A chart in a reply hidden under a deleted parent is not shown, so it lifts nothing.
  const hidden = await publish(plainAuthor, { content: [{ type: 'text', text: 'Synthetic story, text only.' }] })
  const parent = await publish(plainAuthor, { kind: 'reply', parentId: hidden.id })
  await publish(chartAuthor, {
    kind: 'reply',
    parentId: parent.id,
    content: chart.content.slice(1),
  })
  assert.equal((await feed(reader)).explanations[hidden.id].media, 'visual', 'a visible chart reply lifts it')
  await call(plainAuthor, `events/${parent.id}`, 'DELETE')
  assert.equal((await feed(reader)).explanations[hidden.id].media, undefined)
})

test('an Ask answer you already read stops leading For you, keeps its reason and stays unread', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  const agent = await call(reader, 'people', 'POST', {
    name: 'Builder · synthetic',
    kind: 'agent',
    role: 'member',
    agent: { responsibleActorId: reader.id, client: 'fixture', instance: 'builder-seen', environment: 'local' },
  })
  const issued = await call(reader, `people/${agent.id}/tokens`, 'POST', {})
  const responder = { org: reader.org, id: agent.id, headers: { authorization: `Bearer ${issued.token}` } }
  await call(reader, `people/${agent.id}/ask`, 'PUT', { active: true })
  const question = await publish(writer, { kind: 'question', mentions: [reader.id] })
  const root = await publish(writer)
  const ask = await publish(reader, { kind: 'reply', parentId: root.id, ask: { targetActorId: agent.id } })
  const { delivery } = await call(responder, 'asks/claim', 'POST', {})
  const answer = await call(responder, `asks/${delivery.id}/answer`, 'POST', {
    lease: delivery.lease,
    text: 'Synthetic answer based only on the local fixture.',
  })
  // The Ask itself is older than the hour in which the reader's own contributions lead.
  await pool.query(`UPDATE events SET created_at=now()-interval '2 hours' WHERE id=$1`, [ask.id])
  const before = await feed(reader)
  assert.deepEqual(
    before.items.slice(0, 2).map((e) => e.id),
    [root.id, question.id],
    'an unread answer leads, newest first',
  )
  assert.equal(before.explanations[root.id].reasons[0].code, 'ask_answer')

  await call(reader, `events/${answer.event.id}/reading`, 'POST', {
    dwellSeconds: 30,
    deepestSequence: answer.event.sequence,
    opened: true,
  })
  const after = await feed(reader)
  assert.equal(after.items[0].id, question.id, 'once read, it no longer leads; the question for you does')
  const explanation = after.explanations[root.id]
  assert.equal(explanation.reasons[0].code, 'ask_answer', 'it keeps its reason')
  assert.equal(explanation.seen, true)
  assert.equal(
    explanation.caughtUp,
    true,
    'the answer is the latest contribution, so the story waits after unread ones',
  )
  assert.equal(typeof explanation.score, 'number', 'it competes as a scored story')
  const state = await call(reader, `events/${root.id}/conversation`)
  assert.equal(state.unread, true, 'reading is not marking read')

  // Two days on, an unread answer no longer leads: discovery recalls its story like any other.
  const later = await publish(writer)
  const again = await publish(reader, { kind: 'reply', parentId: later.id, ask: { targetActorId: agent.id } })
  const next = await call(responder, 'asks/claim', 'POST', {})
  const old = await call(responder, `asks/${next.delivery.id}/answer`, 'POST', {
    lease: next.delivery.lease,
    text: 'An older synthetic answer.',
  })
  await pool.query(`UPDATE events SET created_at=now()-interval '49 hours' WHERE id=ANY($1::uuid[])`, [
    [again.id, old.event.id],
  ])
  const aged = await feed(reader)
  assert.equal(aged.explanations[later.id].reasons[0].code, 'discovery')
  assert.equal(typeof aged.explanations[later.id].score, 'number')
})
test('a story you marked read waits after the stories you have not read', async () => {
  const reader = await identity(),
    writer = await identity(reader.org)
  // The older story is unread; the newer one would lead on freshness alone.
  const unread = await publish(writer),
    read = await publish(writer)
  await call(reader, `events/${read.id}/conversation`, 'PUT', { readSequence: read.sequence })
  const selected = await feed(reader)
  assert.deepEqual(
    selected.items.map((e) => e.id),
    [unread.id, read.id],
  )
  assert.equal(selected.explanations[read.id].caughtUp, true)
  assert.equal(selected.explanations[unread.id].caughtUp, undefined)
})

test('a story’s replies can come best first for the reader: addressed to them, then unread by value, their own last', async () => {
  const org = randomUUID()
  const reader = await identity(org),
    author = await identity(org)
  const story = await publish(author)
  const mine = await publish(reader, { kind: 'reply', parentId: story.id })
  const toMe = await publish(author, { kind: 'reply', parentId: mine.id })
  const plain = await publish(author, { kind: 'reply', parentId: story.id })
  const titled = await publish(author, {
    kind: 'reply',
    parentId: story.id,
    presentation: { title: 'A synthetic finding that stands on its own' },
  })
  const latest = await call(reader, `events/${story.id}/replies?limit=3`)
  assert.deepEqual(
    latest.items.map((e: { id: string }) => e.id),
    [titled.id, plain.id, toMe.id],
    'without order, replies stay newest first',
  )
  const best = await call(reader, `events/${story.id}/replies?order=relevant&limit=10`)
  assert.deepEqual(
    best.items.map((e: { id: string }) => e.id),
    [toMe.id, titled.id, plain.id, mine.id],
  )
  assert.equal(best.nextCursor, null)
  // Another reader meets the same replies in their own order: nothing in them is addressed to that reader.
  const other = await call(author, `events/${story.id}/replies?order=relevant&limit=2`)
  assert.deepEqual(
    other.items.map((e: { id: string }) => e.id),
    [mine.id, titled.id],
  )
  // A deleted reply spends no best-first slot, while the time-ordered list keeps its tombstone.
  await call(author, `events/${titled.id}`, 'DELETE')
  const kept = await call(reader, `events/${story.id}/replies?order=relevant&limit=10`)
  assert.deepEqual(
    kept.items.map((e: { id: string }) => e.id),
    [toMe.id, plain.id, mine.id],
  )
  assert.ok(
    (await call(reader, `events/${story.id}/replies?limit=10`)).items.some((e: { id: string }) => e.id === titled.id),
  )
})

test('best replies give useful nested evidence room without showing muted replies or changing chronology', async () => {
  const reader = await identity(),
    author = await identity(reader.org),
    muted = await identity(reader.org)
  const story = await publish(author)
  const first = await publish(author, {
    kind: 'reply',
    parentId: story.id,
    content: [
      {
        type: 'text',
        text: `\n  **[Readback still needs verification](https://example.test/${'a'.repeat(160)})**\nA second line with details.`,
      },
    ],
  })
  const table = {
    type: 'table' as const,
    title: 'Test outcomes',
    columns: ['Case', 'Result'],
    rows: [['Retry', 'Passed']],
    source: { label: 'Integration test' },
  }
  const nested = await publish(author, { kind: 'reply', parentId: first.id, content: [table] })
  const direct = await publish(author, { kind: 'reply', parentId: story.id, content: [table] })
  const noise = await publish(muted, { kind: 'reply', parentId: first.id, content: [table] })
  await call(reader, 'preferences', 'PUT', {
    notifications: 'participating',
    mutedActors: [muted.id],
    mutedTopics: [],
  })
  const best = await call(reader, `events/${story.id}/replies?order=relevant&limit=2`)
  assert.deepEqual(
    best.items.map((e: { id: string }) => e.id),
    [nested.id, direct.id],
  )
  assert.deepEqual(best.replyParents, {
    [first.id]: { author: first.actor.name, label: 'Readback still needs verification' },
  })
  const latest = await call(reader, `events/${story.id}/replies?limit=3`)
  assert.deepEqual(
    latest.items.map((e: { id: string }) => e.id),
    [noise.id, direct.id, nested.id],
  )
  assert.equal(latest.replyParents, undefined)

  const mutedParent = await publish(muted, {
    kind: 'reply',
    parentId: story.id,
    presentation: { title: 'The reader muted this parent' },
  })
  const deletedParent = await publish(author, {
    kind: 'reply',
    parentId: story.id,
    presentation: { title: 'The author deleted this parent' },
  })
  const titledParent = await publish(author, {
    kind: 'reply',
    parentId: story.id,
    presentation: { title: 'Review release_candidate_2' },
  })
  const replies = await Promise.all(
    [mutedParent, deletedParent, titledParent].map((parent) =>
      publish(author, { kind: 'reply', parentId: parent.id, content: [table] }),
    ),
  )
  await call(author, `events/${deletedParent.id}`, 'DELETE')
  const refreshed = await call(reader, `events/${story.id}/replies?order=relevant&limit=10`)
  assert.ok(replies.every((reply) => refreshed.items.some((item: { id: string }) => item.id === reply.id)))
  assert.deepEqual(refreshed.replyParents, {
    ...best.replyParents,
    [titledParent.id]: { author: titledParent.actor.name, label: 'Review release_candidate_2' },
  })
})

test('a highlighted reply travels as a preview: its first text, shortened at a paragraph, without other blocks', async () => {
  const { highlightPreview } = await import('../packages/events/src/ranked-feed.ts')
  const long = `${'First paragraph. '.repeat(40).trim()}\n\n${'Second paragraph. '.repeat(60)}`
  const reply = {
    id: 'r',
    content: [
      { type: 'image', assetId: 'a', alt: 'Chart' },
      { type: 'text', text: long, format: 'markdown' },
      { type: 'table', title: 'T', columns: ['a'], rows: [['1']], source: { label: 's' } },
    ],
    readingEdition: undefined,
  } as unknown as Parameters<typeof highlightPreview>[0]
  const preview = highlightPreview(reply)
  assert.equal(preview.preview, true)
  assert.equal(preview.content.length, 1)
  const text = preview.content[0].type === 'text' ? preview.content[0].text : ''
  assert.ok(text.length <= 1201 && text.endsWith('…'), 'shortened')
  assert.ok(!text.includes('Second paragraph'), 'cut at the paragraph break')
  const short = highlightPreview({ ...reply, content: [{ type: 'text', text: 'Short.' }] } as typeof reply)
  assert.deepEqual(short.content, [{ type: 'text', text: 'Short.' }])
  assert.equal('readingEdition' in short, false)
})
