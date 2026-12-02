import assert from 'node:assert/strict'
import { type TestContext, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { ToolError } from '../src/request-error.ts'
import { createMcp } from '../src/server.ts'

const identity = (client = 'codex', actorId = 'agent') => ({
  organization: { id: 'org' },
  actor: {
    id: actorId,
    active: true,
    kind: 'agent',
    role: 'member',
    agent: {
      client,
      instance: `${client}-local`,
      environment: 'local',
      responsible: { id: 'human' },
      project: undefined as string | undefined,
    },
  },
})

for (const host of ['fx', 'unknown-host', 'mcp', '']) {
  test(`should refuse ${host || 'blank'} host using a Codex credential before reading private stories`, async (t) => {
    const paths: string[] = []
    t.mock.method(globalThis, 'fetch', async (url: URL) => {
      paths.push(url.pathname)
      return Response.json(url.pathname === '/v1/me' ? identity() : { items: ['private-story'] })
    })
    const server = createMcp({ apiUrl: 'http://127.0.0.1:4431', token: 'synthetic-codex' })
    const client = new Client({ name: host, version: '1' })
    const [remote, local] = InMemoryTransport.createLinkedPair()
    t.after(async () => {
      await client.close()
      await server.close()
    })
    await server.connect(local)
    await client.connect(remote)
    const result = await client.callTool({ name: 'timeline_list_events', arguments: {} })
    assert.equal(result.isError, true)
    assert.equal((result.structuredContent as { error: { code: string } }).error.code, 'MCP_IDENTITY_MISMATCH')
    assert.ok(!paths.includes('/v1/events'))
    assert.ok(!JSON.stringify(result).includes('private-story'))
  })
}

test('should allow fx with its own credential and refuse an actor swap on the same connection', async (t) => {
  let token = 'fx-first'
  const forwarded: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    const bearer = (options.headers as Record<string, string>).authorization
    if (url.pathname === '/v1/me')
      return Response.json(identity('fx', bearer === 'Bearer fx-first' ? 'first' : 'second'))
    forwarded.push(bearer)
    return Response.json({ items: [] })
  })
  const server = createMcp({ apiUrl: 'http://127.0.0.1:4431', token: () => token })
  const client = new Client({ name: 'fx', version: '1' })
  const [remote, local] = InMemoryTransport.createLinkedPair()
  t.after(async () => {
    await client.close()
    await server.close()
  })
  await server.connect(local)
  await client.connect(remote)
  assert.ok(!(await client.callTool({ name: 'timeline_list_events', arguments: {} })).isError)
  token = 'fx-second'
  const denied = await client.callTool({ name: 'timeline_list_events', arguments: {} })
  assert.equal(denied.isError, true)
  assert.equal((denied.structuredContent as { error: { code: string } }).error.code, 'MCP_IDENTITY_MISMATCH')
  assert.deepEqual(forwarded, ['Bearer fx-first'])
})

const assetId = '00000000-0000-4000-8000-000000000001'
const publication = {
  id: assetId,
  kind: 'post',
  content: [
    {
      type: 'text',
      text: 'Synthetic regression finding: the isolated transport preserves attribution and never forwards a mismatched credential; no live service was contacted.',
    },
  ],
}
const upload = { filename: 'synthetic.md', data: Buffer.from('Synthetic regression evidence.').toString('base64') }
const protectedTools = [
  { name: 'timeline_list_events', arguments: {} },
  { name: 'timeline_publish_event', arguments: publication },
  { name: 'timeline_upload_artifact', arguments: upload },
]

async function connect(
  t: TestContext,
  host = 'codex-mcp-client',
  options: Partial<Parameters<typeof createMcp>[0]> = {},
) {
  const server = createMcp({ apiUrl: 'http://127.0.0.1:1', token: 'synthetic-only', ...options })
  const client = new Client({ name: host, version: '1' })
  const [remote, local] = InMemoryTransport.createLinkedPair()
  t.after(async () => {
    await client.close()
    await server.close()
  })
  await server.connect(local)
  await client.connect(remote)
  return client
}

