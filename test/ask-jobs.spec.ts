import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_ask_jobs_${randomUUID().replaceAll('-', '')}`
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
const call = (
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  who: { headers: { authorization: string } },
  payload?: object,
) => app.inject({ method, url: `/v1/${path}`, headers: who.headers, ...(payload ? { payload } : {}) })
const recap = { name: 'video-recap', title: 'Video recap', description: 'Renders the conversation as a short video.' }

test('a responder declares jobs, its responsible person enables one, and an Ask runs it with progress and files', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  await member(org, 'Owner', { role: 'owner' })
  const maya = await member(org, 'Maya'),
    ravi = await member(org, 'Ravi'),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'respond'] })
  assert.equal((await call('PUT', `people/${scout.id}/ask`, maya, { active: true })).statusCode, 200)

  // Only the agent declares, with unique names; declaring enables nothing.
  assert.equal((await call('PUT', 'asks/jobs', maya, { jobs: [recap] })).statusCode, 403)
  assert.equal((await call('PUT', 'asks/jobs', scout, { jobs: [recap, recap] })).json().error.code, 'INVALID_ASK_JOBS')
  const declared = await call('PUT', 'asks/jobs', scout, { jobs: [recap] })
  assert.equal(declared.statusCode, 200, declared.body)
  assert.deepEqual(declared.json().askJobs, [{ ...recap, enabled: false }])

  const root = randomUUID()
  assert.equal(
    (
      await call('POST', 'events', maya, {
        id: root,
        kind: 'post',
        content: [{ type: 'text', text: 'Standup: three items.' }],
      })
    ).statusCode,
    201,
  )
  const ask = (job: string) => ({
    id: randomUUID(),
    kind: 'reply',
    parentId: root,
    ask: { targetActorId: scout.id, job },
    content: [{ type: 'text', text: 'Make a video of this.' }],
  })
  assert.equal((await call('POST', 'events', maya, ask('video-recap'))).json().error.code, 'ASK_UNAVAILABLE')

  // Enabling belongs to the responsible person (or an administrator), for declared jobs only.
  assert.equal((await call('PUT', `people/${scout.id}/ask/jobs/video-recap`, ravi, { active: true })).statusCode, 403)
  assert.equal((await call('PUT', `people/${scout.id}/ask/jobs/deploy`, maya, { active: true })).statusCode, 404)
  const enabled = await call('PUT', `people/${scout.id}/ask/jobs/video-recap`, maya, { active: true })
  assert.deepEqual(enabled.json().askJobs, [{ ...recap, enabled: true }])
  assert.equal((await call('POST', 'events', maya, ask('deploy'))).json().error.code, 'ASK_UNAVAILABLE')

  const question = ask('video-recap')
  const asked = await call('POST', 'events', maya, question)
  assert.equal(asked.statusCode, 201, asked.body)
  assert.equal(asked.json().event.ask.job, 'video-recap')
  const { delivery } = (await call('POST', 'asks/claim', scout, {})).json()
  assert.equal(delivery.job, 'video-recap')

  // The running job keeps its lease and shows its step to the people in the conversation.
  assert.equal(
    (await call('POST', `asks/${delivery.id}/progress`, scout, { lease: randomUUID(), step: 'render' })).json().error
      .code,
    'ASK_LEASE_LOST',
  )
  await pool.query("UPDATE ask_requests SET lease_until=now()+interval '5 seconds' WHERE id=$1", [delivery.id])
  const progress = await call('POST', `asks/${delivery.id}/progress`, scout, { lease: delivery.lease, step: 'render' })
  assert.equal(progress.statusCode, 200, progress.body)
  assert.ok(Date.parse(progress.json().leaseUntil) > Date.now() + 100000)
  const running = (await call('GET', `events/${question.id}`, maya)).json().ask
  assert.equal(running.state, 'claimed')
  assert.equal(running.progress, 'render')

  // A respond-only credential uploads what the job produced and attaches it to the answer.
  const upload = await call('POST', 'assets/artifact/base64', scout, {
    filename: 'recap.md',
    data: Buffer.from('# Recap\n\nThree items.\n').toString('base64'),
  })
  assert.equal(upload.statusCode, 201, upload.body)
  assert.equal(
    (
      await call('POST', 'events', scout, {
        id: randomUUID(),
        kind: 'post',
        content: [{ type: 'text', text: 'Not an answer.' }],
      })
    ).statusCode,
    403,
  )
  const answer = await call('POST', `asks/${delivery.id}/answer`, scout, {
    lease: delivery.lease,
    text: 'Video recap of the standup.',
    attachments: [
      { type: 'artifact', assetId: upload.json().id, title: 'Recap', description: 'The recap as Markdown.' },
    ],
  })
  assert.equal(answer.statusCode, 200, answer.body)
  assert.deepEqual(
    answer.json().event.content.map((b: { type: string }) => b.type),
    ['text', 'artifact'],
  )
  const done = (await call('GET', `events/${question.id}`, maya)).json().ask
  assert.equal(done.state, 'answered')
  assert.equal(done.progress, undefined)

  // Disabling a job cancels its pending Asks; a responder that stops declaring it hides it.
  const pending = ask('video-recap')
  assert.equal((await call('POST', 'events', maya, pending)).statusCode, 201)
  await call('PUT', `people/${scout.id}/ask/jobs/video-recap`, maya, { active: false })
  const cancelled = (await call('GET', `events/${pending.id}`, maya)).json().ask
  assert.deepEqual([cancelled.state, cancelled.errorCode], ['cancelled', 'ASK_PAUSED'])
  await call('PUT', `people/${scout.id}/ask/jobs/video-recap`, maya, { active: true })
  const undeclared = await call('PUT', 'asks/jobs', scout, { jobs: [] })
  assert.equal(undeclared.json().askJobs, undefined)
  assert.equal((await call('POST', 'events', maya, ask('video-recap'))).json().error.code, 'ASK_UNAVAILABLE')
})

test('job approvals are serialized, follow what the responder declares and are checked again at claim', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  await member(org, 'Owner', { role: 'owner' })
  const maya = await member(org, 'Maya'),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'respond'] })
  await pool.query('UPDATE memberships SET ask_enabled=true WHERE organization_id=$1 AND actor_id=$2', [org, scout.id])
  const jobs = Array.from({ length: 6 }, (_, i) => ({ name: `job-${i}`, title: `Job ${i}`, description: 'A job.' }))
  assert.equal((await call('PUT', 'asks/jobs', scout, { jobs })).statusCode, 200)
  const toggles = await Promise.all(
    jobs.map((j) => call('PUT', `people/${scout.id}/ask/jobs/${j.name}`, maya, { active: true })),
  )
  assert.ok(toggles.every((r) => r.statusCode === 200))
  const enabled = async () =>
    (await pool.query('SELECT ask_jobs_enabled FROM memberships WHERE actor_id=$1', [scout.id])).rows[0]
      .ask_jobs_enabled as string[]
  assert.equal((await enabled()).length, 6, 'concurrent enables are all kept')

  // A job the responder stops declaring loses its approval, even if it comes back later.
  assert.equal((await call('PUT', 'asks/jobs', scout, { jobs: jobs.slice(1) })).statusCode, 200)
  assert.equal((await call('PUT', 'asks/jobs', scout, { jobs })).statusCode, 200)
  assert.ok(!(await enabled()).includes('job-0'))

  // An Ask queued for a job that is disabled before it is claimed never runs.
  const root = (
    await call('POST', 'events', maya, {
      id: randomUUID(),
      kind: 'post',
      content: [{ type: 'text', text: 'Synthetic story for a job.' }],
    })
  ).json().event
  const asked = await call('POST', 'events', maya, {
    id: randomUUID(),
    kind: 'reply',
    parentId: root.id,
    ask: { targetActorId: scout.id, job: 'job-1' },
    content: [{ type: 'text', text: 'Run job 1.' }],
  })
  assert.equal(asked.statusCode, 201, asked.body)
  await pool.query("UPDATE memberships SET ask_jobs_enabled=array_remove(ask_jobs_enabled,'job-1') WHERE actor_id=$1", [
    scout.id,
  ])
  assert.equal((await call('POST', 'asks/claim', scout, {})).json().delivery, null)
  const state = (await call('GET', `events/${asked.json().event.id}`, maya)).json().ask
  assert.equal(state.state, 'cancelled')
  assert.equal(state.errorCode, 'ASK_PAUSED')
})

test('a job that declares a long run keeps its Ask open for that run plus two minutes', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const maya = await member(org, 'Maya'),
    builder = await member(org, 'Builder', { agentOf: maya.id, scopes: ['read', 'respond'] })
  assert.equal((await call('PUT', `people/${builder.id}/ask`, maya, { active: true })).statusCode, 200)
  const fix = { name: 'fix', title: 'Fix it', description: 'Builder makes the change in its sandbox.' }
  assert.equal(
    (await call('PUT', 'asks/jobs', builder, { jobs: [{ ...fix, timeoutSeconds: 1801 }] })).statusCode,
    400,
    'at most 30 minutes',
  )
  const declared = await call('PUT', 'asks/jobs', builder, { jobs: [{ ...fix, timeoutSeconds: 1500 }] })
  assert.deepEqual(declared.json().askJobs, [{ ...fix, timeoutSeconds: 1500, enabled: false }])
  await call('PUT', `people/${builder.id}/ask/jobs/fix`, maya, { active: true })
  const root = randomUUID()
  await call('POST', 'events', maya, {
    id: root,
    kind: 'post',
    content: [{ type: 'text', text: 'The build source check is wrong.' }],
  })
  const asked = await call('POST', 'events', maya, {
    id: randomUUID(),
    kind: 'reply',
    parentId: root,
    ask: { targetActorId: builder.id, job: 'fix' },
    content: [{ type: 'text', text: 'Fix it in your sandbox.' }],
  })
  assert.equal(asked.statusCode, 201, asked.body)
  const minutes = (Date.parse(asked.json().event.ask.expiresAt) - Date.now()) / 60000
  assert.ok(minutes > 26.9 && minutes <= 27, `25 minutes of run plus 2, got ${minutes}`)
})
