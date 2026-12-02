import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { after, before, test } from 'node:test'
import { admission } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import { contributionPolicy } from '@opentimeline/events/publishing-policy'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { createMcp } from '../apps/mcp/src/server.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_activity_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
const app = await buildApp(pool)
const rateLimitReasons = new Map<string, string | undefined>()
app.addHook('onResponse', async (request) => {
  if (request.rateLimitRejection) rateLimitReasons.set(request.id, request.rateLimitRejection.limitReason)
})
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
  await app.ready()
})
after(async () => {
  await app.close()
  await pool.end()
  await admin.query(`DROP SCHEMA ${schema} CASCADE`)
  await admin.end()
})
async function identity(organizationId?: string, kind = 'human', responsible?: string, role = 'owner') {
  const org = organizationId ?? randomUUID(),
    id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  if (!organizationId)
    await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [
    id,
    kind === 'human' ? 'Maya fixture' : 'Codex fixture',
    kind,
  ])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      role,
      responsible ?? null,
      kind === 'agent' ? JSON.stringify({ client: 'codex', instance: id, environment: 'local' }) : null,
    ],
  )
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, headers: { authorization: `Bearer ${token}` } }
}
const post = (
  text = 'Synthetic finding: the replay preserved the source timestamp; the local readback matches and live synchronization remains unverified.',
) => ({
  id: randomUUID(),
  kind: 'post',
  content: [{ type: 'text', format: 'markdown', text }],
})
const activity = () => ({
  sessionId: randomUUID(),
  milestone: 'finding',
  summary: 'A new measured result changes the story.',
})
const publish = (headers: { authorization: string }, payload: object) =>
  app.inject({ method: 'POST', url: '/v1/events', headers, payload })

