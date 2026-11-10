import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../../api/src/app.ts'
import { type AskJobConfig, attach, jobInput, loadJobs, runJob, validateJobs } from '../src/job.ts'
import { createApi, createUpload, processAsk } from '../src/worker.ts'

// A stand-in for a trusted job: it speaks the AG-UI lifecycle and writes one file, misbehaving on request.
const fakeJob = `import { readFileSync, writeFileSync } from 'node:fs'
const a = process.argv.slice(2), get = (k) => a[a.indexOf(k) + 1], emit = (e) => console.log(JSON.stringify(e))
if (a.includes('--schema')) { console.log(JSON.stringify({ type: 'object', required: ['title'] })); process.exit(0) }
const input = JSON.parse(readFileSync(get('--input'), 'utf8')), out = get('--output-dir')
// Like Remotion: only its own SIGTERM handler closes what it started. Registered before the first event.
if (input.mode === 'trap') process.on('SIGTERM', () => { writeFileSync(input.marker, 'closed'); process.exit(143) })
emit({ type: 'RUN_STARTED', threadId: get('--thread'), runId: get('--run') })
emit({ type: 'STEP_STARTED', stepName: 'render' })
emit({ type: 'ACTIVITY_SNAPSHOT', messageId: 'r', activityType: 'progress', content: { step: 'render', percent: 40 } })
emit({ type: 'ACTIVITY_SNAPSHOT', messageId: 'r', activityType: 'progress', content: { step: 'render', percent: 'lots' } })
if (input.mode === 'error') { emit({ type: 'RUN_ERROR', message: 'boom' }); process.exit(1) }
if (input.mode === 'coded') { emit({ type: 'RUN_ERROR', message: 'bad data', code: 'INVALID_INPUT' }); process.exit(1) }
if (input.mode === 'trap') {
  setInterval(() => emit({ type: 'STEP_STARTED', stepName: 'tick' }), 100)
  await new Promise((r) => setTimeout(r, 20000))
}
if (input.mode === 'slow') await new Promise((r) => setTimeout(r, 20000))
writeFileSync(out + '/recap.md', '# ' + input.title)
const path = input.mode === 'escape' ? '../recap.md' : input.mode === 'missing' ? 'nope.md' : 'recap.md'
emit({ type: 'STEP_FINISHED', stepName: 'render' })
emit({ type: 'RUN_FINISHED', threadId: get('--thread'), runId: get('--run'), result: { text: 'Rendered ' + input.title, files: [{ path, type: 'artifact', title: 'Recap', description: 'A recap.' }] } })
`
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'ask-job-test-'))
  await writeFile(join(dir, 'job.mjs'), fakeJob)
  const config: Record<string, AskJobConfig> = {
    recap: {
      title: 'Recap',
      description: 'Writes a recap.',
      command: process.execPath,
      args: [join(dir, 'job.mjs')],
      cwd: dir,
    },
  }
  return { dir, config }
}

test('job configuration is local, absolute and bounded', () => {
  const job = { title: 'Recap', description: 'Writes a recap.', command: '/usr/bin/env', args: [], cwd: '/tmp' }
  validateJobs({ recap: job })
  // A delegated agent may run up to 30 minutes and name the directory it sees inside a container.
  validateJobs({ fix: { ...job, protocol: 'acp', timeoutSeconds: 1800, sessionCwd: '/work' } })
  for (const bad of [
    { recap: { ...job, timeoutSeconds: 1800 } },
    { recap: { ...job, sessionCwd: '/work' } },
    { fix: { ...job, protocol: 'acp', sessionCwd: 'work' } },
    { fix: { ...job, protocol: 'acp', timeoutSeconds: 1801 } },
    { Recap: job },
    { recap: { ...job, command: 'node' } },
    { recap: { ...job, cwd: 'relative' } },
    { recap: { ...job, timeoutSeconds: 3600 } },
    { recap: { ...job, env: { 'bad-key': 'x' } } },
    Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`job-${i}`, job])),
  ])
    assert.throws(() => validateJobs(bad), { message: 'INVALID_JOB_CONFIG' })
})

test('the model returns one JSON object for a job, never prose', () => {
  assert.deepEqual(jobInput('```json\n{"title":"x"}\n```'), { title: 'x' })
  assert.deepEqual(jobInput(' {"title":"x"} '), { title: 'x' })
  for (const bad of ['Here is the data: {"title":"x"}', '[1]', 'null', `{"t":"${'x'.repeat(70000)}"}`])
    assert.throws(() => jobInput(bad), { message: 'INVALID_ANSWER' })
})

