import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// Pinned stories (ADR 0075, the `pinned-stories` preview): those who manage a space pin up to three of its stories,
// in pin order; nobody outside a private space reads its pins.
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_space_pins_${randomUUID().replaceAll('-', '')}`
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
const pins = async (who: Identity, space: string) => {
  const r = await call(who, 'GET', `/v1/spaces/${space}/pins`)
  return { status: r.statusCode, ids: ((r.json().items ?? []) as { id: string }[]).map((e) => e.id) }
}

test('those who manage a space pin up to three of its stories, in pin order; deleting one unpins it', async () => {
  const owner = await identity(),
    creator = await identity('member', owner.org),
    member = await identity('member', owner.org),
    agent = await identity('member', owner.org, creator.id)
  const builds = (await call(creator, 'POST', '/v1/spaces', { name: 'Builds' })).json()
  await call(owner, 'POST', '/v1/spaces', { name: 'Other' })
  const [a, b, c, d] = [
    await story(member, 'builds', 'Alpha'),
    await story(member, 'builds', 'Beta'),
    await story(member, 'builds', 'Gamma'),
    await story(member, 'builds', 'Delta'),
  ]
  const elsewhere = await story(member, 'other', 'Elsewhere')
  const pin = (who: Identity, id: string) => call(who, 'PUT', `/v1/spaces/${builds.id}/pins/${id}`)
  // The open space's creator and an administrator manage it; a member and an agent do not.
  assert.equal((await pin(creator, c)).statusCode, 200)
  assert.equal((await pin(owner, a)).statusCode, 200)
  for (const who of [member, agent]) assert.equal((await pin(who, b)).statusCode, 403)
  // Pinning twice changes nothing; the order is pin order, not story order.
  const again = await pin(creator, c)
  assert.deepEqual(
    again.json().items.map((e: { id: string }) => e.id),
    [c, a],
  )
  assert.equal((await pin(creator, b)).statusCode, 200)
  const full = await pin(creator, d)
  assert.equal(full.statusCode, 409)
  assert.equal(full.json().error.code, 'PIN_LIMIT')
  // Only a live story of this space, never a reply or another space's story.
  const reply = randomUUID()
  await call(member, 'POST', '/v1/events', {
    id: reply,
    kind: 'reply',
    parentId: a,
    content: [{ type: 'text', text: 'Agreed.' }],
  })
  await call(creator, 'DELETE', `/v1/spaces/${builds.id}/pins/${b}`)
  assert.equal((await pin(creator, reply)).json().error.code, 'INVALID_PIN')
  assert.equal((await pin(creator, elsewhere)).json().error.code, 'INVALID_PIN')
  // Every reader sees the pins, in pin order.
  assert.deepEqual((await pins(member, 'builds')).ids, [c, a])
  // A member cannot unpin.
  assert.equal((await call(member, 'DELETE', `/v1/spaces/${builds.id}/pins/${c}`)).statusCode, 403)
  // Deleting a pinned story unpins it and frees its place.
  assert.equal((await call(member, 'DELETE', `/v1/events/${c}`)).statusCode, 200)
  assert.deepEqual((await pins(member, 'builds')).ids, [a])
  assert.equal(
    (await pool.query('SELECT 1 FROM space_pins WHERE conversation_id=$1', [c])).rowCount,
    0,
    'the deleted story left the pins',
  )
  assert.equal((await pin(creator, b)).statusCode, 200)
  assert.equal((await pin(creator, d)).statusCode, 200)
  assert.deepEqual((await pins(member, 'builds')).ids, [a, b, d])
})

test("a private space's pins exist only for its members", async () => {
  const owner = await identity(),
    manager = await identity('member', owner.org),
    insider = await identity('member', owner.org),
    outsider = await identity('member', owner.org),
    foreign = await identity()
  const vault = (await call(manager, 'POST', '/v1/spaces', { name: 'Vault', visibility: 'private' })).json()
  await call(manager, 'PUT', `/v1/spaces/${vault.id}/members/${insider.id}`, { role: 'member' })
  const secret = await story(manager, 'vault', 'Zanzibarquux plan')
  assert.equal((await call(manager, 'PUT', `/v1/spaces/${vault.id}/pins/${secret}`)).statusCode, 200)
  assert.deepEqual((await pins(insider, vault.id)).ids, [secret])
  // A non-member and a foreign member find no such space.
  // An administrator outside it too: pins are the space's stories, which do not exist for them.
  for (const who of [outsider, foreign, owner]) assert.equal((await pins(who, vault.id)).status, 404)
  // An administrator outside the space manages it but cannot pin or unpin a story they cannot read: not found, and the
  // member's pin survives.
  assert.equal((await call(owner, 'PUT', `/v1/spaces/${vault.id}/pins/${secret}`)).statusCode, 404)
  assert.equal((await call(owner, 'DELETE', `/v1/spaces/${vault.id}/pins/${secret}`)).statusCode, 404)
  assert.deepEqual((await pins(insider, vault.id)).ids, [secret])
  // Pin activity names the story, so the audit log shows none of it to the administrator outside.
  await call(manager, 'DELETE', `/v1/spaces/${vault.id}/pins/${secret}`)
  await call(manager, 'PUT', `/v1/spaces/${vault.id}/pins/${secret}`)
  const audit = (await call(owner, 'GET', '/v1/audit')).json() as { action: string }[]
  assert.ok(!audit.some((e) => e.action === 'space.pinned' || e.action === 'space.unpinned'))
  const insiders = (
    await pool.query("SELECT target_id FROM audit WHERE action IN ('space.pinned','space.unpinned') AND actor_id=$1", [
      manager.id,
    ])
  ).rows
  assert.deepEqual(new Set(insiders.map((r) => r.target_id)), new Set([secret]))
  // Removed from the space, the insider reads its pins no more.
  await call(manager, 'DELETE', `/v1/spaces/${vault.id}/members/${insider.id}`)
  assert.equal((await pins(insider, vault.id)).status, 404)
})