function denied(result: Awaited<ReturnType<Client['callTool']>>, code = 'MCP_IDENTITY_MISMATCH') {
  assert.equal(result.isError, true, JSON.stringify(result))
  assert.equal((result.structuredContent as { error: { code: string } }).error.code, code)
  assert.ok(!JSON.stringify(result).includes('private-story'))
  assert.ok(!JSON.stringify(result).includes('synthetic-only'))
}

for (const [host, registered] of [
  ['codex-mcp-client', 'codex'],
  ['claude-code', 'claude'],
  ['hermes-agent', 'hermes'],
  ['fx', 'fx'],
  ['opencode', 'opencode'],
  ['conformance', 'conformance'],
  ['custom-agent', 'custom-agent'],
  ['timeline-local-client:codex', 'codex'],
  ['timeline-local-upload:codex', 'codex'],
  ...['claude', 'hermes', 'cursor'].flatMap((client) => [
    [`timeline-local-client:${client}`, client],
    [`timeline-local-upload:${client}`, client],
  ]),
]) {
  test(`should accept ${host} only with its registered ${registered} attribution`, async (t) => {
    const paths: string[] = []
    t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
      assert.equal(new URL(url).hostname, '127.0.0.1')
      assert.equal((options.headers as Record<string, string>).authorization, 'Bearer synthetic-only')
      paths.push(url.pathname)
      return Response.json(url.pathname === '/v1/me' ? identity(registered) : { items: [] })
    })
    const client = await connect(t, host)
    assert.equal((await client.callTool(protectedTools[0])).isError, false)
    assert.deepEqual(paths, ['/v1/me', '/v1/events'])
  })
}

for (const host of ['codex', 'claude', 'hermes', 'cursor']) {
  test(`should reject reserved raw ${host} even with matching attribution without HTTP or renewal`, async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(identity(host)))
    const renewToken = t.mock.fn(async (verifiedToken: string) => verifiedToken)
    const client = await connect(t, host, { renewToken })
    denied(await client.callTool({ name: 'timeline_get_identity', arguments: {} }))
    for (const tool of protectedTools) denied(await client.callTool(tool))
    await assert.rejects(client.readResource({ uri: `timeline://assets/${assetId}` }), /cannot use this credential/)
    assert.equal(fetch.mock.callCount(), 0)
    assert.equal(renewToken.mock.callCount(), 0)
  })
}

const invalidPrincipals: [string, unknown][] = [
  ['human', { ...identity(), actor: { ...identity().actor, kind: 'human' } }],
  ['inactive agent', { ...identity(), actor: { ...identity().actor, active: false } }],
  ['missing agent', { ...identity(), actor: { ...identity().actor, agent: undefined } }],
  ['missing organization', { ...identity(), organization: {} }],
  ['missing actor id', { ...identity(), actor: { ...identity().actor, id: undefined } }],
  ...['client', 'instance', 'environment', 'responsible'].map((field): [string, unknown] => [
    `missing ${field}`,
    { ...identity(), actor: { ...identity().actor, agent: { ...identity().actor.agent, [field]: undefined } } },
  ]),
  [
    'missing responsible id',
    { ...identity(), actor: { ...identity().actor, agent: { ...identity().actor.agent, responsible: {} } } },
  ],
]

for (const [label, principal] of invalidPrincipals) {
  test(`should reject ${label} for reads publications uploads and asset resources without renewal`, async (t) => {
    const paths: string[] = []
    const renewToken = t.mock.fn(async (verifiedToken: string) => verifiedToken)
    t.mock.method(globalThis, 'fetch', async (url: URL) => {
      paths.push(url.pathname)
      return Response.json(url.pathname === '/v1/me' ? principal : { items: ['private-story'] })
    })
    const client = await connect(t, 'codex-mcp-client', { renewToken })
    for (const tool of protectedTools) denied(await client.callTool(tool))
    await assert.rejects(client.readResource({ uri: `timeline://assets/${assetId}` }), /cannot use this credential/)
    assert.deepEqual(paths, Array(4).fill('/v1/me'))
    assert.equal(renewToken.mock.callCount(), 0)
  })
}