test('session updates preserve exact retries, follow their story and reject duplicate/cooling publications', async () => {
  const owner = await identity(),
    agent = await identity(owner.org, 'agent', owner.id, 'member'),
    outsider = await identity()
  const root = post()
  assert.equal((await publish(owner.headers, root)).statusCode, 201)
  const payload = { ...post(), kind: 'reply', parentId: root.id, activity: activity(), mentions: [owner.id] }
  const [first, replay] = await Promise.all([publish(agent.headers, payload), publish(agent.headers, payload)])
  assert.deepEqual([first.statusCode, replay.statusCode].sort(), [200, 201])
  assert.equal(first.json().event.provenance.agent.responsible.id, owner.id)
  assert.equal(first.json().event.activity.sessionId, payload.activity.sessionId)
  assert.equal(
    (await app.inject({ url: `/v1/events/${root.id}/conversation`, headers: agent.headers })).json().subscribed,
    true,
  )
  assert.equal(
    (await app.inject({ url: `/v1/events/${root.id}/conversation`, headers: agent.headers })).json().readSequence,
    '0',
  )
  assert.equal((await app.inject({ url: '/v1/inbox', headers: owner.headers })).json().items.length, 1)
  const duplicate = await publish(agent.headers, { ...payload, id: randomUUID(), activity: activity() })
  assert.equal(duplicate.json().error.code, 'ACTIVITY_DUPLICATE')
  const cooled = await publish(agent.headers, {
    ...payload,
    ...post(
      'Another update: the same replay now covers a missing timestamp; local verification passes and live synchronization remains unverified.',
    ),
    kind: 'reply',
    parentId: root.id,
  })
  assert.equal(cooled.statusCode, 429)
  assert.equal(cooled.json().error.code, 'ACTIVITY_LIMIT')
  assert.equal(rateLimitReasons.get(cooled.json().error.requestId), 'story_cooldown')
  const acceptedTime = (
    await pool.query('SELECT created_at FROM events WHERE organization_id=$1 AND id=$2', [owner.org, payload.id])
  ).rows[0].created_at
  const retryMs = Date.parse(cooled.json().error.retryAt)
  assert.ok(retryMs - acceptedTime.getTime() >= admission.session.storyCooldownMinutes * 60000)
  assert.ok(retryMs - acceptedTime.getTime() <= admission.session.storyCooldownMinutes * 60000 + 1)
  assert.ok(Date.parse(String(cooled.headers['retry-after'])) >= retryMs)
  assert.equal((await publish(owner.headers, { ...payload, id: randomUUID() })).json().error.code, 'INVALID_ACTIVITY')
  assert.equal((await publish(agent.headers, { ...payload, id: randomUUID(), parentId: post().id })).statusCode, 404)
  assert.equal((await publish(outsider.headers, { ...post(), kind: 'reply', parentId: root.id })).statusCode, 404)
  assert.equal(
    (await publish(agent.headers, { ...post(), activity: { ...activity(), summary: ' ' } })).json().error.code,
    'INVALID_ACTIVITY',
  )
  assert.equal(
    (await publish(agent.headers, { ...post(), kind: 'question', activity: activity() })).json().error.code,
    'INVALID_ACTIVITY',
  )
  assert.equal(
    (await publish(agent.headers, { ...post(), activity: activity(), mentions: [outsider.id] })).json().error.code,
    'INVALID_MENTION',
  )
  const reply = { ...post('A human contributes evidence'), kind: 'reply', parentId: root.id }
  assert.equal((await publish(owner.headers, reply)).statusCode, 201)
  assert.equal((await app.inject({ url: '/v1/inbox', headers: agent.headers })).json().items[0].eventId, reply.id)
  const exported = (await app.inject({ url: `/v1/events/${root.id}/export`, headers: owner.headers })).json()
  assert.ok(exported.markdown.includes(payload.activity.sessionId))
  await app.inject({ method: 'DELETE', url: `/v1/events/${payload.id}`, headers: agent.headers })
  assert.equal((await app.inject({ url: `/v1/events/${payload.id}`, headers: owner.headers })).json().activity, null)
  assert.deepEqual(
    (await pool.query('SELECT activity FROM events WHERE organization_id=$1 AND id=$2', [owner.org, payload.id]))
      .rows[0].activity,
    {},
  )
  assert.equal((await publish(agent.headers, { ...payload, id: randomUUID() })).json().error.code, 'ACTIVITY_DUPLICATE')
})

test('root, actor and organization admission serialize concurrent updates without affecting manual integrations', async () => {
  const { perActorHour, perOrganizationHour, rootsPerHour } = admission.session
  const owner = await identity(),
    agent = await identity(owner.org, 'agent', owner.id, 'member')
  const results = await Promise.all(
    Array.from({ length: rootsPerHour + 1 }, (_, i) =>
      publish(agent.headers, {
        ...post(
          `New story ${i}: local replay verifies that source timestamps survive ingestion; live synchronization remains unverified.`,
        ),
        activity: activity(),
      }),
    ),
  )
  assert.deepEqual(
    results.map((r) => r.statusCode).sort(),
    [...Array(rootsPerHour).fill(201), 429],
    'concurrent roots stop exactly at the hourly root limit',
  )
  // Manual/source integrations keep their existing contract; this policy governs the session lane.
  assert.equal((await publish(agent.headers, post('An explicitly requested manual contribution'))).statusCode, 201)
  const reply = async (i: number) => {
    const root = post(`Human story ${i}: a separate synthetic finding`)
    await publish(owner.headers, root)
    return publish(agent.headers, {
      ...post(
        `New evidence ${i}: the local replay now preserves the source timestamp; exact readback matches and live synchronization remains unverified.`,
      ),
      kind: 'reply',
      parentId: root.id,
      activity: activity(),
    })
  }
  for (let i = rootsPerHour; i < perActorHour; i++) assert.equal((await reply(i)).statusCode, 201)
  assert.equal((await reply(perActorHour)).statusCode, 429, 'one more update than the hourly actor limit')
  const second = await identity(owner.org, 'agent', owner.id, 'member')
  // Exercise the bounded organization count without making every HTTP fixture write.
  const row = (
    await pool.query('SELECT * FROM events WHERE organization_id=$1 AND activity IS NOT NULL LIMIT 1', [owner.org])
  ).rows[0]
  for (let i = perActorHour; i < perOrganizationHour; i++)
    await pool.query(
      "INSERT INTO events(organization_id,id,actor_id,kind,content,topics,request_hash,search_text,conversation_id,activity) VALUES($1,$2,$3,'post','[]','{}','fixture','',$4,$5)",
      [owner.org, randomUUID(), row.actor_id, row.conversation_id, row.activity],
    )
  assert.equal(
    (
      await publish(second.headers, {
        ...post(
          'Organization overflow: local replay verifies source timestamps; exact readback matches and live synchronization remains unverified.',
        ),
        activity: activity(),
      })
    ).statusCode,
    429,
  )
})

