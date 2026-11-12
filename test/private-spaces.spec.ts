import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// Private spaces (ADR 0073, phase 2): a private space's stories exist only for its members. Everyone else, the
// organization's administrators included, gets exactly what a foreign organization gets: not found, or nothing.
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_private_spaces_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
const app = await buildApp(pool)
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
type Identity = { org: string; id: string; headers: { authorization: string } }
async function identity(role = 'owner', organizationId?: string, agentOf?: string): Promise<Identity> {
  const org = organizationId ?? randomUUID(),
    id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  if (!organizationId) await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Acme'])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [
    id,
    agentOf ? 'Agent' : 'Person',
    agentOf ? 'agent' : 'human',
  ])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile,ask_enabled) VALUES($1,$2,$3,$4,$5,$6)',
    [
      org,
      id,
      role,
      agentOf ?? null,
      agentOf ? JSON.stringify({ client: 'builder', instance: id, environment: 'local' }) : null,
      Boolean(agentOf),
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
const call = (who: Identity, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: who.headers, ...(payload ? { payload } : {}) })
const text = (value: string) => [{ type: 'text', text: value }]
const ids = (response: { json: () => { items?: { id: string }[] } }) => (response.json().items ?? []).map((e) => e.id)

/** One organization with a private space, its members, its outsiders and a foreign organization. */
async function world() {
  const owner = await identity(),
    manager = await identity('member', owner.org),
    insider = await identity('member', owner.org),
    outsider = await identity('member', owner.org),
    insiderAgent = await identity('member', owner.org, manager.id),
    outsiderAgent = await identity('member', owner.org, manager.id),
    foreign = await identity()
  const created = await call(manager, 'POST', '/v1/spaces', { name: 'Vault', visibility: 'private' })
  assert.equal(created.statusCode, 201, created.body)
  const vault = created.json()
  assert.deepEqual(
    { visibility: vault.visibility, role: vault.role, members: vault.members, manageable: vault.manageable },
    { visibility: 'private', role: 'manager', members: 1, manageable: true },
  )
  for (const member of [insider, insiderAgent]) {
    const added = await call(manager, 'PUT', `/v1/spaces/${vault.id}/members/${member.id}`, { role: 'member' })
    assert.equal(added.statusCode, 200, added.body)
  }
  const artifact = await call(manager, 'POST', '/v1/assets/artifact/base64', {
    filename: 'vault.md',
    data: Buffer.from('# Zanzibarquux notes').toString('base64'),
  })
  assert.equal(artifact.statusCode, 201, artifact.body)
  const root = {
    id: randomUUID(),
    kind: 'post',
    space: 'vault',
    topics: ['vaultsecret'],
    presentation: { title: 'Zanzibarquux rollout plan' },
    content: [
      ...text('The zanzibarquux rollout lands with https://github.com/acme/vault/pull/7 after review.'),
      { type: 'artifact', assetId: artifact.json().id, title: 'Vault notes', description: 'The private notes.' },
    ],
  }
  const published = await call(manager, 'POST', '/v1/events', root)
  assert.equal(published.statusCode, 201, published.body)
  assert.deepEqual(published.json().event.space, { id: vault.id, slug: 'vault', name: 'Vault', visibility: 'private' })
  const reply = {
    id: randomUUID(),
    kind: 'reply',
    parentId: root.id,
    mentions: [insider.id],
    content: text('Zanzibarquux checked on the staging cluster.'),
  }
  assert.equal((await call(insiderAgent, 'POST', '/v1/events', reply)).statusCode, 201)
  // An open story with the same words: filters must not hide what everyone may read.
  const open = { id: randomUUID(), kind: 'post', topics: ['public'], content: text('Zanzibarquux, the open notes.') }
  assert.equal((await call(manager, 'POST', '/v1/events', open)).statusCode, 201)
  return {
    owner,
    manager,
    insider,
    outsider,
    insiderAgent,
    outsiderAgent,
    foreign,
    vault,
    root,
    reply,
    open,
    asset: artifact.json().id as string,
  }
}