for (const host of ['fx', 'timeline-local-client:fx', 'timeline-local-upload:fx', 'custom-agent']) {
  test(`should never forward or renew mismatched publications uploads or assets for ${host}`, async (t) => {
    const paths: string[] = []
    const renewToken = t.mock.fn(async (verifiedToken: string) => verifiedToken)
    t.mock.method(globalThis, 'fetch', async (url: URL) => {
      paths.push(url.pathname)
      return Response.json(url.pathname === '/v1/me' ? identity() : { items: ['private-story'] })
    })
    const client = await connect(t, host, { renewToken })
    for (const tool of protectedTools) denied(await client.callTool(tool))
    await assert.rejects(client.readResource({ uri: `timeline://assets/${assetId}` }), /cannot use this credential/)
    assert.deepEqual(paths, Array(4).fill('/v1/me'))
    assert.equal(renewToken.mock.callCount(), 0)
  })
}

for (const mode of ['unavailable', 'unauthorized', 'malformed', 'rate-limited', 'storage']) {
  test(`should fail closed when identity is ${mode} without forwarding or renewal`, async (t) => {
    const paths: string[] = []
    const renewToken = t.mock.fn(async (verifiedToken: string) => verifiedToken)
    t.mock.method(globalThis, 'fetch', async (url: URL) => {
      paths.push(url.pathname)
      if (mode === 'unavailable') throw new Error('synthetic-only')
      if (mode === 'malformed') return new Response('not json')
      if (mode === 'rate-limited')
        return Response.json(
          { error: { code: 'RATE_LIMITED', requestId: 'preflight-429' } },
          {
            status: 429,
            headers: { 'Retry-After': '17' },
          },
        )
      if (mode === 'storage')
        return Response.json({ error: { code: 'STORAGE_UNAVAILABLE', requestId: 'preflight-503' } }, { status: 503 })
      return Response.json({ error: 'synthetic-only' }, { status: 401 })
    })
    const client = await connect(t, 'codex-mcp-client', { renewToken })
    for (const tool of protectedTools) {
      const start = Date.now()
      const result = await client.callTool(tool)
      denied(
        result,
        mode === 'unauthorized'
          ? 'MCP_IDENTITY_MISMATCH'
          : mode === 'rate-limited'
            ? 'RATE_LIMITED'
            : 'TIMELINE_UNAVAILABLE',
      )
      const { error } = result.structuredContent as { error: ToolError }
      assert.equal(error.phase, 'identity')
      assert.equal(error.publicationState, tool.name === 'timeline_publish_event' ? 'not_attempted' : undefined)
      assert.deepEqual(JSON.parse((result.content as { text: string }[])[0].text), result.structuredContent)
      if (mode === 'rate-limited') {
        assert.equal(error.requestId, 'preflight-429')
        assert.ok(Date.parse(error.retryAt!) >= start + 17000)
      }
      if (mode === 'storage') assert.equal(error.requestId, 'preflight-503')
    }
    await assert.rejects(client.readResource({ uri: `timeline://assets/${assetId}` }))
    assert.deepEqual(paths, Array(4).fill('/v1/me'))
    assert.equal(renewToken.mock.callCount(), 0)
  })
}