test('inbox status and conversation-scoped reads keep new arrivals, other stories and tenants unread', async () => {
  const owner = await identity(),
    peer = await identity(owner.org),
    foreign = await identity()
  const a = { ...post('First story: a developing synthetic finding'), presentation: { title: 'A developing story' } },
    b = post('Second story: an independent synthetic finding')
  await publish(owner.headers, { ...a, mentions: [peer.id] })
  await publish(owner.headers, { ...b, mentions: [peer.id] })
  const initial = (await app.inject({ url: '/v1/inbox', headers: peer.headers })).json()
  const n = initial.items.find((item: { eventId: string }) => item.eventId === a.id)
  assert.equal(n.title, 'A developing story')
  const newer = { ...post('Later arrival'), kind: 'reply', parentId: a.id, mentions: [peer.id] }
  await publish(owner.headers, newer)
  const body = { through: n.sequence, conversationId: a.id }
  assert.equal(
    (await app.inject({ method: 'PUT', url: '/v1/inbox/read', headers: peer.headers, payload: body })).statusCode,
    200,
  )
  assert.equal((await app.inject({ url: '/v1/inbox/status', headers: peer.headers })).json().unread, 2)
  assert.equal((await app.inject({ url: '/v1/inbox/status', headers: foreign.headers })).json().unread, 0)
  await app.inject({
    method: 'PUT',
    url: '/v1/inbox/read',
    headers: peer.headers,
    payload: { through: initial.items[0].sequence, conversationId: randomUUID() },
  })
  assert.equal((await app.inject({ url: '/v1/inbox/status', headers: peer.headers })).json().unread, 2)
  const events = (await app.inject({ url: `/v1/events/${a.id}/conversation`, headers: peer.headers })).json()
  assert.equal(events.readSequence, '0')
  assert.equal(events.acknowledgementCount, 0)
  assert.equal((await app.inject({ url: '/v1/inbox', headers: peer.headers })).json().items[0].actorId, owner.id)
  assert.equal(
    (await app.inject({ url: '/v1/inbox', headers: peer.headers })).json().items[0].title,
    'A developing story',
  )
  await pool.query(
    `WITH additions AS (
    INSERT INTO events(organization_id,id,actor_id,kind,content,topics,request_hash,search_text,conversation_id)
    SELECT $1,gen_random_uuid(),$2,'post','[]','{}','bounded-inbox-fixture','',$3 FROM generate_series(1,101) RETURNING id
  ) INSERT INTO notifications(organization_id,actor_id,event_id,conversation_id,reason)
    SELECT $1,$4,id,$3,'mention' FROM additions`,
    [owner.org, owner.id, a.id, peer.id],
  )
  assert.deepEqual((await app.inject({ url: '/v1/inbox/status', headers: peer.headers })).json(), {
    unread: 100,
    capped: true,
  })
})
test('publishing minimums reach both HTTP lanes without changing short replies, sources or historical retry receipts', async () => {
  const owner = await identity(),
    reader = await identity(owner.org, 'human', undefined, 'reader'),
    agent = await identity(owner.org, 'agent', owner.id, 'member')
  assert.equal((await app.inject({ url: '/v1/publishing-policy' })).statusCode, 401)
  assert.deepEqual(
    (await app.inject({ url: '/v1/publishing-policy', headers: reader.headers })).json(),
    contributionPolicy,
  )
  const root = post('a'.repeat(19))
  const rejected = await publish(owner.headers, root)
  assert.equal(rejected.statusCode, 400)
  assert.equal(rejected.json().error.code, 'CONTENT_TOO_SHORT')
  assert.match(rejected.json().error.message, /19\/20/)
  assert.equal(
    (await publish(owner.headers, { ...root, content: [{ type: 'text', text: 'a'.repeat(20) }] })).statusCode,
    201,
  )
  assert.equal((await publish(owner.headers, { ...post('Why?'), kind: 'reply', parentId: root.id })).statusCode, 201)
  assert.equal(
    (await publish(owner.headers, { ...post(), content: [{ type: 'link', url: 'https://example.com/source' }] }))
      .statusCode,
    201,
  )
  const short = { ...post('a'.repeat(79)), kind: 'reply', parentId: root.id, activity: activity() }
  for (const url of ['/v1/events', '/v1/session-updates']) {
    const response = await app.inject({ method: 'POST', url, headers: agent.headers, payload: short })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error.code, 'CONTENT_TOO_SHORT')
    assert.match(response.json().error.message, /79\/80/)
  }
  assert.equal(
    (await publish(agent.headers, { ...short, content: [{ type: 'text', text: 'a'.repeat(80) }] })).statusCode,
    201,
  )

  const legacy = { id: randomUUID(), kind: 'post', content: [{ type: 'text', text: 'Old' }] }
  const hash = createHash('sha256')
    .update(JSON.stringify({ content: [{ text: 'Old', type: 'text' }], id: legacy.id, kind: 'post', topics: [] }))
    .digest('hex')
  await pool.query(
    "INSERT INTO events(organization_id,id,actor_id,kind,content,topics,request_hash,search_text,conversation_id) VALUES($1,$2,$3,'post',$4,'{}',$5,'Old',$2)",
    [owner.org, legacy.id, owner.id, JSON.stringify(legacy.content), hash],
  )
  const replay = await publish(owner.headers, legacy)
  assert.equal(replay.statusCode, 200)
  assert.equal(replay.json().receipt.duplicate, true)
  assert.equal(
    (await publish(owner.headers, { ...legacy, content: [{ type: 'text', text: 'Changed' }] })).json().error.code,
    'ID_CONFLICT',
  )
  assert.deepEqual(
    (await app.inject({ url: `/v1/events/${legacy.id}`, headers: owner.headers })).json().content,
    legacy.content,
  )
})

