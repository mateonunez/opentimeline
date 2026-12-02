import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../../api/src/app.ts'
import { type Api, askIsOff, createApi, localOrigin, processAsk, recoverPrepared, WorkerError } from '../src/worker.ts'

test('worker API refuses remote origins and credential redirects', async (t) => {
  for (const url of [
    'https://example.com',
    'http://user:secret@localhost/',
    'http://localhost/path',
    'http://localhost?token=a',
  ])
    assert.throws(() => localOrigin(url))
  const original = globalThis.fetch
  let hits = 0
  t.mock.method(globalThis, 'fetch', async (_url: string | URL | Request, options?: RequestInit) => {
    hits++
    assert.equal(options?.redirect, 'error')
    throw new TypeError('Redirect rejected')
  })
  await assert.rejects(createApi('http://127.0.0.1:1234', 'not-sent')('me'))
  assert.equal(hits, 1)
  assert.notEqual(globalThis.fetch, original)
})
test('worker persists answers and resumes an expired lease without another inference or duplicate reply', async (t) => {
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
  assert.ok(url)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  const schema = `ask_${randomUUID().replaceAll('-', '')}`,
    admin = new pg.Pool({ connectionString: url }),
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` }),
    app = await buildApp(pool),
    directory = await mkdtemp(join(tmpdir(), 'ask-worker-'))
  try {
    await admin.query(`CREATE SCHEMA ${schema}`)
    await migrate(pool)
    const org = randomUUID(),
      human = randomUUID(),
      agent = randomUUID(),
      token = `tln_${randomBytes(32).toString('base64url')}`
    await pool.query('INSERT INTO organizations VALUES($1,$2,$3)', [org, org, 'Worker test'])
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
    await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
      randomUUID(),
      org,
      human,
      createHash('sha256').update(token).digest('hex'),
    ])
    const headers = { authorization: `Bearer ${token}` }
    const agentToken = `tln_${randomBytes(32).toString('base64url')}`
    await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
      randomUUID(),
      org,
      agent,
      createHash('sha256').update(agentToken).digest('hex'),
    ])
    const root = randomUUID(),
      question = randomUUID()
    await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers,
      payload: {
        id: root,
        kind: 'post',
        content: [
          { type: 'text', text: 'A synthetic finding, not live telemetry.' },
          {
            type: 'evidence',
            title: 'Synthetic cohort query',
            format: 'markdown',
            text: '```sql\nSELECT 7 AS synthetic_sample;\n```',
            source: {
              label: 'Synthetic captured source',
              url: 'https://example.com/captured',
              capturedAt: '2026-10-29T09:00:00.000Z',
              updatedAt: '2026-10-29T08:00:00.000Z',
            },
          },
        ],
      },
    })
    for (let index = 0; index < 24; index++) {
      const reply = await app.inject({
        method: 'POST',
        url: '/v1/events',
        headers,
        payload: {
          id: randomUUID(),
          kind: 'reply',
          parentId: root,
          content: [{ type: 'text', text: `Earlier context ${index}` }],
        },
      })
      assert.equal(reply.statusCode, 201, reply.body)
    }
    const selectedId = randomUUID()
    const selectedSource = await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers,
      payload: {
        id: selectedId,
        kind: 'post',
        content: [
          {
            type: 'text',
            text: 'EXPLICIT_SELECTED_SYNTHETIC_EVIDENCE: delivery does not establish complete QA coverage.',
          },
        ],
      },
    })
    assert.equal(selectedSource.statusCode, 201, selectedSource.body)
    const q = await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers,
      payload: {
        id: question,
        kind: 'reply',
        parentId: root,
        ask: { targetActorId: agent, sourceEventIds: [selectedId] },
        content: [{ type: 'text', text: 'Which evidence supports it?' }],
      },
    })
    assert.equal(q.statusCode, 201, q.body)
    const later = await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers,
      payload: {
        id: randomUUID(),
        kind: 'reply',
        parentId: root,
        content: [{ type: 'text', text: 'LATER_UPDATE_MUST_NOT_ENTER_ASK_CONTEXT' }],
      },
    })
    assert.equal(later.statusCode, 201, later.body)
    const address = await app.listen({ host: '127.0.0.1', port: 0 }),
      api = createApi(address, agentToken)
    let inference = 0,
      loseReplies = true
    const unreliable: Api = async <T>(path: string, body?: unknown) => {
      if (path.endsWith('/context')) assert.ok((body as { lease: string }).lease)
      if (path.endsWith('/answer') && loseReplies) throw new TypeError('Simulated network outage before acceptance')
      return api<T>(path, body)
    }
    const generate = async (context: string, questionText: string) => {
      inference++
      assert.ok(context.includes('A synthetic finding'))
      assert.ok(context.includes('EXPLICIT_SELECTED_SYNTHETIC_EVIDENCE'))
      assert.ok(context.includes('Earlier context 23'))
      assert.ok(context.includes('Which evidence supports it?'))
      assert.ok(!context.includes('LATER_UPDATE_MUST_NOT_ENTER_ASK_CONTEXT'))
      assert.ok(context.includes('SELECT 7 AS synthetic_sample;'))
      assert.ok(context.includes('2026-10-29T09:00:00.000Z'))
      assert.ok(context.includes('https://example.com/captured'))
      assert.ok(context.includes('not a live query or execution instruction'))
      assert.equal(questionText, 'Which evidence supports it?')
      assert.ok(context.includes(`/events/${selectedId}`), 'the capture carries the exact selected contribution link')
      return `The [selected evidence](/events/${selectedId}) supports the synthetic finding.`
    }
    t.mock.method(console, 'log', () => {})
    await assert.rejects(processAsk(unreliable, generate, directory, agent))
    assert.equal(inference, 1)
    assert.equal((await readdir(directory)).filter((f) => f.endsWith('.json')).length, 1)
    await pool.query("UPDATE ask_requests SET lease_until=now()-interval '1 second' WHERE organization_id=$1", [org])
    loseReplies = false
    await recoverPrepared(api, directory, agent)
    assert.equal(await processAsk(api, generate, directory, agent), true)
    assert.equal(inference, 1)
    assert.equal((await readdir(directory)).filter((f) => f.endsWith('.json')).length, 0)
    const state = (await app.inject({ url: `/v1/events/${question}`, headers })).json()
    assert.equal(state.ask.state, 'answered')
    const receipt = (await app.inject({ url: `/v1/events/${question}/answer-context`, headers })).json().receipt
    assert.equal(receipt.cutoff, q.json().event.sequence)
    assert.equal(receipt.sha256, createHash('sha256').update(receipt.markdown).digest('hex'))
    assert.equal(receipt.eventIds.length, 27)
    assert.deepEqual(receipt.selectedEventIds, [selectedId])
    const answer = (await app.inject({ url: `/v1/events/${state.ask.responseId}`, headers })).json()
    assert.equal(answer.answerContextId, receipt.id)
    assert.ok(answer.content[0].text.includes(`/events/${selectedId}`))
    const fromAnswer = (await app.inject({ url: `/v1/events/${answer.id}/answer-context`, headers })).json()
    assert.equal(fromAnswer.receipt.id, receipt.id)
    assert.ok(fromAnswer.items.some((item: { id: string }) => item.id === selectedId))
    assert.equal((await pool.query('SELECT count(*)::int n FROM events WHERE organization_id=$1', [org])).rows[0].n, 29)
    assert.equal(await processAsk(api, generate, directory, agent), false)
    assert.equal(inference, 1)
    const deletedRoot = randomUUID(),
      deletedQuestion = randomUUID()
    for (const payload of [
      { id: deletedRoot, kind: 'post', content: [{ type: 'text', text: 'Synthetic source scheduled for deletion' }] },
      {
        id: deletedQuestion,
        kind: 'reply',
        parentId: deletedRoot,
        ask: { targetActorId: agent },
        content: [{ type: 'text', text: 'Explain this source' }],
      },
    ])
      assert.equal((await app.inject({ method: 'POST', url: '/v1/events', headers, payload })).statusCode, 201)
    const outage: Api = async <T>(path: string, body?: unknown) => {
      if (path.endsWith('/answer')) throw new TypeError('Synthetic lost delivery')
      return api<T>(path, body)
    }
    await assert.rejects(processAsk(outage, async () => 'Prepared before deletion', directory, agent))
    assert.equal((await readdir(directory)).filter((f) => f.endsWith('.json')).length, 1)
    assert.equal((await app.inject({ method: 'DELETE', url: `/v1/events/${deletedRoot}`, headers })).statusCode, 200)
    await recoverPrepared(api, directory, agent)
    assert.equal((await readdir(directory)).filter((f) => f.endsWith('.json')).length, 0)

    const liveRoot = randomUUID(),
      removedSource = randomUUID(),
      liveQuestion = randomUUID()
    for (const payload of [
      { id: liveRoot, kind: 'post', content: [{ type: 'text', text: 'Synthetic live root for captured context' }] },
      {
        id: removedSource,
        kind: 'reply',
        parentId: liveRoot,
        content: [{ type: 'text', text: 'Captured reply that will be deleted' }],
      },
      {
        id: liveQuestion,
        kind: 'reply',
        parentId: liveRoot,
        ask: { targetActorId: agent },
        content: [{ type: 'text', text: 'Explain this captured reply' }],
      },
    ])
      assert.equal((await app.inject({ method: 'POST', url: '/v1/events', headers, payload })).statusCode, 201)
    await assert.rejects(
      processAsk(outage, async () => 'Prepared before a captured reply was deleted', directory, agent),
    )
    assert.equal((await app.inject({ method: 'DELETE', url: `/v1/events/${removedSource}`, headers })).statusCode, 200)
    await recoverPrepared(api, directory, agent)
    assert.equal((await readdir(directory)).filter((f) => f.endsWith('.json')).length, 0)
    const failed = (await app.inject({ url: `/v1/events/${liveQuestion}`, headers })).json().ask
    assert.equal(failed.state, 'failed')
    assert.equal(failed.errorCode, 'CONTEXT_CHANGED')
  } finally {
    await app.close()
    await pool.end()
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await admin.end()
    await rm(directory, { recursive: true, force: true })
  }
})

test('worker distinguishes invalid, withdrawn, oversized and closed captures before inference', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ask-context-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  t.mock.method(console, 'log', () => {})
  const cases = {
    window: 'CONTEXT_INVALID',
    conversation: 'CONTEXT_INVALID',
    identity: 'CONTEXT_INVALID',
    digest: 'CONTEXT_INVALID',
    question: 'CONTEXT_INVALID',
    selection: 'CONTEXT_INVALID',
    'selected-missing': 'CONTEXT_INVALID',
    redacted: 'CONTEXT_CHANGED',
    'api-withdrawn': 'CONTEXT_CHANGED',
    size: 'CONTEXT_LIMIT',
    count: 'CONTEXT_LIMIT',
    'api-size': 'CONTEXT_LIMIT',
    cancelled: '',
    'lease-lost': '',
    'failure-race': '',
  } as const
  for (const invalid of Object.keys(cases) as (keyof typeof cases)[]) {
    const questionId = randomUUID(),
      conversationId = randomUUID(),
      requestId = randomUUID(),
      actorId = randomUUID()
    let inferred = false,
      failed = ''
    const markdown = invalid === 'size' ? 'é'.repeat(32001) : 'Synthetic source'
    const apiCode =
      invalid === 'api-withdrawn' || invalid === 'failure-race'
        ? 'ASK_CONTEXT_CHANGED'
        : invalid === 'api-size'
          ? 'CONTEXT_LIMIT'
          : invalid === 'cancelled'
            ? 'ASK_CANCELLED'
            : invalid === 'lease-lost'
              ? 'ASK_LEASE_LOST'
              : undefined
    const api: Api = async <T>(path: string, body?: unknown) => {
      let value: unknown
      if (path === 'asks/claim')
        value = {
          delivery: {
            id: requestId,
            questionId,
            conversationId,
            responseId: randomUUID(),
            lease: randomUUID(),
            attempt: 1,
          },
        }
      else if (path === `asks/${requestId}/context`) {
        if (apiCode) throw new WorkerError('TIMELINE_HTTP_409', apiCode)
        value = {
          question: {
            id: questionId,
            conversationId,
            sequence: '30',
            deleted: false,
            content: [],
            ...(invalid === 'selection' ? { ask: { sourceEventIds: [conversationId] } } : {}),
          },
          markdown,
          receipt: {
            id: randomUUID(),
            questionId: invalid === 'question' ? randomUUID() : questionId,
            conversationId: invalid === 'conversation' ? randomUUID() : conversationId,
            actorId: invalid === 'identity' ? randomUUID() : actorId,
            cutoff: invalid === 'window' ? '31' : '30',
            markdown: invalid === 'redacted' ? null : markdown,
            redacted: invalid === 'redacted',
            eventIds: [questionId, ...Array.from({ length: invalid === 'count' ? 50 : 0 }, () => randomUUID())],
            ...(invalid === 'selected-missing' ? { selectedEventIds: [conversationId] } : {}),
            sha256: invalid === 'digest' ? '0'.repeat(64) : createHash('sha256').update(markdown).digest('hex'),
          },
        }
      } else if (path === `asks/${requestId}/fail`) {
        if (invalid === 'failure-race') throw new WorkerError('TIMELINE_HTTP_409', 'ASK_LEASE_LOST')
        failed = (body as { code: string }).code
        value = {}
      } else assert.fail(`Unexpected worker request: ${path}`)
      return value as T
    }
    assert.equal(
      await processAsk(
        api,
        async () => {
          inferred = true
          return 'Must not run'
        },
        directory,
        actorId,
      ),
      true,
    )
    assert.equal(inferred, false, invalid)
    assert.equal(failed, cases[invalid], invalid)
  }
})

test('an answer the API refuses fails its Ask and leaves the spool, so the worker can keep going', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ask-refused-'))
  try {
    const id = randomUUID()
    await writeFile(
      join(directory, `${id}.json`),
      JSON.stringify({
        actorId: 'agent',
        delivery: { id, questionId: randomUUID(), responseId: randomUUID(), lease: randomUUID(), attempt: 1 },
        text: 'An answer the leak guard refuses.',
      }),
    )
    const calls: string[] = []
    const api = (async (path: string, body?: { code?: string }) => {
      calls.push(`${path.split('/').pop()}${body?.code ? `:${body.code}` : ''}`)
      if (path.endsWith('/answer')) throw new WorkerError('TIMELINE_HTTP_400', 'LEAK_GUARD')
      if (path.endsWith('/fail')) throw new WorkerError('TIMELINE_HTTP_409', 'ASK_LEASE_LOST')
      throw new Error(`unexpected ${path}`)
    }) as Api
    const logged: string[] = []
    t.mock.method(console, 'log', (line: string) => logged.push(line))
    await recoverPrepared(api, directory, 'agent')
    assert.deepEqual(calls, ['answer', 'fail:INVALID_ANSWER'], 'no retry of a refused answer; a lapsed lease is fine')
    assert.deepEqual(await readdir(directory), [])
    assert.equal(JSON.parse(logged[0]).detail, 'LEAK_GUARD')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
test('Ask that is paused or not earned yet keeps the worker waiting; any other refusal still stops it', async (t) => {
  let code = 'ASK_PAUSED'
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { code } }, { status: 403 }))
  const api = createApi('http://127.0.0.1:1234', 'not-sent')
  const paused = await api('asks/claim', {}).catch((cause: unknown) => cause)
  assert.ok(paused instanceof WorkerError && paused.code === 'TIMELINE_HTTP_403')
  assert.equal(askIsOff(paused), true)
  code = 'FORBIDDEN'
  assert.equal(askIsOff(await api('asks/claim', {}).catch((cause: unknown) => cause)), false)
  assert.equal(askIsOff(new Error('ASK_PAUSED')), false)
})
