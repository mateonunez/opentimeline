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
const schema = `test_private_metadata_${randomUUID().replaceAll('-', '')}`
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
// Metadata guarantees: beyond content, a private story leaves no id, count, boundary or state for a non-member to read.

test('reusing a taken event id is the same conflict whether its story is private or open', async () => {
  const w = await world()
  const probe = (id: string) =>
    call(w.outsider, 'POST', '/v1/events', {
      id,
      kind: 'post',
      content: text('Probing whether this identifier already exists here.'),
    })
  const [secret, open] = [await probe(w.root.id), await probe(w.open.id)]
  assert.equal(secret.statusCode, 409)
  assert.deepEqual(
    [secret.statusCode, secret.json().error.code, secret.json().error.message],
    [open.statusCode, open.json().error.code, open.json().error.message],
  )
  // The author still gets an idempotent retry; after leaving the space it is gone, as every read says.
  assert.equal((await call(w.manager, 'POST', '/v1/events', w.root)).statusCode, 200)
  const reply = { ...w.reply, id: randomUUID(), mentions: [] }
  assert.equal((await call(w.insider, 'POST', '/v1/events', reply)).statusCode, 201)
  assert.equal((await call(w.manager, 'DELETE', `/v1/spaces/${w.vault.id}/members/${w.insider.id}`)).statusCode, 200)
  assert.equal((await call(w.insider, 'POST', '/v1/events', reply)).statusCode, 404)
})

test('catch-up, For you and search boundaries and checkpoints count only what the reader can see', async () => {
  const w = await world()
  // Two open matches so relevance search pages; then private activity is the newest in the organization.
  const extra = { id: randomUUID(), kind: 'post', content: text('Zanzibarquux, more open notes for paging.') }
  assert.equal((await call(w.manager, 'POST', '/v1/events', extra)).statusCode, 201)
  const secret = {
    id: randomUUID(),
    kind: 'reply',
    parentId: w.root.id,
    content: text('Private late zanzibarquux note.'),
  }
  assert.equal((await call(w.manager, 'POST', '/v1/events', secret)).statusCode, 201)
  const seen = (await call(w.manager, 'GET', `/v1/events/${secret.id}`)).json()
  const visible = (await call(w.outsider, 'GET', `/v1/events/${extra.id}`)).json()
  const catchUp = (await call(w.outsider, 'GET', '/v1/catch-up?since=0')).json()
  assert.equal(catchUp.catchUp.snapshot, visible.sequence)
  const feed = (await call(w.outsider, 'GET', '/v1/feed?limit=5')).json()
  assert.equal(feed.ranking.cutoff, visible.sequence)
  const search = (await call(w.outsider, 'GET', '/v1/search?q=zanzibarquux&order=relevance&limit=1')).json()
  const asof = /^r2:\d+:\d+:[a-f0-9]{16}:(\d+):/.exec(search.nextCursor ?? '')?.[1]
  assert.equal(Number(asof), Date.parse(visible.time))
  const beyond = await call(w.outsider, 'PUT', '/v1/catch-up/checkpoint', { through: seen.sequence })
  assert.equal(beyond.statusCode, 400, 'a sequence only a private event has is beyond available activity')
  assert.equal(
    (await call(w.outsider, 'PUT', '/v1/catch-up/checkpoint', { through: visible.sequence })).statusCode,
    200,
  )
  // Global activity excludes private work even for members.
  assert.equal((await call(w.insider, 'GET', '/v1/catch-up?since=0')).json().catchUp.snapshot, visible.sequence)
})