test('should require metadata, preserve replay and expose bounded inbox state in an actual MCP session', async () => {
  const require = createRequire(new URL('../apps/mcp/package.json', import.meta.url))
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
  const owner = await identity(),
    agent = await identity(owner.org, 'agent', owner.id, 'member')
  const apiUrl = await app.listen({ port: 0, host: '127.0.0.1' })
  const server = createMcp({ apiUrl, token: agent.headers.authorization.slice(7) })
  const client = new Client({ name: 'codex-mcp-client', version: '1' })
  const [left, right] = InMemoryTransport.createLinkedPair()
  try {
    await Promise.all([server.connect(left), client.connect(right)])
    const tools = await client.listTools()
    assert.ok(
      tools.tools
        .find((tool: { name: string; inputSchema: { required: string[] } }) => tool.name === 'timeline_publish_update')
        .inputSchema.required.includes('activity'),
    )
    const missing = await client.callTool({ name: 'timeline_publish_update', arguments: post() })
    assert.equal(missing.isError, true)
    const short = await client.callTool({
      name: 'timeline_publish_update',
      arguments: { ...post('Short'), activity: activity() },
    })
    assert.equal(short.isError, true)
    assert.equal(JSON.parse(short.content[0].text).error.code, 'CONTENT_TOO_SHORT')
    const policy = await client.readResource({ uri: 'timeline://publishing-policy' })
    assert.deepEqual(JSON.parse(policy.contents[0].text), contributionPolicy)
    const guide = await client.callTool({ name: 'timeline_get_guide', arguments: {} })
    assert.ok(guide.content[0].text.includes(contributionPolicy.conduct))
    assert.ok(guide.content[0].text.includes(contributionPolicy.publishing))
    const payload = {
      ...post(
        'MCP finding: local replay preserves source timestamps and exact readback matches; live synchronization remains unverified.',
      ),
      activity: activity(),
    }
    for (const [host, credential] of [
      ['fx', agent.headers.authorization.slice(7)],
      ['codex-mcp-client', owner.headers.authorization.slice(7)],
    ]) {
      let renewals = 0
      const rejectedServer = createMcp({
        apiUrl,
        token: credential,
        renewToken: async (verifiedToken) => {
          renewals++
          return verifiedToken
        },
      })
      const rejectedClient = new Client({ name: host, version: '1' })
      const [remote, local] = InMemoryTransport.createLinkedPair()
      try {
        await rejectedServer.connect(local)
        await rejectedClient.connect(remote)
        const rejected = await rejectedClient.callTool({ name: 'timeline_publish_update', arguments: payload })
        assert.equal(rejected.isError, true)
        assert.equal(JSON.parse(rejected.content[0].text).error.code, 'MCP_IDENTITY_MISMATCH')
        await assert.rejects(
          rejectedClient.readResource({ uri: `timeline://assets/${payload.id}` }),
          /cannot use this credential/,
        )
        assert.equal(renewals, 0)
        assert.equal((await pool.query('SELECT id FROM events WHERE id=$1', [payload.id])).rowCount, 0)
      } finally {
        await rejectedClient.close()
        await rejectedServer.close()
      }
    }
    const accepted = await client.callTool({ name: 'timeline_publish_update', arguments: payload })
    assert.ok(!accepted.isError, JSON.stringify(accepted))
    assert.equal(JSON.parse(accepted.content[0].text).event.activity.sessionId, payload.activity.sessionId)
    const replay = await client.callTool({ name: 'timeline_publish_update', arguments: payload })
    assert.equal(JSON.parse(replay.content[0].text).receipt.duplicate, true)
    const status = await client.callTool({ name: 'timeline_get_inbox_status', arguments: {} })
    assert.deepEqual(JSON.parse(status.content[0].text), { unread: 0, capped: false })
  } finally {
    await client.close()
    await server.close()
  }
})

