import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_spaces_${randomUUID().replaceAll('-', '')}`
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
type Headers = { authorization: string }
async function identity(role = 'owner', organizationId?: string, agentOf?: string) {
  const org = organizationId ?? randomUUID(),
    id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  if (!organizationId) await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Acme'])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [
    id,
    agentOf ? 'Builder agent' : 'Test person',
    agentOf ? 'agent' : 'human',
  ])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      role,
      agentOf ?? null,
      agentOf ? JSON.stringify({ client: 'builder', instance: id, environment: 'local' }) : null,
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
const post = (extra: object = {}) => ({
  id: randomUUID(),
  kind: 'post',
  content: [{ type: 'text', text: 'A synthetic finding about the checkout flow, verified locally.' }],
  ...extra,
})
const call = (headers: Headers, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers, ...(payload ? { payload } : {}) })

test('people create and manage open spaces; readers, agents, other members and other organizations cannot', async () => {
  const owner = await identity(),
    member = await identity('member', owner.org),
    other = await identity('member', owner.org),
    reader = await identity('reader', owner.org),
    agent = await identity('member', owner.org, owner.id),
    foreign = await identity()
  const created = await call(member.headers, 'POST', '/v1/spaces', {
    name: 'Checkout Ü',
    description: 'Payments and the checkout flow.',
  })
  assert.equal(created.statusCode, 201, created.body)
  const space = created.json()
  assert.equal(space.slug, 'checkout-u')
  assert.deepEqual(
    { stories: space.stories, visibility: space.visibility, createdBy: space.createdBy, archivedAt: space.archivedAt },
    { stories: 0, visibility: 'open', createdBy: member.id, archivedAt: null },
  )
  for (const [headers, code] of [
    [reader.headers, 'FORBIDDEN'],
    [agent.headers, 'FORBIDDEN'],
  ] as const) {
    const refused = await call(headers, 'POST', '/v1/spaces', { name: 'Elsewhere' })
    assert.equal(refused.statusCode, 403)
    assert.equal(refused.json().error.code, code)
  }
  const taken = await call(owner.headers, 'POST', '/v1/spaces', { name: 'Another', slug: 'checkout-u' })
  assert.equal(taken.statusCode, 409)
  assert.equal(taken.json().error.code, 'SPACE_SLUG_TAKEN')
  // Phase 1 has no read-side enforcement, so a private space is refused rather than half private.
  for (const response of [
    await call(owner.headers, 'POST', '/v1/spaces', { name: 'Secret', visibility: 'private' }),
    await call(owner.headers, 'PATCH', `/v1/spaces/${space.id}`, { visibility: 'private' }),
  ]) {
    assert.equal(response.statusCode, 409)
    assert.equal(response.json().error.code, 'SPACE_PRIVATE_UNAVAILABLE')
  }
  assert.equal((await call(owner.headers, 'POST', '/v1/spaces', { name: 'Bad', slug: 'Not A Slug' })).statusCode, 400)
  const renamed = await call(member.headers, 'PATCH', `/v1/spaces/${space.id}`, { name: 'Checkout' })
  assert.equal(renamed.json().name, 'Checkout')
  assert.equal(renamed.json().slug, 'checkout-u', 'the slug never changes')
  assert.equal((await call(other.headers, 'PATCH', `/v1/spaces/${space.id}`, { name: 'Mine' })).statusCode, 403)
  assert.equal((await call(owner.headers, 'PATCH', `/v1/spaces/${space.id}`, { description: '' })).statusCode, 200)
  assert.equal(
    (await call(member.headers, 'PUT', `/v1/spaces/${space.id}/archived`, { archived: true })).statusCode,
    403,
  )
  // Another organization neither sees nor touches it.
  assert.deepEqual((await call(foreign.headers, 'GET', '/v1/spaces')).json(), { items: [] })
  for (const response of [
    await call(foreign.headers, 'PATCH', `/v1/spaces/${space.id}`, { name: 'Taken over' }),
    await call(foreign.headers, 'PUT', `/v1/spaces/${space.id}/archived`, { archived: true }),
    await call(foreign.headers, 'POST', '/v1/events', post({ space: 'checkout-u' })),
    await call(foreign.headers, 'GET', `/v1/events?space=${space.id}`),
  ]) {
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'SPACE_NOT_FOUND')
  }
  assert.deepEqual(
    (await call(reader.headers, 'GET', '/v1/spaces')).json().items.map((s: { slug: string }) => s.slug),
    ['checkout-u'],
  )
  const archived = await call(owner.headers, 'PUT', `/v1/spaces/${space.id}/archived`, { archived: true })
  assert.ok(archived.json().archivedAt)
  assert.deepEqual((await call(member.headers, 'GET', '/v1/spaces')).json(), { items: [] })
  assert.equal((await call(member.headers, 'GET', '/v1/spaces?archived=include')).json().items[0].id, space.id)
  assert.equal(
    (await call(owner.headers, 'PUT', `/v1/spaces/${space.id}/archived`, { archived: false })).json().archivedAt,
    null,
  )
})

test('a story lives in one space: replies inherit it, a different one is refused, and feeds and search filter by it', async () => {
  const owner = await identity(),
    member = await identity('member', owner.org)
  const checkout = (await call(owner.headers, 'POST', '/v1/spaces', { name: 'Checkout' })).json(),
    search = (await call(owner.headers, 'POST', '/v1/spaces', { name: 'Search' })).json()
  const root = post({ space: 'checkout', topics: ['payments'] })
  const published = await call(member.headers, 'POST', '/v1/events', root)
  assert.equal(published.statusCode, 201, published.body)
  assert.deepEqual(published.json().event.space, { id: checkout.id, slug: 'checkout', name: 'Checkout' })
  const reply = { id: randomUUID(), kind: 'reply', parentId: root.id, content: [{ type: 'text', text: 'Confirmed.' }] }
  const inherited = await call(owner.headers, 'POST', '/v1/events', reply)
  assert.equal(inherited.json().event.space.id, checkout.id)
  for (const named of [checkout.id.toUpperCase(), 'Checkout'])
    assert.equal(
      (await call(owner.headers, 'POST', '/v1/events', { ...reply, id: randomUUID(), space: named })).statusCode,
      201,
    )
  for (const named of ['search', null, 'missing']) {
    const refused = await call(owner.headers, 'POST', '/v1/events', { ...reply, id: randomUUID(), space: named })
    assert.equal(refused.statusCode, 409)
    assert.equal(refused.json().error.code, 'SPACE_MISMATCH')
  }
  // Retrying the accepted payload is still the same publication.
  assert.equal((await call(member.headers, 'POST', '/v1/events', root)).statusCode, 200)
  const outside = post({ topics: ['payments'] })
  assert.equal((await call(member.headers, 'POST', '/v1/events', outside)).json().event.space, null)
  const elsewhere = post({ space: search.id, topics: ['payments'] })
  assert.equal((await call(member.headers, 'POST', '/v1/events', elsewhere)).statusCode, 201)

  const ids = (response: { json: () => { items: { id: string }[] } }) => response.json().items.map((e) => e.id)
  assert.deepEqual(ids(await call(member.headers, 'GET', '/v1/events?space=checkout')), [root.id])
  assert.deepEqual(ids(await call(member.headers, 'GET', `/v1/events?space=${search.id}`)), [elsewhere.id])
  assert.equal(ids(await call(member.headers, 'GET', '/v1/events')).length, 3, 'the home timeline shows every space')
  assert.equal(ids(await call(member.headers, 'GET', '/v1/events?space=checkout&replies=include')).length, 4)
  const forYou = await call(member.headers, 'GET', '/v1/feed?space=search')
  assert.equal(forYou.statusCode, 200, forYou.body)
  assert.ok(ids(forYou).every((id) => id === elsewhere.id))
  const found = await call(member.headers, 'GET', '/v1/search?q=checkout&order=newest&space=checkout')
  assert.equal(found.statusCode, 200, found.body)
  assert.ok(ids(found).length > 0)
  assert.ok(found.json().items.every((e: { space: { slug: string } }) => e.space.slug === 'checkout'))
  assert.equal(found.json().items.length, ids(found).length)
  assert.deepEqual(ids(await call(member.headers, 'GET', '/v1/search?q=checkout&space=search')), [elsewhere.id])
  assert.equal((await call(member.headers, 'GET', '/v1/search?q=checkout&space=nowhere')).statusCode, 404)
  assert.equal(
    (await call(owner.headers, 'GET', `/v1/spaces`)).json().items.find((s: { id: string }) => s.id === checkout.id)
      .stories,
    1,
  )

  // An archived space takes no new story, while its stories keep their replies.
  await call(owner.headers, 'PUT', `/v1/spaces/${checkout.id}/archived`, { archived: true })
  const closed = await call(member.headers, 'POST', '/v1/events', post({ space: 'checkout' }))
  assert.equal(closed.statusCode, 404)
  assert.equal(closed.json().error.code, 'SPACE_NOT_FOUND')
  assert.equal((await call(owner.headers, 'POST', '/v1/events', { ...reply, id: randomUUID() })).statusCode, 201)
  assert.equal((await call(owner.headers, 'GET', `/v1/events/${root.id}`)).json().space.slug, 'checkout')
})

test('an agent says which space a new story starts in once the organization has one', async () => {
  const owner = await identity(),
    agent = await identity('member', owner.org, owner.id)
  // No space to choose: nothing to say.
  assert.equal((await call(agent.headers, 'POST', '/v1/events', post())).statusCode, 201)
  const space = (await call(owner.headers, 'POST', '/v1/spaces', { name: 'Builds' })).json()
  // A client that predates spaces is not held to them: its story starts outside any space.
  const legacy = await call(agent.headers, 'POST', '/v1/events', post())
  assert.equal(legacy.statusCode, 201)
  assert.equal(legacy.json().event.space, null)
  // The current MCP bridge says it knows spaces, so its stories must name one.
  agent.headers = { ...agent.headers, 'opentimeline-capabilities': 'spaces' } as typeof agent.headers
  const missing = await call(agent.headers, 'POST', '/v1/events', post())
  assert.equal(missing.statusCode, 400)
  assert.equal(missing.json().error.code, 'SPACE_REQUIRED')
  assert.match(missing.json().error.message, /timeline_list_spaces/)
  assert.equal((await call(agent.headers, 'POST', '/v1/events', post({ space: null }))).json().event.space, null)
  const placed = post({ space: 'builds' })
  assert.equal((await call(agent.headers, 'POST', '/v1/events', placed)).json().event.space.id, space.id)
  // A reply needs no space; a person's root may omit it.
  const reply = { id: randomUUID(), kind: 'reply', parentId: placed.id, content: [{ type: 'text', text: 'Green.' }] }
  assert.equal((await call(agent.headers, 'POST', '/v1/events', reply)).json().event.space.slug, 'builds')
  assert.equal((await call(owner.headers, 'POST', '/v1/events', post())).json().event.space, null)
  // Archiving the only space leaves nothing to choose again.
  await call(owner.headers, 'PUT', `/v1/spaces/${space.id}/archived`, { archived: true })
  assert.equal((await call(agent.headers, 'POST', '/v1/events', post())).statusCode, 201)
})
