import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// The space previews (ADR 0075) against the private-space rule (ADR 0073): a private space's stories and everything
// derived from them (follows, pins, decisions, recap sources) do not exist for non-members, administrators included.
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_space_previews_privacy_${randomUUID().replaceAll('-', '')}`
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
const previews = async (who: Identity) => {
  for (const key of ['follow-space', 'pinned-stories', 'decisions', 'space-recap'])
    assert.equal((await call(who, 'PUT', '/v1/feature-previews', { key, enabled: true })).statusCode, 200)
}

/** An organization with a private space Vault (manager, member), an administrator outside it and a foreign owner. */
async function world() {
  const owner = await identity(),
    manager = await identity('member', owner.org),
    member = await identity('member', owner.org),
    outsider = await identity('member', owner.org),
    foreign = await identity()
  for (const who of [owner, manager, member, outsider, foreign]) await previews(who)
  const vault = (await call(manager, 'POST', '/v1/spaces', { name: 'Vault', visibility: 'private' })).json()
  assert.equal(
    (await call(manager, 'PUT', `/v1/spaces/${vault.id}/members/${member.id}`, { role: 'member' })).statusCode,
    200,
  )
  return { owner, manager, member, outsider, foreign, vault }
}

test('follow, pins, decisions and recap give outsiders exactly what a missing space or event gives', async () => {
  const { owner, manager, member, outsider, foreign, vault } = await world()
  const secret = await story(manager, 'vault', 'Zanzibarquux pricing')
  const reply = randomUUID()
  assert.equal(
    (
      await call(member, 'POST', '/v1/events', {
        id: reply,
        kind: 'reply',
        parentId: secret,
        content: [{ type: 'text', text: 'Zanzibarquux pricing agreed at the lower tier.' }],
      })
    ).statusCode,
    201,
  )
  assert.equal((await call(manager, 'PUT', `/v1/events/${reply}/decision`, { decided: true })).statusCode, 200)
  assert.equal((await call(manager, 'PUT', `/v1/spaces/${vault.id}/pins/${secret}`)).statusCode, 200)
  assert.equal((await call(member, 'PUT', `/v1/spaces/${vault.id}/follow`, { followed: true })).statusCode, 200)
  const missingEvent = randomUUID(),
    missingSpace = randomUUID()
  const since = new Date(Date.now() - 3_600_000).toISOString()
  const shape = (r: { statusCode: number; json: () => { error?: { code: string; message: string } } }) => [
    r.statusCode,
    r.json().error?.code,
    r.json().error?.message,
  ]
  for (const who of [outsider, owner, foreign]) {
    // Decisions: marking or listing.
    assert.deepEqual(
      shape(await call(who, 'PUT', `/v1/events/${reply}/decision`, { decided: false })),
      shape(await call(who, 'PUT', `/v1/events/${missingEvent}/decision`, { decided: false })),
    )
    for (const path of ['decisions', `recap-sources?since=${encodeURIComponent(since)}`])
      assert.deepEqual(
        shape(await call(who, 'GET', `/v1/spaces/${vault.id}/${path}`)),
        shape(await call(who, 'GET', `/v1/spaces/${missingSpace}/${path}`)),
        `${path} for ${who === owner ? 'admin' : who === outsider ? 'outsider' : 'foreign'}`,
      )
    // Pins: pinning the secret vs a missing story; listing.
    const pin = await call(who, 'PUT', `/v1/spaces/${vault.id}/pins/${secret}`)
    assert.deepEqual(shape(pin), shape(await call(who, 'PUT', `/v1/spaces/${vault.id}/pins/${missingEvent}`)))
    assert.deepEqual(
      shape(await call(who, 'GET', `/v1/spaces/${vault.id}/pins`)),
      shape(await call(who, 'GET', `/v1/spaces/${missingSpace}/pins`)),
    )
    // Following, inbox and For you stay empty; no event leaks the decision.
    assert.deepEqual((await call(who, 'GET', '/v1/following')).json().items, [])
    assert.equal((await call(who, 'GET', '/v1/inbox/status')).json().unread, 0)
    const feed = (await call(who, 'GET', '/v1/feed')).json()
    assert.ok(!JSON.stringify(feed).includes('Zanzibarquux'))
  }
  // An open story another space's manager can see: its decision mark names only who marked it.
  const open = await story(outsider, null, 'Open lunch plan')
  assert.equal((await call(owner, 'PUT', `/v1/events/${open}/decision`, { decided: true })).statusCode, 200)
  const seen = (await call(outsider, 'GET', `/v1/events/${open}`)).json()
  assert.deepEqual(Object.keys(seen.event?.decision ?? seen.decision ?? {}).sort(), ['at', 'markedBy'])
  // The decision audit entry in the private space is hidden from the administrator outside it.
  const audit = (await call(owner, 'GET', '/v1/audit')).json() as { action: string; targetId: string }[]
  assert.ok(!audit.some((e) => e.targetId === reply))
  // The member's Following row names the space; nothing reaches the outsider after a race-left follow either.
  await pool.query('INSERT INTO space_follows(organization_id,space_id,actor_id) VALUES($1,$2,$3)', [
    owner.org,
    vault.id,
    outsider.id,
  ])
  await story(manager, 'vault', 'Zanzibarquux pricing, second pass')
  assert.deepEqual((await call(outsider, 'GET', '/v1/following')).json().items, [])
  assert.ok(!JSON.stringify((await call(outsider, 'GET', '/v1/feed')).json()).includes('Zanzibarquux'))
})