test('a job runs its trusted command, reports steps and returns only files inside its own directory', async () => {
  const { dir, config } = await fixture()
  try {
    const [job] = await loadJobs(config)
    assert.deepEqual(job.schema, { type: 'object', required: ['title'] })
    const steps: string[] = []
    const run = await runJob(job, { title: 'Standup' }, { thread: 't', run: 'r' }, (s) => steps.push(s))
    assert.deepEqual(steps, ['render', 'render 40%'], 'progress shows as a percentage; a malformed one is ignored')
    assert.equal(run.result.text, 'Rendered Standup')
    const uploads: string[] = []
    const attachments = await attach(run.result, run.directory, async (type, name, bytes) => {
      uploads.push(`${type}:${name}:${bytes.toString()}`)
      return { id: '00000000-0000-4000-8000-000000000001' }
    })
    assert.deepEqual(uploads, ['artifact:recap.md:# Standup'])
    assert.deepEqual(attachments, [
      { type: 'artifact', assetId: '00000000-0000-4000-8000-000000000001', title: 'Recap', description: 'A recap.' },
    ])
    await rm(run.directory, { recursive: true, force: true })
    // A poster becomes the video's posterAssetId, not an attachment of its own.
    await writeFile(join(dir, 'recap.mp4'), 'video')
    await writeFile(join(dir, 'poster.png'), 'poster')
    const kinds: string[] = []
    const withPoster = await attach(
      {
        files: [
          { path: 'recap.mp4', type: 'video', bytes: 5, description: 'Recap' },
          { path: 'poster.png', type: 'image', bytes: 6, posterFor: 'recap.mp4' },
        ],
      },
      dir,
      async (type) => ({ id: `00000000-0000-4000-8000-00000000000${kinds.push(type)}` }),
    )
    assert.deepEqual(kinds, ['image', 'video'])
    assert.deepEqual(withPoster, [
      {
        type: 'video',
        assetId: '00000000-0000-4000-8000-000000000002',
        description: 'Recap',
        posterAssetId: '00000000-0000-4000-8000-000000000001',
      },
    ])
    for (const mode of ['error', 'escape', 'missing'])
      await assert.rejects(
        runJob(job, { title: 'x', mode }, { thread: 't', run: 'r' }, () => {}),
        {
          message: 'JOB_FAILED',
        },
      )
    await assert.rejects(
      runJob({ ...job, timeoutSeconds: 1 }, { title: 'x', mode: 'slow' }, { thread: 't', run: 'r' }, () => {}),
      {
        message: 'JOB_TIMEOUT',
      },
    )
    await assert.rejects(
      runJob(job, { title: 'x', mode: 'coded' }, { thread: 't', run: 'r' }, () => {}),
      { message: 'JOB_FAILED', apiCode: 'INVALID_INPUT' },
      'the job’s own error code reaches the log',
    )
    const marker = join(dir, 'terminated'),
      stop = new AbortController()
    await assert.rejects(
      runJob(job, { title: 'x', mode: 'trap', marker }, { thread: 't', run: 'r' }, () => stop.abort(), stop.signal),
      { message: 'HARNESS_CANCELLED' },
    )
    assert.equal(await readFile(marker, 'utf8'), 'closed', 'a cancelled job gets SIGTERM before SIGKILL')
    await assert.rejects(
      runJob(job, { title: 'x', mode: 'trap', marker }, { thread: 't', run: 'r' }, () => {}, AbortSignal.abort()),
      { message: 'HARNESS_CANCELLED' },
      'a job cancelled before it started never runs to the end',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the worker answers a job Ask with the produced file attached, keeping its lease', async (t) => {
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
  assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  const schema = `ask_job_${randomUUID().replaceAll('-', '')}`,
    admin = new pg.Pool({ connectionString: url }),
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` }),
    app = await buildApp(pool),
    spool = await mkdtemp(join(tmpdir(), 'ask-worker-')),
    { dir, config } = await fixture()
  try {
    await admin.query(`CREATE SCHEMA ${schema}`)
    await migrate(pool)
    const org = randomUUID(),
      human = randomUUID(),
      agent = randomUUID(),
      tokens = [human, agent].map(() => `tln_${randomBytes(32).toString('base64url')}`)
    await pool.query('INSERT INTO organizations VALUES($1,$2,$3)', [org, org, 'Job test'])
    await pool.query("INSERT INTO actors VALUES($1,'Test person','human'),($2,'Test responder','agent')", [
      human,
      agent,
    ])
    await pool.query("INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,'owner'),($1,$3,'member')", [
      org,
      human,
      agent,
    ])
    await pool.query(
      'UPDATE memberships SET responsible_actor_id=$3,agent_profile=$4,ask_enabled=true WHERE organization_id=$1 AND actor_id=$2',
      [org, agent, human, JSON.stringify({ client: 'test-worker', instance: 'isolated', environment: 'local' })],
    )
    for (const [i, actor] of [human, agent].entries())
      await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest,scopes) VALUES($1,$2,$3,$4,$5)', [
        randomUUID(),
        org,
        actor,
        createHash('sha256').update(tokens[i]).digest('hex'),
        i ? ['read', 'respond'] : null,
      ])
    const address = await app.listen({ host: '127.0.0.1', port: 0 }),
      api = createApi(address, tokens[1]),
      headers = { authorization: `Bearer ${tokens[0]}` }
    const jobs = await loadJobs(config)
    await api('asks/jobs', { jobs: jobs.map(({ name, title, description }) => ({ name, title, description })) }, 'PUT')
    await app.inject({ method: 'PUT', url: `/v1/people/${agent}/ask/jobs/recap`, headers, payload: { active: true } })
    const root = randomUUID(),
      question = randomUUID()
    await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers,
      payload: { id: root, kind: 'post', content: [{ type: 'text', text: 'Synthetic standup: three items.' }] },
    })
    const asked = await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers,
      payload: {
        id: question,
        kind: 'reply',
        parentId: root,
        ask: { targetActorId: agent, job: 'recap' },
        content: [{ type: 'text', text: 'Make a recap.' }],
      },
    })
    assert.equal(asked.statusCode, 201, asked.body)
    let prompted: unknown
    t.mock.method(console, 'log', () => {})
    const worked = await processAsk(
      api,
      async (context, _question, job) => {
        assert.ok(context.includes('Synthetic standup'))
        prompted = job?.name
        return '{"title":"Standup"}'
      },
      spool,
      agent,
      { jobs, upload: createUpload(address, () => tokens[1]) },
    )
    assert.equal(worked, true)
    assert.equal(prompted, 'recap')
    const state = (await app.inject({ url: `/v1/events/${question}`, headers })).json().ask
    assert.equal(state.state, 'answered')
    const reply = (await app.inject({ url: `/v1/events/${state.responseId}`, headers })).json()
    assert.equal(reply.content[0].text, 'Rendered Standup')
    assert.equal(reply.content[1].type, 'artifact')
    assert.equal((await readdir(spool)).length, 0)

    // Cancelled while the job renders: the job stops and nothing is uploaded or answered.
    const cancelled = randomUUID(),
      marker = join(dir, 'cancelled')
    await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers,
      payload: {
        id: cancelled,
        kind: 'reply',
        parentId: root,
        ask: { targetActorId: agent, job: 'recap' },
        content: [{ type: 'text', text: 'Another recap.' }],
      },
    })
    let uploads = 0
    const startedAt = Date.now()
    const abandoned = await processAsk(
      api,
      async () => {
        const { id } = (await pool.query('SELECT id FROM ask_requests WHERE question_id=$1', [cancelled])).rows[0]
        assert.equal((await app.inject({ method: 'DELETE', url: `/v1/asks/${id}`, headers })).statusCode, 200)
        return JSON.stringify({ title: 'Never', mode: 'trap', marker })
      },
      spool,
      agent,
      {
        jobs,
        upload: async () => {
          uploads++
          return { id: randomUUID() }
        },
      },
    )
    assert.equal(abandoned, true)
    assert.ok(Date.now() - startedAt < 15000, 'the render was stopped, not waited for')
    assert.equal(uploads, 0)
    assert.equal((await app.inject({ url: `/v1/events/${cancelled}`, headers })).json().ask.state, 'cancelled')
    assert.equal((await readdir(spool)).length, 0)
  } finally {
    await app.close()
    await pool.end()
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await admin.end()
    await rm(spool, { recursive: true, force: true })
    await rm(dir, { recursive: true, force: true })
  }
})