test('an Ask selects a private source only from inside its space, and its ids never reach non-members', async () => {
  const w = await world()
  const ask = (extra: object) => ({
    id: randomUUID(),
    kind: 'question',
    content: text('Summarize the private rollout for me, in a few lines.'),
    ...extra,
  })
  // From outside the space, a private source is refused like an unreadable one, even for a member.
  const outside = await call(
    w.manager,
    'POST',
    '/v1/events',
    ask({ ask: { targetActorId: w.insiderAgent.id, sourceEventIds: [w.root.id] } }),
  )
  assert.equal(outside.json().error?.code, 'INVALID_ASK_SOURCE', outside.body)
  // Inside it, the question stays as private as its source.
  const inside = ask({ space: 'vault', ask: { targetActorId: w.insiderAgent.id, sourceEventIds: [w.root.id] } })
  assert.equal((await call(w.manager, 'POST', '/v1/events', inside)).statusCode, 201)
  assert.deepEqual((await call(w.insider, 'GET', `/v1/events/${inside.id}`)).json().ask.sourceEventIds, [w.root.id])
  assert.equal((await call(w.outsider, 'GET', `/v1/events/${inside.id}`)).statusCode, 404)

  // A space that turns private later: an open Ask that selected its story keeps working for members only.
  const lab = (await call(w.manager, 'POST', '/v1/spaces', { name: 'Lab' })).json()
  const note = {
    id: randomUUID(),
    kind: 'post',
    space: 'lab',
    content: text('A lab note on the zanzibarquux rollout.'),
  }
  assert.equal((await call(w.manager, 'POST', '/v1/events', note)).statusCode, 201)
  const question = ask({ space: null, ask: { targetActorId: w.insiderAgent.id, sourceEventIds: [note.id] } })
  assert.equal((await call(w.manager, 'POST', '/v1/events', question)).statusCode, 201)
  // The earlier Ask in the vault is withdrawn, so the agent's next claim is this one.
  const insideAsk = (await call(w.manager, 'GET', `/v1/events/${inside.id}`)).json().ask.id
  assert.equal((await call(w.manager, 'DELETE', `/v1/asks/${insideAsk}`)).statusCode, 200)
  const delivery = (await call(w.insiderAgent, 'POST', '/v1/asks/claim')).json().delivery
  assert.equal(delivery.questionId, question.id)
  const context = await call(w.insiderAgent, 'POST', `/v1/asks/${delivery.id}/context`, { lease: delivery.lease })
  assert.equal(context.statusCode, 200, context.body)
  const answered = await call(w.insiderAgent, 'POST', `/v1/asks/${delivery.id}/answer`, {
    lease: delivery.lease,
    text: 'Here is a short summary of the requested material.',
    contextReceiptId: context.json().receipt.id,
  })
  assert.ok(answered.statusCode < 300, answered.body)
  assert.equal((await call(w.manager, 'PATCH', `/v1/spaces/${lab.id}`, { visibility: 'private' })).statusCode, 200)
  const read = await call(w.outsider, 'GET', `/v1/events/${question.id}`)
  assert.equal(read.statusCode, 200)
  assert.ok(!read.body.includes(note.id), 'the question names no unreadable source')
  const receipt = await call(w.outsider, 'GET', `/v1/events/${delivery.responseId}/answer-context`)
  assert.equal(receipt.statusCode, 200, receipt.body)
  assert.equal(receipt.json().receipt.redacted, true)
  assert.deepEqual(receipt.json().receipt.eventIds, [])
  assert.ok(!receipt.body.includes(note.id) && !/lab note/i.test(receipt.body), receipt.body)
  // The manager, a member of Lab, still reads the whole receipt.
  const full = (await call(w.manager, 'GET', `/v1/events/${delivery.responseId}/answer-context`)).json()
  assert.equal(full.receipt.redacted, false)
  assert.ok(full.receipt.eventIds.includes(note.id))
})