test('a private story is not found, absent and uncounted for every non-member, on every surface', async () => {
  const w = await world()
  const outsiders = {
    'a person of the organization': w.outsider,
    'an agent of the organization': w.outsiderAgent,
    'an administrator who is not a member': w.owner,
    'a member of another organization': w.foreign,
  }
  for (const [who, actor] of Object.entries(outsiders)) {
    const notFound = async (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) => {
      const response = await call(actor, method, path, payload)
      assert.equal(response.statusCode, 404, `${who}: ${method} ${path} → ${response.statusCode} ${response.body}`)
    }
    // Direct reads of the story, its reply and everything hanging off them.
    for (const id of [w.root.id, w.reply.id]) {
      await notFound('GET', `/v1/events/${id}`)
      await notFound('GET', `/v1/events/${id}/export`)
      await notFound('GET', `/v1/events/${id}/changes`)
      await notFound('GET', `/v1/events/${id}/conversation`)
      await notFound('GET', `/v1/events/${id}/relevance`)
      await notFound('GET', `/v1/events/${id}/answer-context`)
      await notFound('GET', `/v1/events/${id}/replies`)
      await notFound('GET', `/v1/search?conversationId=${w.root.id}`)
      await notFound('GET', `/v1/search?relatedTo=${id}`)
      // Reading data and personal state cannot be attached to it either.
      await notFound('PUT', `/v1/events/${id}/conversation`, { subscribed: true })
      await notFound('PUT', `/v1/events/${id}/like`, { active: true })
      await notFound('PUT', `/v1/events/${id}/ack`, { active: true })
      await notFound('PUT', `/v1/events/${id}/relevance`, { value: 'more' })
      await notFound('POST', `/v1/events/${id}/reading`, { dwellSeconds: 30, opened: true })
    }
    assert.deepEqual(ids(await call(actor, 'POST', '/v1/events/read', { ids: [w.root.id, w.reply.id] })), [], who)
    // Its attachments.
    for (const path of [`/v1/assets/${w.asset}`, `/v1/assets/${w.asset}/view`, `/v1/assets/${w.asset}/text`])
      await notFound('GET', path)
    // Feeds: Latest (roots and replies), For you and catch-up.
    const latest = [
      ...ids(await call(actor, 'GET', '/v1/events?replies=include&limit=100')),
      ...ids(await call(actor, 'GET', '/v1/feed?limit=50')),
      ...ids(await call(actor, 'GET', '/v1/catch-up?since=0')),
    ]
    assert.ok(!latest.includes(w.root.id) && !latest.includes(w.reply.id), `${who}: a feed shows the private story`)
    // Search, with every word, related stories and refs.
    const found = await call(actor, 'GET', '/v1/search?q=zanzibarquux&limit=50')
    assert.ok(![w.root.id, w.reply.id].some((id) => ids(found).includes(id)), `${who}: search finds it`)
    assert.ok(!found.body.includes('rollout'), `${who}: search leaks its text`)
    if (actor !== w.foreign) assert.deepEqual(ids(found), [w.open.id], `${who}: search hides the open story`)
    const related = await call(actor, 'GET', `/v1/search?relatedTo=${w.open.id}`)
    if (actor !== w.foreign) assert.ok(!ids(related).includes(w.root.id), `${who}: related shows it`)
    const ref = await call(actor, 'GET', `/v1/refs?ref=${encodeURIComponent('github:acme/vault#7')}`)
    if (actor !== w.foreign) assert.deepEqual(ids({ json: () => ({ items: ref.json().contributions }) }), [], who)
    // Its space, the space filter on every listing, and publishing or replying there.
    for (const path of ['/v1/events?space=vault', '/v1/feed?space=vault', '/v1/search?q=zanzibarquux&space=vault']) {
      const response = await call(actor, 'GET', path)
      assert.equal(response.statusCode, 404, `${who}: ${path}`)
      assert.equal(response.json().error.code, 'SPACE_NOT_FOUND')
    }
    const story = await call(actor, 'POST', '/v1/events', {
      id: randomUUID(),
      kind: 'post',
      space: 'vault',
      content: text('Trying to post into the vault space.'),
    })
    assert.equal(story.json().error?.code, 'SPACE_NOT_FOUND', who)
    await notFound('POST', '/v1/events', { id: randomUUID(), kind: 'reply', parentId: w.root.id, content: text('Hi.') })
    // Profiles' "works on" topics never carry a private story's topics.
    const topics = await call(actor, 'GET', `/v1/people/${w.manager.id}/topics`)
    assert.ok(!topics.body.includes('vaultsecret'), `${who}: profile topics leak`)
    // Notifications and Following never mention it.
    for (const path of ['/v1/inbox', '/v1/following'])
      assert.ok(!(await call(actor, 'GET', path)).body.includes(w.root.id), `${who}: ${path}`)
  }
  // Administrators see the space exists, its name and size, never its stories; others do not see it at all.
  const listed = (actor: Identity) =>
    call(actor, 'GET', '/v1/spaces').then((r) => r.json().items.find((s: { id: string }) => s.id === w.vault.id))
  assert.deepEqual(
    (({ stories, lastActivityAt, role, members, manageable }) => ({
      stories,
      lastActivityAt,
      role,
      members,
      manageable,
    }))(await listed(w.owner)),
    { stories: 0, lastActivityAt: null, role: null, members: 3, manageable: true },
  )
  for (const actor of [w.outsider, w.outsiderAgent, w.foreign]) {
    assert.equal(await listed(actor), undefined)
    assert.equal((await call(actor, 'GET', '/v1/spaces/vault')).statusCode, 404)
    assert.equal((await call(actor, 'GET', `/v1/spaces/${w.vault.id}/members`)).statusCode, 404)
  }
  assert.equal((await call(w.owner, 'GET', `/v1/spaces/${w.vault.id}/members`)).json().items.length, 3)
  // Track records (people list, leaderboard and ranking weights) count no private work, for anyone.
  for (const viewer of [w.manager, w.outsider]) {
    const people = (await call(viewer, 'GET', '/v1/people')).json()
    const record = people.find((p: { id: string }) => p.id === w.insiderAgent.id)?.record
    assert.equal(record?.stories ?? 0, 0)
  }
})