for (const field of [
  'organization',
  'actor',
  'client',
  'instance',
  'environment',
  'responsible',
  'project',
  'project added',
  'project removed',
]) {
  for (const duringRenewal of [false, true]) {
    test(`should pin ${field} across a token switch ${duringRenewal ? 'during renewal' : 'between requests'}`, async (t) => {
      let token = 'synthetic-first'
      const calls: string[] = []
      const original = identity()
      const changed = identity()
      if (field === 'project' || field === 'project removed') original.actor.agent.project = 'synthetic-project'
      if (field === 'organization') changed.organization.id = 'other-org'
      else if (field === 'actor') changed.actor.id = 'other-agent'
      else if (field === 'responsible') changed.actor.agent.responsible.id = 'other-human'
      else if (field === 'project' || field === 'project added') changed.actor.agent.project = 'other-project'
      else if (field !== 'project removed')
        changed.actor.agent[field as 'client' | 'instance' | 'environment'] = 'other'
      t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
        const bearer = (options.headers as Record<string, string>).authorization
        calls.push(`${url.pathname} ${bearer}`)
        return Response.json(
          url.pathname === '/v1/me' ? (bearer === 'Bearer synthetic-first' ? original : changed) : { items: [] },
        )
      })
      const renewToken = t.mock.fn(async (verifiedToken: string) => {
        assert.equal(verifiedToken, 'synthetic-first')
        token = 'synthetic-second'
        return token
      })
      const client = await connect(t, 'codex-mcp-client', {
        token: () => token,
        ...(duringRenewal ? { renewToken } : {}),
      })
      if (!duringRenewal) {
        assert.equal((await client.callTool(protectedTools[0])).isError, false)
        token = 'synthetic-second'
      }
      denied(await client.callTool(protectedTools[1]))
      denied(await client.callTool(protectedTools[2]))
      await assert.rejects(client.readResource({ uri: `timeline://assets/${assetId}` }), /cannot use this credential/)
      assert.deepEqual(
        calls.filter((call) => !call.startsWith('/v1/me ')),
        duringRenewal ? [] : ['/v1/events Bearer synthetic-first'],
      )
      assert.equal(renewToken.mock.callCount(), duringRenewal ? 1 : 0)
    })
  }
}

test('should verify same-actor renewal before forwarding only the renewed credential', async (t) => {
  let token = 'synthetic-first'
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    calls.push(`${url.pathname} ${(options.headers as Record<string, string>).authorization}`)
    if (url.pathname === `/v1/assets/${assetId}`)
      return new Response('synthetic-image', { headers: { 'content-type': 'image/webp' } })
    if (url.pathname === '/v1/events' && options.method === 'POST')
      return Response.json({
        event: { id: publication.id },
        receipt: { kind: 'ingest.acceptance', status: 'confirmed', eventId: publication.id, duplicate: false },
      })
    return Response.json(url.pathname === '/v1/me' ? identity() : { items: [] })
  })
  const renewToken = t.mock.fn(async (verifiedToken: string) => {
    assert.equal(verifiedToken, 'synthetic-first')
    assert.deepEqual(calls, ['/v1/me Bearer synthetic-first'])
    token = 'synthetic-second'
    return token
  })
  const client = await connect(t, 'codex-mcp-client', { token: () => token, renewToken })
  for (const tool of protectedTools) assert.equal((await client.callTool(tool)).isError, false)
  const resource = await client.readResource({ uri: `timeline://assets/${assetId}` })
  assert.ok('blob' in resource.contents[0])
  assert.equal(resource.contents[0].blob, Buffer.from('synthetic-image').toString('base64'))
  assert.deepEqual(calls.slice(0, 3), [
    '/v1/me Bearer synthetic-first',
    '/v1/me Bearer synthetic-second',
    '/v1/events Bearer synthetic-second',
  ])
  assert.ok(
    calls.filter((call) => !call.startsWith('/v1/me ')).every((call) => call.endsWith('Bearer synthetic-second')),
  )
  assert.equal(renewToken.mock.callCount(), 1)
})

