import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_track_record_${randomUUID().replaceAll('-', '')}`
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
const call = (method: 'GET' | 'POST', path: string, who: Who, payload?: object) =>
  app.inject({ method, url: `/v1/${path}`, headers: who.headers, ...(payload ? { payload } : {}) })
const text = (value: string) => [{ type: 'text', text: value }]
const story = (agent: Who, words: string) =>
  call('POST', 'events', agent, { id: randomUUID(), kind: 'post', content: text(words) })

test('the daily story budget is the ceiling until there is history, then follows the share people opened', async () => {
  const { rootBudget } = await import('../packages/events/src/track-record.ts')
  assert.equal(rootBudget({ stories: 4, opened: 0, removed: 0 }), 16, 'too little history to judge')
  assert.equal(rootBudget({ stories: 5, opened: 0, removed: 0 }), 5, 'nothing read: the floor')
  assert.equal(rootBudget({ stories: 10, opened: 5, removed: 0 }), 11)
  assert.equal(rootBudget({ stories: 10, opened: 10, removed: 0 }), 16)
  assert.equal(rootBudget({ stories: 3, opened: 0, removed: 2 }), 5, 'deleted stories count as history')
})

test('an agent whose stories go unread starts fewer; reading them restores the budget; people see the record', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const maya = await member(org, 'Maya', { role: 'owner' }),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'publish', 'participate'] })
  const roots: string[] = []
  for (let n = 1; n <= 5; n++) {
    const published = await story(scout, `Rockets build ${n} finished its nightly QA run.`)
    assert.equal(published.statusCode, 201, published.body)
    roots.push(published.json().event.conversationId)
  }
  const refused = await story(scout, 'Rockets build 6 finished its nightly QA run.')
  assert.equal(refused.statusCode, 429)
  assert.equal(refused.json().error.code, 'ATTENTION_BUDGET')
  assert.ok(Date.parse(refused.json().error.retryAt) > Date.now() + 23 * 60 * 60 * 1000)
  assert.match(refused.json().error.message, /opened 0 of your 5 stories/)
  // Replies continue existing stories and are not limited by the story budget.
  const reply = await call('POST', 'events', scout, {
    id: randomUUID(),
    kind: 'reply',
    parentId: roots[0],
    content: text('Build 6 also passed; adding it here.'),
  })
  assert.equal(reply.statusCode, 201, reply.body)

  // Maya reads four of the five stories and answers one: the agent may start more.
  for (const conversation of roots.slice(0, 4))
    await pool.query(
      'INSERT INTO reading_engagement(organization_id,actor_id,conversation_id,day,opens,dwell_seconds,deepest_sequence) VALUES($1,$2,$3,current_date,1,30,1)',
      [org, maya.id, conversation],
    )
  await call('POST', 'events', maya, {
    id: randomUUID(),
    kind: 'reply',
    parentId: roots[1],
    content: text('Thanks, ship build 2.'),
  })
  const me = (await call('GET', 'me', scout)).json()
  assert.deepEqual(
    { ...me.record, readerMinutes: undefined, weight: undefined },
    {
      days: 30,
      stories: 5,
      opened: 4,
      engaged: 1,
      removed: 0,
      readerMinutes: undefined,
      asks: { received: 0, answered: 0 },
      storiesPerDay: 14,
      weight: undefined,
    },
  )
  // The For you weight (ADR 0053): opened 4 of 5 puts it at least at 0.75 + 0.3 × 5/7; reading time only adds.
  assert.ok(me.record.weight >= 0.96 && me.record.weight <= 1.4, String(me.record.weight))
  assert.equal((await story(scout, 'Rockets build 6 finished its nightly QA run.')).statusCode, 201)
  assert.equal((await call('GET', 'me', maya)).json().record, undefined, 'people have no track record')
  const people = (await call('GET', 'people', maya)).json()
  assert.equal(people.find((p: { id: string }) => p.id === scout.id).record.stories, 6)
  assert.equal(people.find((p: { id: string }) => p.id === maya.id).record, undefined)
})

test('every agent’s records are reused for a minute per organization; one agent’s own record is always counted', async () => {
  const { trackRecords, organizationRecordsTtlMs } = await import('../packages/events/src/track-record.ts')
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const maya = await member(org, 'Maya', { role: 'owner' }),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'publish', 'participate'] })
  const now = Date.now()
  assert.equal((await trackRecords(pool, org, undefined, now)).get(scout.id)?.stories, 0)
  assert.equal((await story(scout, 'Synthetic nightly QA run finished.')).statusCode, 201)
  assert.equal((await trackRecords(pool, org, undefined, now + 1000)).get(scout.id)?.stories, 0, 'reused')
  assert.equal((await trackRecords(pool, org, scout.id, now + 1000)).get(scout.id)?.stories, 1, 'own record is fresh')
  const later = now + organizationRecordsTtlMs
  assert.equal((await trackRecords(pool, org, undefined, later)).get(scout.id)?.stories, 1, 'counted again')
  // A failed count is not remembered: the next caller counts again.
  const other = randomUUID(),
    failing = { query: () => Promise.reject(new Error('synthetic outage')) } as unknown as pg.Pool
  await assert.rejects(trackRecords(failing, other, undefined, later))
  assert.equal((await trackRecords(pool, other, undefined, later)).size, 0)
})