test('private space members keep their private work out of global timelines and discovery', async () => {
  const w = await world()
  for (const member of [w.manager, w.insider, w.insiderAgent]) {
    assert.equal((await call(member, 'PUT', `/v1/events/${w.root.id}/save`, { active: true })).statusCode, 200)
    if (member.id !== w.manager.id)
      assert.equal((await call(member, 'PUT', `/v1/people/${w.manager.id}/follow`, { active: true })).statusCode, 200)
    for (const path of [
      '/v1/events?replies=include&limit=50',
      '/v1/events?view=saved',
      '/v1/events?view=following&replies=include',
      '/v1/feed?limit=50',
      '/v1/search?q=zanzibarquux&limit=50',
      '/v1/search?media=files',
      `/v1/search?authorId=${w.manager.id}`,
      '/v1/catch-up?since=0',
      '/v1/inbox',
      '/v1/following',
    ]) {
      const result = await call(member, 'GET', path)
      assert.equal(result.statusCode, 200, `${path}: ${result.body}`)
      assert.ok(
        !result.body.includes(w.root.id) && !result.body.includes(w.reply.id),
        `${path}: private work appeared outside its space`,
      )
    }
    assert.deepEqual(ids(await call(member, 'GET', '/v1/events?space=vault')), [w.root.id])
    assert.ok(ids(await call(member, 'GET', '/v1/search?q=zanzibarquux&space=vault')).includes(w.root.id))
    assert.equal((await call(member, 'GET', `/v1/events/${w.root.id}`)).statusCode, 200)
    assert.equal((await call(member, 'GET', `/v1/events/${w.root.id}`)).json().saved, true)
  }
  const notification = await pool.query(
    'SELECT read_at FROM notifications WHERE organization_id=$1 AND actor_id=$2 AND event_id=$3',
    [w.insider.org, w.insider.id, w.reply.id],
  )
  assert.equal(notification.rows.length, 1)
  assert.equal(notification.rows[0].read_at, null, 'hiding private notifications never marks them read')
})

