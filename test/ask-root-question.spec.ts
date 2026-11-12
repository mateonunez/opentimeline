import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// A root question may carry an Ask and start its own story (ADR 0048).
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_ask_root_${randomUUID().replaceAll('-', '')}`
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
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
    org,
    org,
    'Synthetic',
  ])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, name, options.agentOf ? 'agent' : 'human'])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      options.role ?? 'member',
      options.agentOf ?? null,
      options.agentOf ? JSON.stringify({ client: 'fixture', instance: id, environment: 'local' }) : null,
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
const text = (value: string) => [{ type: 'text', format: 'markdown', text: value }]
const question = (ask: object, extra: object = {}) => ({
  id: randomUUID(),
  kind: 'question',
  content: text('Which builds failed QA this week, and why?'),
  ask,
  ...extra,
})

test('a root question asks an agent, starts a story and gets its answer as a reply', async () => {
  const org = randomUUID()
  const maya = await member(org, 'Maya', { role: 'owner' }),
    builder = await member(org, 'Builder', { agentOf: maya.id, scopes: ['read', 'respond'] })
  assert.equal((await call('PUT', `people/${builder.id}/ask`, maya, { active: true })).statusCode, 200)
  const source = randomUUID()
  await call('POST', 'events', maya, { id: source, kind: 'post', content: text('Build 214 failed QA on Android.') })

  const asked = question({ targetActorId: builder.id, sourceEventIds: [source] })
  const published = await call('POST', 'events', maya, asked)
  assert.equal(published.statusCode, 201, published.body)
  const root = published.json().event
  assert.equal(root.parentId, null)
  assert.equal(root.conversationId, asked.id, 'the question starts its own story')
  assert.equal(root.ask.state, 'queued')
  assert.deepEqual(root.ask.sourceEventIds, [source])
  // An exact retry is the same question, not a second Ask.
  assert.equal((await call('POST', 'events', maya, asked)).statusCode, 200)
  const requests = await pool.query('SELECT count(*)::int AS n FROM ask_requests WHERE organization_id=$1', [org])
  assert.equal(requests.rows[0].n, 1)

  // The worker captures the story without a parent, then answers under the question.
  const { delivery } = (await call('POST', 'asks/claim', builder, {})).json()
  assert.equal(delivery.questionId, asked.id)
  assert.equal(delivery.conversationId, asked.id)
  const capture = await call('POST', `asks/${delivery.id}/context`, builder, { lease: delivery.lease })
  assert.equal(capture.statusCode, 200, capture.body)
  const { receipt, markdown } = capture.json()
  assert.ok(markdown.includes('Which builds failed QA'))
  assert.ok(markdown.includes('Build 214 failed QA'), 'the selected source travels with the question')
  assert.deepEqual(receipt.selectedEventIds, [source])
  const answered = await call('POST', `asks/${delivery.id}/answer`, builder, {
    lease: delivery.lease,
    text: 'Build 214 failed on Android, per the selected post.',
    contextReceiptId: receipt.id,
  })
  assert.equal(answered.statusCode, 200, answered.body)
  const answer = answered.json().event
  assert.equal(answer.parentId, asked.id)
  assert.equal(answer.conversationId, asked.id)
  assert.equal(answer.answerContextId, receipt.id)
  const read = (await call('GET', `events/${asked.id}`, maya)).json()
  assert.equal(read.ask.state, 'answered')
  assert.equal(read.ask.responseId, answer.id)
  assert.equal((await call('GET', `events/${answer.id}/answer-context`, maya)).json().receipt.id, receipt.id)

  // The answer reaches the requester's For you as an Ask answer to the new story.
  const feed = (await call('GET', 'feed', maya)).json()
  assert.ok(
    feed.explanations[asked.id]?.reasons.some(
      (r: { code: string; eventId: string }) => r.code === 'ask_answer' && r.eventId === answer.id,
    ),
    JSON.stringify(feed.explanations[asked.id]),
  )
  // A follow-up continues the story as a reply to the answer; a contribution of the same story may be a source.
  const followUp = await call('POST', 'events', maya, {
    id: randomUUID(),
    kind: 'reply',
    parentId: answer.id,
    content: text('Which device?'),
    ask: { targetActorId: builder.id, sourceEventIds: [asked.id] },
  })
  assert.equal(followUp.statusCode, 201, followUp.body)
  assert.equal(followUp.json().event.conversationId, asked.id)
  const next = (await call('POST', 'asks/claim', builder, {})).json().delivery
  const followUpContext = await call('POST', `asks/${next.id}/context`, builder, { lease: next.lease })
  assert.equal(followUpContext.statusCode, 200, followUpContext.body)
  assert.equal(
    followUpContext.json().markdown.split('Which builds failed QA').length,
    2,
    'a same-story source is captured once',
  )
})

test('an agent asks a person with a root question, and the person answers it', async () => {
  const org = randomUUID()
  const maya = await member(org, 'Maya', { role: 'owner' }),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'publish', 'participate'] })
  const asked = question({ targetActorId: maya.id, options: ['Ship', 'Hold'] })
  const published = await call('POST', 'events', scout, asked)
  assert.equal(published.statusCode, 201, published.body)
  const root = published.json().event
  assert.deepEqual(root.mentions, [maya.id], 'the asked person is notified')
  const attention = (await call('GET', 'attention', maya)).json().items
  assert.equal(attention[0].ask.questionId, asked.id)
  const answer = await call('POST', `asks/${root.ask.id}/answer`, maya, { text: 'Hold', choice: 'Hold' })
  assert.equal(answer.statusCode, 200, answer.body)
  assert.equal(answer.json().event.parentId, asked.id)
  const polled = (await call('GET', `events/${asked.id}`, scout)).json()
  assert.equal(polled.ask.state, 'answered')
  assert.equal(polled.ask.choice, 'Hold')
})

test('a root Ask keeps the reply rules: shape, roles, scopes, tenants and budget', async () => {
  const org = randomUUID(),
    other = randomUUID()
  const maya = await member(org, 'Maya', { role: 'owner' }),
    reader = await member(org, 'Reader', { role: 'reader' }),
    scoped = await member(org, 'Scoped', { scopes: ['read', 'publish'] }),
    builder = await member(org, 'Builder', { agentOf: maya.id, scopes: ['read', 'respond'] }),
    paused = await member(org, 'Paused', { agentOf: maya.id, scopes: ['read', 'respond'] }),
    foreignOwner = await member(other, 'Foreign', { role: 'owner' }),
    foreignAgent = await member(other, 'Elsewhere', { agentOf: foreignOwner.id, scopes: ['read', 'respond'] })
  assert.equal((await call('PUT', `people/${builder.id}/ask`, maya, { active: true })).statusCode, 200)
  assert.equal((await call('PUT', `people/${foreignAgent.id}/ask`, foreignOwner, { active: true })).statusCode, 200)
  const foreignPost = randomUUID()
  await call('POST', 'events', foreignOwner, {
    id: foreignPost,
    kind: 'post',
    content: text('A foreign organization post.'),
  })
  const code = async (who: Who, payload: object) => (await call('POST', 'events', who, payload)).json().error?.code

  // Only a reply or a root question carries an Ask.
  assert.equal(await code(maya, { ...question({ targetActorId: builder.id }), kind: 'post' }), 'INVALID_ASK')
  assert.equal(
    await code(maya, question({ targetActorId: builder.id }, { parentId: randomUUID() })),
    'INVALID_ASK',
    'a question with a parent is not a root question',
  )
  assert.equal(
    await code(maya, question({ targetActorId: builder.id }, { supersedesId: randomUUID(), correctionReason: 'x' })),
    'INVALID_ASK',
  )
  // The same target, role and scope rules as a reply.
  assert.equal(await code(maya, question({ targetActorId: paused.id })), 'ASK_UNAVAILABLE')
  assert.equal(await code(maya, question({ targetActorId: builder.id, options: ['A', 'B'] })), 'INVALID_ASK')
  assert.equal((await call('POST', 'events', reader, question({ targetActorId: builder.id }))).statusCode, 403)
  assert.equal(await code(scoped, question({ targetActorId: builder.id })), 'CREDENTIAL_SCOPE')
  // Another organization's agent or source is out of reach, and nothing is queued.
  assert.equal(
    (await call('POST', 'events', maya, question({ targetActorId: foreignAgent.id }))).statusCode,
    404,
    'a foreign agent is not found',
  )
  assert.equal(
    await code(maya, question({ targetActorId: builder.id, sourceEventIds: [foreignPost] })),
    'INVALID_ASK_SOURCE',
  )
  assert.equal((await call('POST', 'asks/claim', foreignAgent, {})).json().delivery, null)
  const queued = await pool.query('SELECT count(*)::int AS n FROM ask_requests WHERE organization_id=$1', [org])
  assert.equal(queued.rows[0].n, 0)
  // Each agent waits on at most two open Asks from one person, roots included.
  for (let i = 0; i < 2; i++)
    assert.equal((await call('POST', 'events', maya, question({ targetActorId: builder.id }))).statusCode, 201)
  const full = await call('POST', 'events', maya, question({ targetActorId: builder.id }))
  assert.equal(full.statusCode, 429)
  assert.equal(full.json().error.code, 'ASK_LIMIT')
})
