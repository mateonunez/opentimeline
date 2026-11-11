import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// Recap a space (ADR 0075, the `space-recap` preview): the stories a recap Ask selects for a period, at most an Ask's
// source limit, and nothing of a private space for anyone outside it.
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_space_recap_${randomUUID().replaceAll('-', '')}`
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
const sources = (who: Identity, space: string, since: Date) =>
  call(who, 'GET', `/v1/spaces/${space}/recap-sources?${new URLSearchParams({ since: since.toISOString() })}`)
const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000)

test("a recap selects the period's most active stories, at most fifteen, and says how many were left out", async () => {
  const owner = await identity(),
    member = await identity('member', owner.org),
    recapper = await identity('member', owner.org, owner.id)
  await pool.query('UPDATE memberships SET ask_enabled=true WHERE actor_id=$1', [recapper.id])
  await call(owner, 'POST', '/v1/spaces', { name: 'Builds' })
  const stories: string[] = []
  for (let i = 0; i < 17; i++)
    stories.push(
      await publish(member, { kind: 'post', space: 'builds', content: text(`Build note number ${i} for today.`) }),
    )
  // The oldest story is busy: two replies put it first.
  for (const reply of ['Retried on the clean runner.', 'Green after the retry.'])
    await publish(owner, { kind: 'reply', parentId: stories[0], content: text(reply) })
  // A story from last week, and one outside the space, are not in today's recap.
  const old = await publish(member, {
    kind: 'post',
    space: 'builds',
    content: text('An older build note from last week.'),
  })
  await pool.query("UPDATE events SET created_at=now()-interval '6 days' WHERE id=$1", [old])
  await publish(member, { kind: 'post', content: text('A note outside every space today.') })

  const today = (await sources(member, 'builds', hoursAgo(2))).json()
  assert.equal(today.stories, 17)
  assert.equal(today.omitted, 2)
  assert.equal(today.sourceEventIds.length, 15)
  assert.equal(today.sourceEventIds[0], stories[0])
  assert.ok(!today.sourceEventIds.includes(old))
  const week = (await sources(member, 'builds', hoursAgo(24 * 7))).json()
  assert.equal(week.stories, 18)
  // A deleted story is left out.
  await call(member, 'DELETE', `/v1/events/${stories[16]}`)
  assert.equal((await sources(member, 'builds', hoursAgo(2))).json().stories, 16)
  // The period starts within the last eight days, and not in the future.
  for (const since of [hoursAgo(24 * 9), hoursAgo(-1)]) {
    const refused = await sources(member, 'builds', since)
    assert.equal(refused.statusCode, 400)
    assert.equal(refused.json().error.code, 'INVALID_RECAP_PERIOD')
  }
  assert.equal((await call(member, 'GET', '/v1/spaces/builds/recap-sources?since=yesterday')).statusCode, 400)
  // The recap question carries all fifteen sources (migration 048 widened the column's old limit of eight).
  const fresh = (await sources(member, 'builds', hoursAgo(2))).json()
  assert.equal(fresh.sourceEventIds.length, 15)
  const recap = await call(member, 'POST', '/v1/events', {
    id: randomUUID(),
    kind: 'question',
    space: 'builds',
    presentation: { title: 'Recap of Builds · Today' },
    content: text('Recap what moved in Builds today, from the selected stories.'),
    ask: { targetActorId: recapper.id, sourceEventIds: fresh.sourceEventIds },
  })
  assert.equal(recap.statusCode, 201, recap.body)
  assert.equal(recap.json().event.ask.sourceEventIds.length, 15)
})

test("a private space's recap reads only what members read, and its Ask stays in the space", async () => {
  const owner = await identity(),
    manager = await identity('member', owner.org),
    outsider = await identity('member', owner.org),
    foreign = await identity(),
    recapper = await identity('member', owner.org, manager.id)
  await pool.query('UPDATE memberships SET ask_enabled=true WHERE actor_id=$1', [recapper.id])
  const vault = (await call(manager, 'POST', '/v1/spaces', { name: 'Vault', visibility: 'private' })).json()
  await call(manager, 'PUT', `/v1/spaces/${vault.id}/members/${recapper.id}`, { role: 'member' })
  const secret = await publish(manager, { kind: 'post', space: 'vault', content: text('Zanzibarquux pricing, today.') })
  for (const who of [outsider, foreign, owner])
    assert.equal((await sources(who, vault.id, hoursAgo(2))).statusCode, 404)
  const found = (await sources(manager, vault.id, hoursAgo(2))).json()
  assert.deepEqual(found.sourceEventIds, [secret])
  // The recap Ask, posted in the space to a member agent, carries the sources; from outside the space it is refused.
  const ask = { targetActorId: recapper.id, sourceEventIds: found.sourceEventIds }
  const question = {
    kind: 'question',
    presentation: { title: 'Recap of Vault · Today' },
    content: text('Recap what moved in Vault today, from the selected story.'),
    ask,
  }
  const inside = await call(manager, 'POST', '/v1/events', { id: randomUUID(), space: 'vault', ...question })
  assert.equal(inside.statusCode, 201, inside.body)
  assert.deepEqual(inside.json().event.ask.sourceEventIds, [secret])
  const outside = await call(manager, 'POST', '/v1/events', { id: randomUUID(), space: null, ...question })
  assert.equal(outside.json().error.code, 'INVALID_ASK_SOURCE')
  // The Ask's question stays invisible outside the space.
  assert.equal((await call(outsider, 'GET', `/v1/events/${inside.json().event.id}`)).statusCode, 404)
})