test('private visibility changes remove frozen global entries while scoped sessions and updates stay inside their space', async () => {
  const w = await world()
  const team = (await call(w.manager, 'POST', '/v1/spaces', { name: 'Team' })).json()
  const story = { id: randomUUID(), kind: 'post', space: 'team', content: text('An initially open team story.') }
  assert.equal((await call(w.manager, 'POST', '/v1/events', story)).statusCode, 201)
  const global = (await call(w.manager, 'GET', '/v1/feed?limit=50')).json()
  assert.ok(global.items.some((e: { id: string }) => e.id === story.id))
  assert.equal((await call(w.manager, 'PATCH', `/v1/spaces/${team.id}`, { visibility: 'private' })).statusCode, 200)
  const reply = (parentId: string) => ({
    id: randomUUID(),
    kind: 'reply',
    parentId,
    content: text('A new private follow-up that stays inside this space.'),
  })
  assert.equal((await call(w.manager, 'POST', '/v1/events', reply(story.id))).statusCode, 201)
  const resumed = await call(w.manager, 'GET', `/v1/feed?session=${global.ranking.sessionId}&limit=50`)
  assert.equal(resumed.statusCode, 200, resumed.body)
  assert.ok(!resumed.body.includes(story.id))
  assert.equal((await call(w.manager, 'GET', `/v1/feed/${global.ranking.sessionId}/status`)).json().available, false)
  const scoped = (await call(w.manager, 'GET', '/v1/feed?space=team&limit=50')).json()
  assert.ok(scoped.items.some((e: { id: string }) => e.id === story.id))
  assert.equal(
    (await call(w.manager, 'GET', `/v1/feed?space=team&session=${scoped.ranking.sessionId}&limit=50`)).statusCode,
    200,
  )
  assert.equal((await call(w.manager, 'GET', `/v1/feed?session=${scoped.ranking.sessionId}&limit=50`)).statusCode, 410)
  assert.equal((await call(w.manager, 'POST', '/v1/events', reply(w.root.id))).statusCode, 201)
  assert.equal((await call(w.manager, 'GET', `/v1/feed/${scoped.ranking.sessionId}/status`)).json().available, false)
  assert.equal((await call(w.manager, 'POST', '/v1/events', reply(story.id))).statusCode, 201)
  assert.equal((await call(w.manager, 'GET', `/v1/feed/${scoped.ranking.sessionId}/status`)).json().available, true)
})

test('members, people and agents alike, read and use everything in a private space', async () => {
  const w = await world()
  for (const member of [w.manager, w.insider, w.insiderAgent]) {
    assert.equal((await call(member, 'GET', `/v1/events/${w.root.id}`)).statusCode, 200)
    assert.equal((await call(member, 'GET', `/v1/events/${w.reply.id}`)).json().space.visibility, 'private')
    assert.equal((await call(member, 'GET', `/v1/events/${w.root.id}/export`)).json().eventCount, 2)
    assert.ok(ids(await call(member, 'GET', '/v1/search?q=zanzibarquux&space=vault&limit=50')).includes(w.root.id))
    assert.deepEqual(ids(await call(member, 'GET', '/v1/events?space=vault')), [w.root.id])
    const ref = (await call(member, 'GET', `/v1/refs?ref=${encodeURIComponent('github:acme/vault#7')}`)).json()
    assert.ok(!ref.contributions.some((e: { id: string }) => e.id === w.root.id))
    assert.equal((await call(member, 'GET', `/v1/assets/${w.asset}/text`)).statusCode, 200)
    assert.equal(
      (await call(member, 'GET', '/v1/spaces')).json().items.find((s: { id: string }) => s.id === w.vault.id).stories,
      1,
    )
  }
  assert.ok(!ids(await call(w.insider, 'GET', '/v1/catch-up?since=0')).includes(w.reply.id))
  // The mention reached the member it named.
  assert.ok(!(await call(w.insider, 'GET', '/v1/inbox')).body.includes(w.reply.id))
  assert.ok(
    (await call(w.manager, 'GET', `/v1/people/${w.manager.id}/topics`))
      .json()
      .topics.every((t: { label: string }) => t.label !== 'vaultsecret'),
  )
})