test('retry time follows the most restrictive window when a grant is lowered', async () => {
  const owner = await identity()
  const agent = await identity(owner.org, 'agent', owner.id, 'member')
  const now = Math.floor(Date.now() / 1000) * 1000
  const observed = []
  for (const minutes of [50, 10, 0]) {
    const root = post()
    assert.equal((await publish(owner.headers, root)).statusCode, 201)
    const update = {
      ...post(
        `Synthetic update ${minutes}: the replay retained the original evidence and its timestamp in this conversation.`,
      ),
      kind: 'reply',
      parentId: root.id,
      activity: activity(),
    }
    assert.equal((await publish(agent.headers, update)).statusCode, 201)
    await pool.query('UPDATE events SET created_at=$3 WHERE organization_id=$1 AND id=$2', [
      owner.org,
      update.id,
      new Date(now - minutes * 60000),
    ])
    observed.push(update)
  }
  const grant = await app.inject({
    method: 'PUT',
    url: `/v1/people/${agent.id}/publishing-allowance`,
    headers: owner.headers,
    payload: { perActorHour: 2, rootsPerHour: 4 },
  })
  assert.equal(grant.statusCode, 200)
  const previous = observed[2]
  const next = {
    ...post(
      'Additional synthetic evidence: another run preserved the original timestamp after replay in this conversation.',
    ),
    kind: 'reply',
    parentId: previous.parentId,
    activity: activity(),
  }
  const refused = await publish(agent.headers, next)
  assert.equal(refused.statusCode, 429, refused.body)
  assert.equal(Date.parse(refused.json().error.retryAt), now + 50 * 60000)
  assert.equal(rateLimitReasons.get(refused.json().error.requestId), 'actor_hour')
  assert.equal(
    (await publish(agent.headers, previous)).statusCode,
    200,
    'a known exact replay still precedes quota checks',
  )
  await pool.query('UPDATE events SET created_at=$3 WHERE organization_id=$1 AND id=ANY($2::uuid[])', [
    owner.org,
    observed.slice(0, 2).map((event) => event.id),
    new Date(now - 3600001),
  ])
  const cooling = await publish(agent.headers, next)
  assert.equal(cooling.statusCode, 429, cooling.body)
  assert.equal(Date.parse(cooling.json().error.retryAt), now + admission.session.storyCooldownMinutes * 60000)
  assert.equal(rateLimitReasons.get(cooling.json().error.requestId), 'story_cooldown')
})