test('should distinguish an API refusal from an unconfirmed publication', async (t) => {
  let action = 'typed'
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname === '/v1/me') {
      assert.equal(url.searchParams.get('view'), 'binding')
      return Response.json(identity())
    }
    if (action === 'disconnect') throw new Error('synthetic-only')
    if (action === 'malformed') return Response.json({ event: { id: publication.id } })
    return Response.json(
      { error: { code: 'ACTIVITY_LIMIT', message: 'Cooling down.', requestId: 'action-429' } },
      { status: 429, headers: { 'Retry-After': 'Tue, 01 Dec 2026 15:00:00 GMT' } },
    )
  })
  const client = await connect(t)
  await client.listTools()
  for (const state of ['typed', 'disconnect', 'malformed']) {
    action = state
    const result = await client.callTool(protectedTools[1])
    const { error } = result.structuredContent as { error: ToolError }
    denied(result, state === 'typed' ? 'ACTIVITY_LIMIT' : 'TIMELINE_UNAVAILABLE')
    assert.equal(error.phase, 'request')
    assert.equal(error.publicationState, state === 'typed' ? 'refused' : 'unknown')
    if (state === 'typed') {
      assert.equal(error.retryAt, '2026-12-01T15:00:00.000Z')
      assert.equal(error.requestId, 'action-429')
    }
  }
})

test('should reuse the verified principal with one identity fetch per call and renew only once', async (t) => {
  const principal = identity('conformance')
  const fetch = t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(url.pathname, '/v1/me')
    return Response.json(principal)
  })
  const renewToken = t.mock.fn(async (verifiedToken: string) => {
    assert.equal(verifiedToken, 'synthetic-only')
    assert.equal(fetch.mock.callCount(), 1)
    return verifiedToken
  })
  const client = await connect(t, 'conformance', { renewToken })
  for (let call = 1; call <= 3; call++) {
    const result = await client.callTool({ name: 'timeline_get_identity', arguments: {} })
    assert.equal(result.isError, false)
    assert.deepEqual(result.structuredContent, JSON.parse(JSON.stringify(principal)))
    assert.equal(fetch.mock.callCount(), call)
    assert.equal(renewToken.mock.callCount(), 1)
  }
})

test('should renew when the window opens in a running session and queue parallel calls on the same renewal', async (t) => {
  let token = 'first'
  let renewAfter = '2999-01-01T00:00:00Z'
  const forwarded: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    const bearer = (options.headers as Record<string, string>).authorization
    if (url.pathname === '/v1/me')
      return Response.json({ ...identity(), credential: { expiresAt: '2999-01-02T00:00:00Z', renewAfter } })
    forwarded.push(bearer)
    return Response.json({ items: [] })
  })
  let release!: (value: string) => void
  const pending = new Promise<string>((resolve) => {
    release = resolve
  })
  const renewToken = t.mock.fn(() => pending)
  const client = await connect(t, 'codex-mcp-client', { token: () => token, renewToken })
  assert.equal((await client.callTool(protectedTools[0])).isError, false)
  assert.equal(renewToken.mock.callCount(), 0)
  renewAfter = '2000-01-01T00:00:00Z'
  const read = Promise.all([client.callTool(protectedTools[0]), client.callTool(protectedTools[0])])
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(renewToken.mock.callCount(), 1)
  assert.deepEqual(forwarded, ['Bearer first'])
  token = 'renewed'
  renewAfter = '2999-01-01T00:00:00Z'
  release(token)
  assert.ok((await read).every((result) => !result.isError))
  assert.deepEqual(forwarded, ['Bearer first', 'Bearer renewed', 'Bearer renewed'])
})

test('should verify and forward the callback token without rereading the token supplier', async (t) => {
  const calls: string[] = []
  const token = t.mock.fn(() => 'synthetic-first')
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    calls.push(`${url.pathname} ${(options.headers as Record<string, string>).authorization}`)
    return Response.json(url.pathname === '/v1/me' ? identity() : { items: [] })
  })
  const renewToken = t.mock.fn(async (verifiedToken: string) => {
    assert.equal(verifiedToken, 'synthetic-first')
    assert.deepEqual(calls, ['/v1/me Bearer synthetic-first'])
    return 'synthetic-renewed'
  })
  const client = await connect(t, 'codex-mcp-client', { token, renewToken })
  assert.equal((await client.callTool(protectedTools[0])).isError, false)
  assert.deepEqual(calls, [
    '/v1/me Bearer synthetic-first',
    '/v1/me Bearer synthetic-renewed',
    '/v1/events Bearer synthetic-renewed',
  ])
  assert.equal(token.mock.callCount(), 1)
  assert.equal(renewToken.mock.callCount(), 1)
})

