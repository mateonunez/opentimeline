import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// Decisions (ADR 0075, the `decisions` preview): who may mark a post or reply as a decision, a space's decisions newest
// first, and nothing of a private space's decisions for anyone outside it.
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_decisions_${randomUUID().replaceAll('-', '')}`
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
async function publish(who: Identity, payload: object) {
  const id = randomUUID()
  const r = await call(who, 'POST', '/v1/events', { id, ...payload })
  assert.equal(r.statusCode, 201, r.body)
  return id
}
const text = (value: string) => [{ type: 'text', text: value }]
const mark = (who: Identity, id: string, decided = true) => call(who, 'PUT', `/v1/events/${id}/decision`, { decided })
const listed = async (who: Identity, space: string, cursor?: string) => {
  const r = await call(
    who,
    'GET',
    `/v1/spaces/${space}/decisions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
  )
  const body = r.json()
  return { status: r.statusCode, ids: ((body.items ?? []) as { id: string }[]).map((e) => e.id), body }
}

test('authors, story authors, space managers and administrators mark decisions; agents mark only their own', async () => {
  const owner = await identity(),
    creator = await identity('member', owner.org),
    author = await identity('member', owner.org),
    replier = await identity('member', owner.org),
    bystander = await identity('member', owner.org),
    reader = await identity('reader', owner.org),
    agent = await identity('member', owner.org, creator.id)
  await call(creator, 'POST', '/v1/spaces', { name: 'Plans' })
  const root = await publish(author, { kind: 'post', space: 'plans', content: text('Which cache do we ship?') })
  const a = await publish(replier, { kind: 'reply', parentId: root, content: text('We ship the disk cache in 0.3.') })
  const b = await publish(replier, { kind: 'reply', parentId: root, content: text('We drop the memory cache.') })
  const c = await publish(agent, { kind: 'reply', parentId: root, content: text('Benchmarks attached; disk wins.') })
  const question = await publish(author, {
    kind: 'question',
    space: 'plans',
    content: text('Who owns the cache after the release?'),
  })

  // Its author marks a reply; the badge carries who and when.
  const own = await mark(replier, a)
  assert.equal(own.statusCode, 200, own.body)
  assert.equal(own.json().decision.markedBy.id, replier.id)
  assert.match(own.json().decision.at, /^\d{4}-\d\d-\d\dT.*Z$/)
  assert.equal((await call(bystander, 'GET', `/v1/events/${a}`)).json().decision.markedBy.id, replier.id)
  // The story's author, the open space's creator and an administrator mark others' contributions.
  assert.equal((await mark(author, b)).statusCode, 200)
  assert.equal((await mark(creator, b, false)).statusCode, 200)
  assert.equal((await call(bystander, 'GET', `/v1/events/${b}`)).json().decision, undefined)
  assert.equal((await mark(owner, b)).statusCode, 200)
  // Anyone else may not; a reader never writes; an agent marks only its own; a question is no decision.
  assert.equal((await mark(bystander, root)).statusCode, 403)
  assert.equal((await mark(reader, root)).statusCode, 403)
  assert.equal((await mark(agent, root)).statusCode, 403)
  assert.equal((await mark(agent, c)).statusCode, 200)
  assert.equal((await mark(author, question)).json().error.code, 'INVALID_DECISION')

  // Newest mark first, each reply naming its story.
  const list = await listed(bystander, 'plans')
  assert.deepEqual(list.ids, [c, b, a])
  assert.equal(list.body.stories[root], 'Which cache do we ship?')
  assert.equal(list.body.nextCursor, null)
  // Deleting a decision removes it.
  assert.equal((await call(replier, 'DELETE', `/v1/events/${a}`)).statusCode, 200)
  assert.deepEqual((await listed(bystander, 'plans')).ids, [c, b])
  assert.equal((await mark(replier, a)).statusCode, 404)
  assert.equal((await listed(bystander, 'nowhere')).status, 404)
})

test('a space lists its decisions twenty a page', async () => {
  const owner = await identity()
  await call(owner, 'POST', '/v1/spaces', { name: 'Log' })
  const root = await publish(owner, { kind: 'post', space: 'log', content: text('Decision log for the release.') })
  const ids: string[] = []
  for (let i = 0; i < 22; i++) {
    const id = await publish(owner, { kind: 'reply', parentId: root, content: text(`Decision number ${i}.`) })
    assert.equal((await mark(owner, id)).statusCode, 200)
    ids.unshift(id)
  }
  const first = await listed(owner, 'log')
  assert.equal(first.ids.length, 20)
  const second = await listed(owner, 'log', first.body.nextCursor)
  assert.deepEqual([...first.ids, ...second.ids], ids)
  assert.equal(second.body.nextCursor, null)
  assert.equal((await listed(owner, 'log', 'nonsense')).status, 400)
})

test("a private space's decisions exist only for its members", async () => {
  const owner = await identity(),
    manager = await identity('member', owner.org),
    insider = await identity('member', owner.org),
    outsider = await identity('member', owner.org),
    foreign = await identity()
  const vault = (await call(manager, 'POST', '/v1/spaces', { name: 'Vault', visibility: 'private' })).json()
  await call(manager, 'PUT', `/v1/spaces/${vault.id}/members/${insider.id}`, { role: 'member' })
  const root = await publish(insider, { kind: 'post', space: 'vault', content: text('Zanzibarquux pricing options.') })
  const reply = await publish(insider, { kind: 'reply', parentId: root, content: text('Zanzibarquux at nine.') })
  // A private space's manager marks a member's reply.
  assert.equal((await mark(manager, reply)).statusCode, 200)
  assert.deepEqual((await listed(insider, vault.id)).ids, [reply])
  // Outside it, an administrator who is not a member included: not found to mark or to list.
  for (const who of [outsider, foreign, owner]) {
    assert.equal((await mark(who, reply)).statusCode, 404)
    assert.equal((await listed(who, vault.id)).status, 404)
  }
  // Removed from the space, a former member lists nothing more.
  await call(manager, 'DELETE', `/v1/spaces/${vault.id}/members/${insider.id}`)
  assert.equal((await listed(insider, vault.id)).status, 404)
})
