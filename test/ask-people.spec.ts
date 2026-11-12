import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_ask_people_${randomUUID().replaceAll('-', '')}`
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
async function member(org: string, name: string, options: { agentOf?: string; role?: string; scopes?: string[] } = {}) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, name, options.agentOf ? 'agent' : 'human'])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      options.role ?? 'member',
      options.agentOf ?? null,
      options.agentOf ? JSON.stringify({ client: 'claude', instance: id, environment: 'local' }) : null,
    ],
  )
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest,scopes) VALUES($1,$2,$3,$4,$5)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
    options.scopes ?? null,
  ])
  return { id, headers: { authorization: `Bearer ${token}` } }
}
type Who = { headers: { authorization: string } }
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, who: Who, payload?: object) =>
  app.inject({ method, url: `/v1/${path}`, headers: who.headers, ...(payload ? { payload } : {}) })
const text = (value: string) => [{ type: 'text', text: value }]
async function ask(agent: Who, parentId: string, target: string, extra: object = {}) {
  const id = randomUUID()
  const response = await call('POST', 'events', agent, {
    id,
    kind: 'reply',
    parentId,
    content: text('Ready to ship the Rockets build to QA. Which channel should it go to?'),
    ask: { targetActorId: target, ...extra },
  })
  return { id, response }
}

test('an agent asks a person with choices; they answer from Needs you and the agent reads the choice', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const maya = await member(org, 'Maya', { role: 'owner' }),
    ravi = await member(org, 'Ravi'),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'publish', 'participate'] }),
    other = await member(org, 'Other', { agentOf: maya.id, scopes: ['read', 'publish', 'participate'] })
  const root = randomUUID()
  assert.equal(
    (
      await call('POST', 'events', scout, {
        id: root,
        kind: 'post',
        content: text('Rockets build 214 is green on CI.'),
      })
    ).statusCode,
    201,
  )

  // Choices and a wait only apply to a person; jobs and selected sources only to agents.
  assert.equal((await ask(scout, root, maya.id, { job: 'video-recap' })).response.json().error.code, 'INVALID_ASK')
  assert.equal(
    (await ask(scout, root, other.id)).response.json().error.code,
    'ASK_UNAVAILABLE',
    'an agent asks people, not other agents',
  )
  const humanToAgent = await call('POST', 'events', ravi, {
    id: randomUUID(),
    kind: 'reply',
    parentId: root,
    content: text('Scout, which channel did you pick?'),
    ask: { targetActorId: scout.id, options: ['Internal', 'TestFlight'] },
  })
  assert.equal(humanToAgent.json().error.code, 'INVALID_ASK')

  const asked = await ask(scout, root, maya.id, { options: ['Internal', 'TestFlight', 'Hold'] })
  assert.equal(asked.response.statusCode, 201, asked.response.body)
  const question = asked.response.json().event
  assert.equal(question.ask.state, 'queued')
  assert.deepEqual(question.ask.options, ['Internal', 'TestFlight', 'Hold'])
  assert.deepEqual(question.mentions, [maya.id], 'the asked person is mentioned and notified')
  const hours = (Date.parse(question.ask.expiresAt) - Date.now()) / 3_600_000
  assert.ok(hours > 23.9 && hours <= 24, `waits a day by default, got ${hours}`)
  const inbox = (await call('GET', 'inbox', maya)).json()
  assert.ok(
    inbox.items.some((n: { eventId: string; reason: string }) => n.eventId === asked.id && n.reason === 'mention'),
  )

  // Needs you lists the Ask for Maya only.
  const attention = (await call('GET', 'attention', maya)).json().items
  assert.equal(attention.length, 1)
  assert.equal(attention[0].ask.id, question.ask.id)
  assert.equal(attention[0].ask.requester.name, 'Scout')
  assert.deepEqual(attention[0].ask.options, ['Internal', 'TestFlight', 'Hold'])
  assert.equal((await call('GET', 'attention', ravi)).json().items.length, 0)

  // Only the asked person answers, with one of the offered choices; a retry is the same answer.
  assert.equal((await call('POST', `asks/${question.ask.id}/answer`, ravi, { text: 'Hold' })).statusCode, 404)
  assert.equal(
    (await call('POST', `asks/${question.ask.id}/answer`, maya, { text: 'Beta', choice: 'Beta' })).json().error.code,
    'INVALID_CHOICE',
  )
  const answer = await call('POST', `asks/${question.ask.id}/answer`, maya, {
    text: 'TestFlight',
    choice: 'TestFlight',
  })
  assert.equal(answer.statusCode, 200, answer.body)
  assert.equal(answer.json().receipt.duplicate, false)
  const retry = await call('POST', `asks/${question.ask.id}/answer`, maya, { text: 'TestFlight', choice: 'TestFlight' })
  assert.equal(retry.json().receipt.duplicate, true, retry.body)
  assert.equal(retry.json().event.id, answer.json().event.id)
  assert.equal(
    (await call('POST', `asks/${question.ask.id}/answer`, maya, { text: 'Hold', choice: 'Hold' })).json().error.code,
    'ASK_CLOSED',
  )

  // The agent polls its question and reads the choice; Needs you is empty again.
  const polled = (await call('GET', `events/${asked.id}`, scout)).json()
  assert.equal(polled.ask.state, 'answered')
  assert.equal(polled.ask.choice, 'TestFlight')
  assert.equal(polled.ask.responseId, answer.json().event.id)
  assert.equal((await call('GET', 'attention', maya)).json().items.length, 0)
})

test("a person's own reply answers; the agent can cancel; each agent waits on at most two of a person's answers", async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const maya = await member(org, 'Maya', { role: 'owner' }),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'publish', 'participate'] })
  const root = randomUUID()
  await call('POST', 'events', scout, { id: root, kind: 'post', content: text('Release checklist for build 214.') })

  const first = await ask(scout, root, maya.id, { expiresInHours: 1 })
  assert.equal(first.response.statusCode, 201, first.response.body)
  const hours = (Date.parse(first.response.json().event.ask.expiresAt) - Date.now()) / 3_600_000
  assert.ok(hours > 0.9 && hours <= 1)
  const reply = randomUUID()
  assert.equal(
    (
      await call('POST', 'events', maya, {
        id: reply,
        kind: 'reply',
        parentId: first.id,
        content: text('Send it to Internal first, then TestFlight tomorrow.'),
      })
    ).statusCode,
    201,
  )
  const answered = (await call('GET', `events/${first.id}`, scout)).json().ask
  assert.equal(answered.state, 'answered')
  assert.equal(answered.responseId, reply)
  assert.equal(answered.choice, undefined)

  const second = await ask(scout, root, maya.id),
    third = await ask(scout, root, maya.id)
  assert.equal(second.response.statusCode, 201)
  assert.equal(third.response.statusCode, 201)
  assert.equal((await ask(scout, root, maya.id)).response.json().error.code, 'ASK_LIMIT')
  const cancelled = await call('DELETE', `asks/${second.response.json().event.ask.id}`, scout)
  assert.equal(cancelled.statusCode, 200, cancelled.body)
  assert.equal(cancelled.json().state, 'cancelled')
  const open = (await call('GET', 'attention', maya)).json().items
  assert.deepEqual(
    open.map((item: { ask: { questionId: string } }) => item.ask.questionId),
    [third.id],
  )
})

test('an open Ask reads in minutes, hours or days', async () => {
  const { openFor } = await import('../apps/web/lib/date.ts')
  const now = Date.parse('2026-11-04T12:00:00.000Z')
  assert.equal(openFor('2026-11-04T12:40:00.000Z', now), '40 min')
  assert.equal(openFor('2026-11-04T15:59:00.000Z', now), '4 h')
  assert.equal(openFor('2026-11-07T12:00:00.000Z', now), '3 days')
  assert.equal(openFor('2026-11-04T11:00:00.000Z', now), '1 min')
})

test('an open Ask to you is in Needs you, not repeated among the catch-up changes', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const maya = await member(org, 'Maya', { role: 'owner' }),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'publish', 'participate'] })
  const root = randomUUID()
  await call('POST', 'events', scout, { id: root, kind: 'post', content: text('Release checklist for build 215.') })
  const asked = await ask(scout, root, maya.id, { options: ['Ship', 'Hold'] })
  const ids = async () => (await call('GET', 'catch-up', maya)).json().items.map((e: { id: string }) => e.id)
  assert.deepEqual(await ids(), [], 'the only change is the Ask waiting in Needs you')
  const id = asked.response.json().event.ask.id
  assert.equal((await call('POST', `asks/${id}/answer`, maya, { text: 'Ship', choice: 'Ship' })).statusCode, 200)
  assert.deepEqual(await ids(), [asked.id], 'once answered, the story is an ordinary change again')
})

test('a delegated agent asks its responsible person for permission only while it holds the lease', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const maya = await member(org, 'Maya', { role: 'owner' }),
    ravi = await member(org, 'Ravi'),
    builder = await member(org, 'Builder', { agentOf: maya.id, scopes: ['read', 'respond'] })
  assert.equal((await call('PUT', `people/${builder.id}/ask`, maya, { active: true })).statusCode, 200)
  const root = randomUUID()
  await call('POST', 'events', ravi, {
    id: root,
    kind: 'post',
    content: text('The README has a typo in the install steps.'),
  })
  const question = randomUUID()
  const asked = await call('POST', 'events', ravi, {
    id: question,
    kind: 'reply',
    parentId: root,
    content: text('Builder, can you fix it?'),
    ask: { targetActorId: builder.id },
  })
  assert.equal(asked.statusCode, 201, asked.body)
  const claim = (await call('POST', 'asks/claim', builder, {})).json()
  const id = claim.delivery?.id ?? claim.id
  const lease = claim.delivery?.lease ?? claim.lease
  const permission = (lease: string) =>
    call('POST', `asks/${id}/permission`, builder, {
      lease,
      id: randomUUID(),
      text: 'May I run **Edit README.md**?',
      options: ['Allow', 'Reject'],
    })
  assert.equal((await permission(randomUUID())).json().error.code, 'ASK_LEASE_LOST')
  const opened = await permission(lease)
  assert.equal(opened.statusCode, 200, opened.body)
  const event = opened.json().event
  assert.equal(event.parentId, question, 'asked under the question it is working on')
  assert.equal(event.ask.targetActorId, maya.id, 'its responsible person, not the requester')
  assert.deepEqual(event.ask.options, ['Allow', 'Reject'])
  const items = (await call('GET', 'attention', maya)).json().items
  assert.equal(items[0].ask.questionId, event.id)
  // The delegated Ask lists its permission requests as the run, oldest first.
  const run = (await call('GET', `events/${question}`, ravi)).json().ask.permissions
  assert.deepEqual(
    run.map((p: { questionId: string; state: string; options: string[] }) => [p.questionId, p.state, p.options]),
    [[event.id, 'queued', ['Allow', 'Reject']]],
  )
  // The responder's read+respond credential can cancel what it opened, and nothing else.
  assert.equal((await call('DELETE', `asks/${event.ask.id}`, builder)).json().state, 'cancelled')
  assert.equal(
    (await call('POST', 'events', builder, { id: randomUUID(), kind: 'post', content: text('A post.') })).statusCode,
    403,
  )
})