test('should forward the captured verified token even if the token supplier changes on another read', async (t) => {
  let reads = 0
  const token = () => (++reads === 1 ? 'synthetic-first' : 'synthetic-other')
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    calls.push(`${url.pathname} ${(options.headers as Record<string, string>).authorization}`)
    return Response.json(url.pathname === '/v1/me' ? identity() : { items: [] })
  })
  const client = await connect(t, 'codex-mcp-client', { token })
  assert.equal((await client.callTool(protectedTools[0])).isError, false)
  assert.deepEqual(calls, ['/v1/me Bearer synthetic-first', '/v1/events Bearer synthetic-first'])
  assert.equal(reads, 1)
})

test('should restrict diagnostic clients to identity without renewal stories writes uploads or assets', async (t) => {
  const paths: string[] = []
  const renewToken = t.mock.fn(async (verifiedToken: string) => verifiedToken)
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    paths.push(url.pathname)
    return Response.json(url.pathname === '/v1/me' ? identity() : { items: ['private-story'] })
  })
  const client = await connect(t, 'timeline-client-check', { renewToken })
  assert.equal((await client.callTool({ name: 'timeline_get_identity', arguments: {} })).isError, false)
  assert.deepEqual(paths, ['/v1/me'])
  for (const tool of protectedTools) denied(await client.callTool(tool))
  await assert.rejects(client.readResource({ uri: `timeline://assets/${assetId}` }), /cannot use this credential/)
  assert.deepEqual(paths, ['/v1/me'])
  assert.equal(renewToken.mock.callCount(), 0)
})

test('should keep discovery static resources validation and leak guards public and offline', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('No HTTP allowed')
  })
  const renewToken = t.mock.fn(async (verifiedToken: string) => verifiedToken)
  const token = t.mock.fn(() => 'synthetic-only')
  const client = await connect(t, 'mcp', { token, renewToken })
  assert.ok((await client.listTools()).tools.length > 0)
  assert.ok((await client.listResources()).resources.length > 0)
  assert.ok((await client.listResourceTemplates()).resourceTemplates.length > 0)
  for (const uri of ['timeline://guide', 'timeline://contract', 'timeline://publishing-policy']) {
    assert.ok((await client.readResource({ uri })).contents.length > 0)
  }
  assert.equal((await client.callTool({ name: 'timeline_get_guide', arguments: {} })).isError, false)
  denied(await client.callTool({ name: 'timeline_get_event', arguments: { id: 'invalid' } }), 'INVALID_INPUT')
  const secret = `tln_${'a'.repeat(43)}`
  denied(
    await client.callTool({
      name: 'timeline_publish_event',
      arguments: { ...publication, content: [{ type: 'text', text: secret }] },
    }),
    'LEAK_GUARD',
  )
  denied(
    await client.callTool({
      name: 'timeline_upload_artifact',
      arguments: { ...upload, data: Buffer.from(secret).toString('base64') },
    }),
    'LEAK_GUARD',
  )
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(token.mock.callCount(), 0)
  assert.equal(renewToken.mock.callCount(), 0)
})

test('should reject a direct protected tool request before initialize without HTTP or renewal', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(identity()))
  const renewToken = t.mock.fn(async (verifiedToken: string) => verifiedToken)
  const server = createMcp({ apiUrl: 'http://127.0.0.1:1', token: 'synthetic-only', renewToken })
  const [remote, local] = InMemoryTransport.createLinkedPair()
  t.after(async () => {
    await remote.close()
    await server.close()
  })
  await server.connect(local)
  await remote.start()
  const response = new Promise<unknown>((resolve) => {
    remote.onmessage = resolve
  })
  await remote.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: protectedTools[0] })
  const message = (await response) as { result?: Awaited<ReturnType<Client['callTool']>>; error?: { code: number } }
  if (message.result) denied(message.result)
  else assert.ok(message.error)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(renewToken.mock.callCount(), 0)
})