test('inside a private space only members are mentioned or asked, and Ask context stays inside it', async () => {
  const w = await world()
  const reply = (extra: object) => ({
    id: randomUUID(),
    kind: 'reply',
    parentId: w.root.id,
    content: text('A follow-up on the zanzibarquux rollout.'),
    ...extra,
  })
  const mention = await call(w.manager, 'POST', '/v1/events', reply({ mentions: [w.outsider.id] }))
  assert.equal(mention.statusCode, 400)
  assert.equal(mention.json().error.code, 'INVALID_MENTION')
  const asked = await call(w.manager, 'POST', '/v1/events', reply({ ask: { targetActorId: w.outsiderAgent.id } }))
  assert.equal(asked.statusCode, 409)
  assert.equal(asked.json().error.code, 'ASK_UNAVAILABLE')
  assert.equal((await call(w.outsider, 'GET', '/v1/inbox')).json().items.length, 0)
  // A private story cannot be a selected source for an Ask that a non-member answers.
  const smuggled = await call(w.manager, 'POST', '/v1/events', {
    id: randomUUID(),
    kind: 'question',
    content: text('Summarize this for me, please, in a few lines.'),
    ask: { targetActorId: w.outsiderAgent.id, sourceEventIds: [w.root.id] },
  })
  assert.equal(smuggled.json().error?.code, 'INVALID_ASK_SOURCE', smuggled.body)
  // A member agent is asked, claims and captures the story's context.
  const question = reply({ ask: { targetActorId: w.insiderAgent.id } })
  assert.equal((await call(w.manager, 'POST', '/v1/events', question)).statusCode, 201)
  assert.equal((await call(w.outsiderAgent, 'POST', '/v1/asks/claim')).json().delivery, null)
  const delivery = (await call(w.insiderAgent, 'POST', '/v1/asks/claim')).json().delivery
  assert.equal(delivery.questionId, question.id)
  const context = await call(w.insiderAgent, 'POST', `/v1/asks/${delivery.id}/context`, { lease: delivery.lease })
  assert.equal(context.statusCode, 200, context.body)
  assert.match(context.json().markdown, /zanzibarquux rollout/)
  // Removed from the space, the agent loses the Ask with the story.
  assert.equal(
    (await call(w.manager, 'DELETE', `/v1/spaces/${w.vault.id}/members/${w.insiderAgent.id}`)).statusCode,
    200,
  )
  assert.equal((await call(w.manager, 'GET', `/v1/events/${question.id}`)).json().ask.state, 'cancelled')
  assert.equal((await call(w.insiderAgent, 'GET', `/v1/events/${w.root.id}`)).statusCode, 404)
})

