import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// Story status (ADR 0076, the `story-status` preview): who may mark a story open, blocked or resolved, the Latest filter,
// migration 050 and nothing of a private space's statuses for anyone outside it.
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_story_status_${randomUUID().replaceAll('-', '')}`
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
const set = (who: Identity, id: string, state: string) => call(who, 'PUT', `/v1/events/${id}/status`, { state })
const stateOf = async (who: Identity, id: string) => (await call(who, 'GET', `/v1/events/${id}`)).json().status?.state
const latest = async (who: Identity, query: string) => {
  const r = await call(who, 'GET', `/v1/events?${query}`)
  return { status: r.statusCode, ids: ((r.json().items ?? []) as { id: string }[]).map((e) => e.id) }
}

test('authors, space managers and administrators set a story status; agents only their own', async () => {
  const owner = await identity(),
    creator = await identity('member', owner.org),
    author = await identity('member', owner.org),
    bystander = await identity('member', owner.org),
    reader = await identity('reader', owner.org),
    agent = await identity('member', owner.org, creator.id)
  await call(creator, 'POST', '/v1/spaces', { name: 'Builds' })
  const root = await publish(author, { kind: 'post', space: 'builds', content: text('The nightly build fails.') })
  const reply = await publish(bystander, { kind: 'reply', parentId: root, content: text('Same on my machine.') })
  const own = await publish(agent, {
    kind: 'post',
    space: 'builds',
    content: text('Flaky test report for the nightly.'),
  })

  // Open is implicit: no status until someone sets one.
  assert.equal(await stateOf(bystander, root), undefined)
  // Its author blocks it; the story carries who and when, its replies carry nothing.
  const blocked = await set(author, root, 'blocked')
  assert.equal(blocked.statusCode, 200, blocked.body)
  assert.equal(blocked.json().status.state, 'blocked')
  assert.equal(blocked.json().status.setBy.id, author.id)
  assert.match(blocked.json().status.at, /^\d{4}-\d\d-\d\dT.*Z$/)
  assert.equal(await stateOf(bystander, root), 'blocked')
  assert.equal(await stateOf(bystander, reply), undefined)
  // A correction keeps the story's status, and setting it by the revision changes the same story.
  const revision = await publish(author, {
    kind: 'post',
    content: text('The nightly build fails on arm64 only.'),
    supersedesId: root,
    correctionReason: 'Narrowed down.',
  })
  assert.equal(await stateOf(bystander, revision), 'blocked')
  // The open space's creator and an administrator set others' stories; open clears it.
  assert.equal((await set(creator, revision, 'resolved')).json().status.state, 'resolved')
  assert.equal(await stateOf(bystander, root), 'resolved')
  assert.equal((await set(owner, root, 'open')).json().status, undefined)
  // Anyone else may not; a reader never writes; an agent sets only its own story; a reply has no status.
  assert.equal((await set(bystander, root, 'blocked')).statusCode, 403)
  assert.equal((await set(reader, root, 'blocked')).statusCode, 403)
  assert.equal((await set(agent, root, 'blocked')).statusCode, 403)
  assert.equal((await set(agent, own, 'resolved')).statusCode, 200)
  assert.equal((await set(author, reply, 'resolved')).json().error.code, 'INVALID_STORY_STATUS')
  assert.equal((await set(author, root, 'done')).statusCode, 400)
  // Each change is audited by story; setting the current status again changes nothing.
  assert.equal((await set(agent, own, 'resolved')).statusCode, 200)
  const audit = (
    await pool.query(
      "SELECT action,target_id FROM audit WHERE organization_id=$1 AND action LIKE 'story.status.%' ORDER BY id",
      [owner.org],
    )
  ).rows
  assert.deepEqual(
    audit.map((r) => `${r.action} ${r.target_id === root ? 'root' : r.target_id === own ? 'own' : r.target_id}`),
    ['story.status.blocked root', 'story.status.resolved root', 'story.status.open root', 'story.status.resolved own'],
  )
})

test('Latest filters stories by status, with their replies', async () => {
  const owner = await identity()
  await call(owner, 'POST', '/v1/spaces', { name: 'Triage' })
  const a = await publish(owner, { kind: 'post', space: 'triage', content: text('Login is down for every reader.') })
  const b = await publish(owner, {
    kind: 'question',
    space: 'triage',
    content: text('Who owns billing after the move?'),
  })
  const c = await publish(owner, {
    kind: 'post',
    space: 'triage',
    content: text('Release notes are drafted and ready.'),
  })
  const reply = await publish(owner, { kind: 'reply', parentId: a, content: text('Waiting on the provider.') })
  await set(owner, a, 'blocked')
  await set(owner, c, 'resolved')
  const space = 'space=triage&replies=include'
  assert.deepEqual((await latest(owner, `${space}&status=blocked`)).ids, [reply, a])
  assert.deepEqual((await latest(owner, `${space}&status=open`)).ids, [b])
  assert.deepEqual((await latest(owner, `${space}&status=resolved`)).ids, [c])
  assert.deepEqual((await latest(owner, space)).ids, [reply, c, b, a])
  assert.equal((await latest(owner, `${space}&status=closed`)).status, 400)
  // Deleting a story removes its status.
  assert.equal((await call(owner, 'DELETE', `/v1/events/${c}`)).statusCode, 200)
  assert.equal((await pool.query('SELECT 1 FROM story_statuses WHERE conversation_id=$1', [c])).rowCount, 0)
})

test("a private space's story status exists only for its members", async () => {
  const owner = await identity(),
    manager = await identity('member', owner.org),
    insider = await identity('member', owner.org),
    outsider = await identity('member', owner.org),
    foreign = await identity()
  const vault = (await call(manager, 'POST', '/v1/spaces', { name: 'Vault', visibility: 'private' })).json()
  await call(manager, 'PUT', `/v1/spaces/${vault.id}/members/${insider.id}`, { role: 'member' })
  const secret = await publish(insider, { kind: 'post', space: 'vault', content: text('Zanzibarquux rollout.') })
  // The private space's manager sets a member's story; members read it and filter by it.
  assert.equal((await set(manager, secret, 'blocked')).statusCode, 200)
  assert.equal(await stateOf(insider, secret), 'blocked')
  assert.deepEqual((await latest(insider, `space=${vault.id}&status=blocked`)).ids, [secret])
  for (const who of [manager, insider])
    assert.ok(!(await latest(who, 'status=blocked')).ids.includes(secret), 'members also keep private status scoped')
  // Outside it, an administrator who is not a member included: not found to set, read or filter, and no audit entry.
  for (const who of [outsider, foreign, owner]) {
    assert.equal((await set(who, secret, 'resolved')).statusCode, 404)
    assert.equal((await call(who, 'GET', `/v1/events/${secret}`)).statusCode, 404)
    assert.equal((await latest(who, `space=${vault.id}&status=blocked`)).status, 404)
    assert.ok(!(await latest(who, 'status=blocked')).ids.includes(secret))
  }
  const audit = (await call(owner, 'GET', '/v1/audit')).json() as { action: string }[]
  assert.ok(!audit.some((e) => e.action.startsWith('story.status.')))
  assert.equal(await stateOf(insider, secret), 'blocked')
})

test('migration 050 keeps only blocked and resolved rows, one per story', async () => {
  const owner = await identity()
  const root = await publish(owner, { kind: 'post', content: text('A story to check the table.') })
  const insert = (state: string) =>
    pool.query('INSERT INTO story_statuses(organization_id,conversation_id,state,set_by) VALUES($1,$2,$3,$4)', [
      owner.org,
      root,
      state,
      owner.id,
    ])
  // Open is the absence of a row, so the table refuses it, like any unknown state.
  await assert.rejects(insert('open'), { code: '23514' })
  await assert.rejects(insert('done'), { code: '23514' })
  await insert('blocked')
  await assert.rejects(insert('resolved'), { code: '23505' })
  // A story must exist in the same organization.
  await assert.rejects(
    pool.query('INSERT INTO story_statuses(organization_id,conversation_id,state,set_by) VALUES($1,$2,$3,$4)', [
      owner.org,
      randomUUID(),
      'blocked',
      owner.id,
    ]),
    { code: '23503' },
  )
})