test('administrators outside a private space see no private ids in the audit log and cannot cancel its Asks', async () => {
  const w = await world()
  const question = {
    id: randomUUID(),
    kind: 'reply',
    parentId: w.root.id,
    content: text('Can you check the zanzibarquux rollout?'),
    ask: { targetActorId: w.insiderAgent.id },
  }
  assert.equal((await call(w.manager, 'POST', '/v1/events', question)).statusCode, 201)
  const askId = (await call(w.manager, 'GET', `/v1/events/${question.id}`)).json().ask.id as string
  const audit = (await call(w.owner, 'GET', '/v1/audit')).json() as { action: string; targetId: string | null }[]
  const hidden = [w.root.id, w.reply.id, question.id, askId]
  assert.ok(!audit.some((a) => !a.targetId || hidden.includes(a.targetId)), 'audit shows private entries')
  assert.ok(!audit.some((a) => a.action === 'ask.queued'), 'the private Ask leaves no entry')
  assert.ok(
    audit.some((a) => a.action === 'event.created' && a.targetId === w.open.id),
    'open entries stay',
  )
  assert.ok(
    audit.some((a) => a.action === 'space.created' && a.targetId === w.vault.id),
    'spaces stay listed',
  )
  // An administrator who is a member reads them all.
  const join = (method: 'PUT' | 'DELETE') =>
    call(
      w.manager,
      method,
      `/v1/spaces/${w.vault.id}/members/${w.owner.id}`,
      method === 'PUT' ? { role: 'member' } : undefined,
    )
  assert.equal((await join('PUT')).statusCode, 200)
  assert.ok(
    ((await call(w.owner, 'GET', '/v1/audit')).json() as { targetId: string }[]).some((a) => a.targetId === askId),
  )
  assert.equal((await join('DELETE')).statusCode, 200)
  const outsiderCancel = await call(w.outsider, 'DELETE', `/v1/asks/${askId}`)
  const unknownCancel = await call(w.outsider, 'DELETE', `/v1/asks/${randomUUID()}`)
  assert.equal(outsiderCancel.statusCode, 404)
  assert.equal(unknownCancel.statusCode, 404)
  assert.equal((await call(w.owner, 'DELETE', `/v1/asks/${askId}`)).statusCode, 404)
  assert.equal((await call(w.manager, 'GET', `/v1/events/${question.id}`)).json().ask.state, 'queued')
  assert.equal((await call(w.manager, 'DELETE', `/v1/asks/${askId}`)).json().state, 'cancelled')
})

test('unread counts never include a notification the reader cannot open', async () => {
  const w = await world()
  // A stale notification, as a membership race could leave behind.
  await pool.query(
    'INSERT INTO notifications(organization_id,actor_id,event_id,conversation_id,reason) VALUES($1,$2,$3,$4,$5)',
    [w.owner.org, w.outsider.id, w.reply.id, w.root.id, 'mention'],
  )
  assert.equal((await call(w.outsider, 'GET', '/v1/inbox/status')).json().unread, 0)
  assert.equal((await call(w.outsider, 'GET', '/v1/inbox')).json().unread, 0)
  assert.equal((await call(w.outsider, 'GET', '/v1/following')).json().unread, 0)
})

test('a stored checkpoint above what the reader can now see reads as caught up', async () => {
  const w = await world()
  // (a) A reader checkpoints through an open space's story, then the space turns private.
  const team = (await call(w.manager, 'POST', '/v1/spaces', { name: 'Team' })).json()
  const story = { id: randomUUID(), kind: 'post', space: 'team', content: text('The newest open team story for now.') }
  assert.equal((await call(w.manager, 'POST', '/v1/events', story)).statusCode, 201)
  const sequence = (await call(w.outsider, 'GET', `/v1/events/${story.id}`)).json().sequence
  assert.equal((await call(w.outsider, 'PUT', '/v1/catch-up/checkpoint', { through: sequence })).statusCode, 200)
  assert.equal((await call(w.manager, 'PATCH', `/v1/spaces/${team.id}`, { visibility: 'private' })).statusCode, 200)
  const outsider = await call(w.outsider, 'GET', '/v1/catch-up')
  assert.equal(outsider.statusCode, 200, outsider.body)
  assert.deepEqual(outsider.json().items, [])
  // (b) Preserve a checkpoint accepted before private replies left global catch-up, then remove its member.
  const late = {
    id: randomUUID(),
    kind: 'reply',
    parentId: w.root.id,
    content: text('A late private zanzibarquux note.'),
  }
  assert.equal((await call(w.manager, 'POST', '/v1/events', late)).statusCode, 201)
  const through = (await call(w.insider, 'GET', `/v1/events/${late.id}`)).json().sequence
  await pool.query('INSERT INTO reading_checkpoints(organization_id,actor_id,sequence) VALUES($1,$2,$3)', [
    w.insider.org,
    w.insider.id,
    through,
  ])
  assert.equal((await call(w.manager, 'DELETE', `/v1/spaces/${w.vault.id}/members/${w.insider.id}`)).statusCode, 200)
  const removed = await call(w.insider, 'GET', '/v1/catch-up')
  assert.equal(removed.statusCode, 200, removed.body)
  assert.deepEqual(removed.json().items, [])
})