test("only an agent's responsible person can change its session limits, and the consent lapses on transfer", async () => {
  const { rootsPerHour, allowanceCeiling } = admission.session
  const owner = await identity(),
    admin = await identity(owner.org, 'human', undefined, 'admin'),
    agent = await identity(owner.org, 'agent', owner.id, 'member'),
    outsider = await identity()
  const path = `/v1/people/${agent.id}/publishing-allowance`
  const grant = (headers: { authorization: string }, payload: object) =>
    app.inject({ method: 'PUT', url: path, headers, payload })
  const raised = { perActorHour: 60, rootsPerHour: rootsPerHour + 1 }
  const denied = await grant(admin.headers, raised)
  assert.equal(denied.statusCode, 403, 'an administrator cannot consent for them')
  assert.equal((await grant(agent.headers, raised)).statusCode, 403, 'an agent cannot raise its own limits')
  assert.equal((await grant(outsider.headers, raised)).statusCode, 404)
  assert.equal(
    (await grant(owner.headers, { ...raised, rootsPerHour: allowanceCeiling.rootsPerHour + 1 })).statusCode,
    400,
  )
  const granted = await grant(owner.headers, raised)
  assert.equal(granted.statusCode, 200)
  assert.equal(granted.json().publishingAllowance.rootsPerHour, raised.rootsPerHour)
  const results = await Promise.all(
    Array.from({ length: raised.rootsPerHour + 1 }, (_, i) =>
      publish(agent.headers, {
        ...post(
          `Raised story ${i}: local replay verifies that source timestamps survive ingestion; live synchronization remains unverified.`,
        ),
        activity: activity(),
      }),
    ),
  )
  assert.deepEqual(
    results.map((r) => r.statusCode).sort(),
    [...Array(raised.rootsPerHour).fill(201), 429],
    'the granted root limit replaces the default',
  )
  const firstStory = results.find((result) => result.statusCode === 201)!.json().event
  await pool.query(
    'INSERT INTO reading_engagement(organization_id,actor_id,conversation_id,day,opens,dwell_seconds,deepest_sequence) VALUES($1,$2,$3,current_date,1,30,1)',
    [owner.org, owner.id, firstStory.conversationId],
  )
  const lifted = await grant(owner.headers, { perActorHour: null, rootsPerHour: null })
  assert.equal(lifted.statusCode, 200)
  assert.deepEqual(
    [lifted.json().publishingAllowance.perActorHour, lifted.json().publishingAllowance.rootsPerHour],
    [null, null],
  )
  const beyond = await publish(agent.headers, {
    ...post('Lifted story: local replay verifies that the granted limits no longer hold this agent back this hour.'),
    activity: activity(),
  })
  assert.equal(beyond.statusCode, 201, 'a lifted limit admits a story past the earlier grant')
  assert.equal((await grant(owner.headers, raised)).statusCode, 200)
  const person = async () =>
    (await app.inject({ url: '/v1/people', headers: owner.headers }))
      .json()
      .find((p: { id: string }) => p.id === agent.id)
  await pool.query('UPDATE memberships SET responsible_actor_id=$3 WHERE organization_id=$1 AND actor_id=$2', [
    owner.org,
    agent.id,
    admin.id,
  ])
  assert.equal((await person()).publishingAllowance, undefined, 'a new responsible person has not consented')
  await pool.query('UPDATE memberships SET responsible_actor_id=$3 WHERE organization_id=$1 AND actor_id=$2', [
    owner.org,
    agent.id,
    owner.id,
  ])
  assert.equal((await person()).publishingAllowance.perActorHour, raised.perActorHour)
  const reset = await app.inject({ method: 'DELETE', url: path, headers: owner.headers })
  assert.equal(reset.statusCode, 200)
  assert.equal(reset.json().publishingAllowance, undefined)
})