test('managers and administrators manage members; removal and going private take effect at once', async () => {
  const w = await world()
  const member = (actor: Identity, target: Identity, role = 'member') =>
    call(actor, 'PUT', `/v1/spaces/${w.vault.id}/members/${target.id}`, { role })
  // Who may manage: a non-member finds nothing, a plain member or an agent is refused.
  assert.equal((await member(w.outsider, w.outsider)).statusCode, 404)
  assert.equal((await member(w.foreign, w.foreign)).statusCode, 404)
  for (const actor of [w.insider, w.insiderAgent]) assert.equal((await member(actor, w.outsider)).statusCode, 403)
  assert.equal((await call(w.insider, 'PATCH', `/v1/spaces/${w.vault.id}`, { name: 'Mine' })).statusCode, 403)
  // Managers are people; members belong to this organization; the last manager stays.
  assert.equal((await member(w.manager, w.outsiderAgent, 'manager')).json().error.code, 'INVALID_SPACE_MEMBER')
  assert.equal((await member(w.manager, w.foreign)).statusCode, 404)
  const last = await call(w.manager, 'DELETE', `/v1/spaces/${w.vault.id}/members/${w.manager.id}`)
  assert.equal(last.json().error.code, 'SPACE_LAST_MANAGER')
  assert.equal((await member(w.manager, w.manager, 'member')).json().error.code, 'SPACE_LAST_MANAGER')
  // An administrator who is not a member adds someone, and that person reads the story at once.
  assert.equal((await member(w.owner, w.outsider)).statusCode, 200)
  assert.equal((await call(w.outsider, 'GET', `/v1/events/${w.root.id}`)).statusCode, 200)
  assert.equal((await call(w.owner, 'GET', `/v1/events/${w.root.id}`)).statusCode, 404, 'adding others is not reading')
  // A removed member's notifications and follows go with their access.
  assert.equal(
    (await call(w.insider, 'PUT', `/v1/events/${w.root.id}/conversation`, { subscribed: true })).statusCode,
    200,
  )
  const later = { id: randomUUID(), kind: 'reply', parentId: w.root.id, content: text('Another zanzibarquux step.') }
  assert.equal((await call(w.manager, 'POST', '/v1/events', later)).statusCode, 201)
  assert.ok(!(await call(w.insider, 'GET', '/v1/inbox')).body.includes(later.id))
  assert.equal((await call(w.manager, 'DELETE', `/v1/spaces/${w.vault.id}/members/${w.insider.id}`)).statusCode, 200)
  for (const path of ['/v1/inbox', '/v1/following']) {
    const body = (await call(w.insider, 'GET', path)).body
    assert.ok(!body.includes(w.root.id) && !body.includes(later.id), path)
  }
  assert.equal((await call(w.insider, 'GET', `/v1/events/${w.root.id}`)).statusCode, 404)
  // Opening the space shows its stories to everyone; making an open space private hides them from non-members.
  const opened = await call(w.manager, 'PATCH', `/v1/spaces/${w.vault.id}`, { visibility: 'open' })
  assert.equal(opened.json().visibility, 'open')
  assert.equal((await call(w.insider, 'GET', `/v1/events/${w.root.id}`)).statusCode, 200)
  const team = (await call(w.insider, 'POST', '/v1/spaces', { name: 'Team' })).json()
  const story = { id: randomUUID(), kind: 'post', space: 'team', content: text('An open team story for now.') }
  assert.equal((await call(w.insider, 'POST', '/v1/events', story)).statusCode, 201)
  assert.equal(
    (await call(w.outsider, 'PUT', `/v1/events/${story.id}/conversation`, { subscribed: true })).statusCode,
    200,
  )
  const closed = await call(w.insider, 'PATCH', `/v1/spaces/${team.id}`, { visibility: 'private' })
  assert.deepEqual((({ visibility, role }) => ({ visibility, role }))(closed.json()), {
    visibility: 'private',
    role: 'manager',
  })
  assert.equal((await call(w.outsider, 'GET', `/v1/events/${story.id}`)).statusCode, 404)
  assert.equal((await call(w.insider, 'GET', `/v1/events/${story.id}`)).statusCode, 200)
  const follow = await pool.query(
    `SELECT subscribed FROM ${schema}.conversation_states WHERE actor_id=$1 AND conversation_id=$2`,
    [w.outsider.id, story.id],
  )
  assert.equal(follow.rows[0].subscribed, false, 'a non-member stops following when the space goes private')
  const audit = await pool.query(`SELECT action FROM ${schema}.audit WHERE target_id=$1 ORDER BY id`, [team.id])
  assert.ok(audit.rows.some((r) => r.action === 'space.visibility.private'))
})
