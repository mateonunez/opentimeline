import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// Follow a space (ADR 0075, the `follow-space` preview): new stories in a followed space reach Following and lift in
// For you, only for readers with the preview on and only for spaces they read.
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_space_follows_${randomUUID().replaceAll('-', '')}`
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
const call = (who: Identity, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: who.headers, ...(payload ? { payload } : {}) })
const preview = async (who: Identity, enabled: boolean) =>
  assert.equal((await call(who, 'PUT', '/v1/feature-previews', { key: 'follow-space', enabled })).statusCode, 200)
async function story(who: Identity, space: string | null, title: string) {
  const id = randomUUID()
  const published = await call(who, 'POST', '/v1/events', {
    id,
    kind: 'post',
    space,
    presentation: { title },
    content: [{ type: 'text', text: `${title}: what changed and why it matters.` }],
  })
  assert.equal(published.statusCode, 201, published.body)
  return id
}
const following = async (who: Identity) =>
  (await call(who, 'GET', '/v1/following')).json() as {
    items: { conversationId: string; why: string; space?: { slug: string; name: string } }[]
    unread: number
  }
const follows = async (who: Identity) =>
  (await pool.query('SELECT space_id FROM space_follows WHERE actor_id=$1', [who.id])).rowCount

test('a followed space brings its new stories to Following and For you only while the preview is on', async () => {
  const owner = await identity(),
    reader = await identity('member', owner.org),
    author = await identity('member', owner.org)
  const builds = (await call(owner, 'POST', '/v1/spaces', { name: 'Builds' })).json()
  const followed = await call(reader, 'PUT', '/v1/spaces/builds/follow', { followed: true })
  assert.equal(followed.statusCode, 200, followed.body)
  assert.equal(followed.json().followed, true)
  assert.equal((await call(reader, 'GET', `/v1/spaces/${builds.id}`)).json().followed, true)
  assert.equal((await call(author, 'GET', `/v1/spaces/${builds.id}`)).json().followed, false)

  // Preview off: the follow is kept, but nothing reaches Following or For you.
  const quiet = await story(author, 'builds', 'Release candidate is green')
  assert.deepEqual((await following(reader)).items, [])
  assert.equal((await call(reader, 'GET', '/v1/inbox/status')).json().unread, 0)
  const before = (await call(reader, 'GET', '/v1/feed')).json()
  assert.equal(before.explanations[quiet]?.followedSpace, undefined)

  // Preview on: a later new story is a row "New in Builds"; For you lifts both stories in the space, and explains it.
  await preview(reader, true)
  const loud = await story(author, 'builds', 'Nightly build broke on the cache')
  const outside = await story(author, null, 'Lunch menu for Friday')
  const rows = await following(reader)
  assert.deepEqual(
    rows.items.map((i) => [i.conversationId, i.why, i.space]),
    [[loud, 'space', { slug: 'builds', name: 'Builds' }]],
  )
  assert.equal(rows.unread, 1)
  const feed = (await call(reader, 'GET', '/v1/feed')).json()
  assert.equal(feed.explanations[loud].followedSpace, true)
  assert.equal(feed.explanations[quiet].followedSpace, true)
  assert.equal(feed.explanations[outside].followedSpace, undefined)
  assert.ok(feed.ranking.diagnostics.followedSpace >= 2)

  // A reply is not a new story: the reader does not follow the story itself.
  const reply = await call(author, 'POST', '/v1/events', {
    id: randomUUID(),
    kind: 'reply',
    parentId: loud,
    content: [{ type: 'text', text: 'Cache key fixed, rebuilding now.' }],
  })
  assert.equal(reply.statusCode, 201, reply.body)
  assert.equal((await following(reader)).unread, 1)

  // Turning the preview off hides the rows it brought; turning it on again shows them.
  await preview(reader, false)
  assert.deepEqual((await following(reader)).items, [])
  assert.equal((await call(reader, 'GET', '/v1/inbox')).json().items.length, 0)
  await preview(reader, true)
  assert.equal((await following(reader)).items.length, 1)

  // Unfollow: no more rows from the space.
  const unfollowed = await call(reader, 'PUT', `/v1/spaces/${builds.id}/follow`, { followed: false })
  assert.equal(unfollowed.json().followed, false)
  await story(author, 'builds', 'Another build note')
  assert.equal((await following(reader)).items.length, 1)
  // The author never gets a row for their own story.
  await call(author, 'PUT', '/v1/spaces/builds/follow', { followed: true })
  await preview(author, true)
  await story(author, 'builds', 'Yet another build note')
  assert.deepEqual((await following(author)).items, [])
})

test('a private space is followed only by its members, and leaving it drops the follow', async () => {
  const owner = await identity(),
    manager = await identity('member', owner.org),
    member = await identity('member', owner.org),
    outsider = await identity('member', owner.org),
    foreign = await identity()
  for (const who of [owner, manager, member, outsider, foreign]) await preview(who, true)
  const vault = (await call(manager, 'POST', '/v1/spaces', { name: 'Vault', visibility: 'private' })).json()
  await call(manager, 'PUT', `/v1/spaces/${vault.id}/members/${member.id}`, { role: 'member' })
  const open = (await call(owner, 'POST', '/v1/spaces', { name: 'Open' })).json()

  // A non-member, an administrator who is not a member and a foreign member cannot follow it: not found.
  for (const who of [outsider, owner, foreign]) {
    const refused = await call(who, 'PUT', `/v1/spaces/${vault.id}/follow`, { followed: true })
    assert.equal(refused.statusCode, 404, refused.body)
    assert.equal(refused.json().error.code, 'SPACE_NOT_FOUND')
  }
  // Archived and unknown spaces cannot be followed either.
  assert.equal((await call(owner, 'PUT', `/v1/spaces/${open.id}/archived`, { archived: true })).statusCode, 200)
  assert.equal((await call(member, 'PUT', '/v1/spaces/open/follow', { followed: true })).statusCode, 404)
  assert.equal((await call(member, 'PUT', '/v1/spaces/nowhere/follow', { followed: true })).statusCode, 404)

  assert.equal((await call(member, 'PUT', '/v1/spaces/vault/follow', { followed: true })).statusCode, 200)
  const secret = await story(manager, 'vault', 'Zanzibarquux pricing')
  assert.deepEqual((await following(member)).items, [], 'a private follow stays out of global Following')
  assert.equal(await follows(member), 1, 'hiding private work preserves the explicit follow')
  assert.ok(
    (await call(member, 'GET', '/v1/events?space=vault')).json().items.some((e: { id: string }) => e.id === secret),
  )
  for (const who of [outsider, owner, foreign]) {
    assert.deepEqual((await following(who)).items, [])
    assert.equal((await call(who, 'GET', '/v1/inbox/status')).json().unread, 0)
  }

  // Removed from the space: the follow, its rows and its lift go at once, and later stories notify nobody outside.
  assert.equal((await call(manager, 'DELETE', `/v1/spaces/${vault.id}/members/${member.id}`)).statusCode, 200)
  assert.equal(await follows(member), 0)
  assert.deepEqual((await following(member)).items, [])
  await story(manager, 'vault', 'Zanzibarquux pricing, second pass')
  assert.deepEqual((await following(member)).items, [])
  assert.equal((await call(member, 'GET', '/v1/feed')).json().items.length, 0)

  // Making an open space private drops non-members' follows too.
  const open2 = (await call(manager, 'POST', '/v1/spaces', { name: 'Plans' })).json()
  assert.equal((await call(outsider, 'PUT', `/v1/spaces/${open2.id}/follow`, { followed: true })).statusCode, 200)
  assert.equal(await follows(outsider), 1)
  assert.equal((await call(manager, 'PATCH', `/v1/spaces/${open2.id}`, { visibility: 'private' })).statusCode, 200)
  assert.equal(await follows(outsider), 0)
})

test('inactive agents count no private work for an administrator outside the space', async () => {
  const owner = await identity(),
    manager = await identity('member', owner.org),
    agent = await identity('member', owner.org, manager.id)
  await preview(agent, true)
  const vault = (await call(manager, 'POST', '/v1/spaces', { name: 'Vault', visibility: 'private' })).json()
  assert.equal(
    (await call(manager, 'PUT', `/v1/spaces/${vault.id}/members/${agent.id}`, { role: 'member' })).statusCode,
    200,
  )
  assert.equal((await call(agent, 'PUT', `/v1/spaces/${vault.id}/follow`, { followed: true })).statusCode, 200)
  assert.equal(
    (
      await call(agent, 'POST', '/v1/events', {
        id: randomUUID(),
        kind: 'post',
        space: 'vault',
        content: [{ type: 'text', text: 'Zanzibarquux notes from the agent, private.' }],
      })
    ).statusCode,
    201,
  )
  // Its credential lapses, so administrators find it under inactive agents.
  await pool.query('UPDATE tokens SET revoked_at=now() WHERE actor_id=$1', [agent.id])
  const counts = async () => {
    const item = (await call(owner, 'GET', '/v1/people/inactive'))
      .json()
      .items.find((i: { person: { id: string } }) => i.person.id === agent.id)
    return { posts: item.posts, notifications: item.notifications }
  }
  const before = await counts()
  assert.deepEqual(before, { posts: 0, notifications: 0 })
  await story(manager, 'vault', 'Zanzibarquux pricing')
  assert.deepEqual(await counts(), before, 'a new private story adds nothing an administrator outside can count')
  assert.equal(
    (await pool.query("SELECT 1 FROM notifications WHERE actor_id=$1 AND reason='space'", [agent.id])).rowCount,
    1,
  )
})