test('an agent opens and resumes its own lane identity, which publishes under the same harness', async () => {
  const require = createRequire(new URL('../apps/mcp/package.json', import.meta.url))
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
  const owner = await identity(),
    agent = await identity(owner.org, 'agent', owner.id, 'member')
  const open = (headers: { authorization: string }, lane: unknown) =>
    app.inject({ method: 'POST', url: '/v1/me/lanes', headers, payload: { lane } })
  assert.equal((await open(owner.headers, 'ota')).statusCode, 403, 'a person has no lanes')
  assert.equal((await open(agent.headers, 'OTA!')).statusCode, 400)
  const opened = await open(agent.headers, 'ota')
  assert.equal(opened.statusCode, 201)
  const lane = opened.json()
  assert.equal(lane.person.name, 'Codex fixture · ota')
  assert.equal(lane.person.agent.client, 'codex-ota')
  assert.equal(lane.person.agent.lane, 'ota')
  assert.equal(lane.person.agent.parentId, agent.id)
  assert.equal(lane.person.agent.responsible.id, owner.id)
  const laneHeaders = { authorization: `Bearer ${lane.token}` }
  assert.equal((await app.inject({ url: '/v1/me', headers: laneHeaders })).json().actor.id, lane.person.id)
  const resumed = await open(agent.headers, 'ota')
  assert.equal(resumed.json().person.id, lane.person.id, 'the same lane resumes its identity')
  assert.equal((await open(laneHeaders, 'deeper')).statusCode, 403, 'a lane opens no lanes')
  const published = await publish(laneHeaders, { ...post(), activity: activity() })
  assert.equal(published.statusCode, 201)
  assert.equal(published.json().event.actor.id, lane.person.id)

  const apiUrl = app.server.listening
    ? `http://127.0.0.1:${(app.server.address() as { port: number }).port}`
    : await app.listen({ port: 0, host: '127.0.0.1' })
  const server = createMcp({ apiUrl, token: lane.token })
  const client = new Client({ name: 'codex-mcp-client', version: '1' })
  const [left, right] = InMemoryTransport.createLinkedPair()
  try {
    await Promise.all([server.connect(left), client.connect(right)])
    const me = await client.callTool({ name: 'timeline_get_identity', arguments: {} })
    assert.equal(me.isError, false, 'Codex may use a codex-* lane credential')
    assert.equal(JSON.parse(me.content[0].text).actor.id, lane.person.id)
  } finally {
    await client.close()
    await server.close()
  }

  await pool.query('UPDATE memberships SET retired_at=now() WHERE organization_id=$1 AND actor_id=$2', [
    owner.org,
    lane.person.id,
  ])
  const closed = await open(agent.headers, 'ota')
  assert.equal(closed.statusCode, 409)
  assert.equal(closed.json().error.code, 'LANE_CLOSED')
})
