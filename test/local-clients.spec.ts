import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { providerEnvironment } from '../apps/ask-worker/src/harness.ts'
import {
  clients,
  discoverClients,
  harnessConfigs,
  localUrl,
  requestedClients,
  serverConfig,
  setup,
} from '../scripts/local-clients.ts'

test('local client configs isolate credentials and refuse a remote destination', () => {
  for (const url of [
    'https://example.com',
    'http://user:secret@localhost',
    'file:///tmp/api',
    'http://localhost/path',
    'http://localhost?token=secret',
  ])
    assert.throws(() => localUrl(url), /loopback/)
  assert.equal(localUrl('http://127.0.0.1:4431'), 'http://127.0.0.1:4431')
  const configs = clients.map((client) => serverConfig(client, '/tmp/timeline'))
  assert.equal(new Set(configs.map((config) => config.env.TIMELINE_TOKEN_FILE)).size, clients.length)
  for (const config of configs) {
    assert.ok(!('TIMELINE_TOKEN' in config.env))
    assert.equal(config.env.TIMELINE_MCP_PROFILE, 'contributor')
    assert.deepEqual(config.args, ['--conditions=development', '/tmp/timeline/apps/mcp/src/index.ts'])
  }
  assert.throws(() => serverConfig('../owner'), /Choose/)
})

test('fresh client discovery registers only executable local harnesses, never another workstation lanes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-discovery-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  for (const client of ['fx', 'codex', 'claude', 'opencode'])
    await writeFile(join(directory, client), '#!/bin/sh\nexit 99\n', { mode: 0o755 })
  await writeFile(join(directory, 'cursor'), 'not executable', { mode: 0o600 })
  await mkdir(join(directory, 'hermes'))
  assert.deepEqual(await discoverClients(directory), ['fx', 'codex', 'claude', 'opencode'])
  assert.deepEqual(await discoverClients(join(directory, 'missing')), [])
  assert.deepEqual(await discoverClients(''), [])
})

test('named lanes are explicit safe selections, not a built-in machine inventory', () => {
  assert.ok(!clients.some((client) => client.includes('-')))
  assert.match(
    serverConfig('claude-review-team', '/tmp/timeline').env.TIMELINE_TOKEN_FILE,
    /claude-review-team\/token$/,
  )
  for (const invalid of ['claude-../owner', 'unknown-lane', 'codex-', 'claude--lane', `claude-${'x'.repeat(100)}`])
    assert.throws(() => serverConfig(invalid), /Choose/)
})

test('client selection is explicit, repeatable and validates before issuing credentials', () => {
  assert.equal(requestedClients([]), undefined)
  assert.deepEqual(requestedClients(['--client', 'claude-review-team', '--client', 'codex', '--client', 'codex']), [
    'claude-review-team',
    'codex',
  ])
  for (const args of [['--all'], ['--client'], ['--client', '../owner']])
    assert.throws(() => requestedClients(args), /Use|Choose/)
})

test('a custom ACP/MCP host with a hyphenated name needs configuration rather than another built-in adapter', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
    import assert from 'node:assert/strict'
    import { requestedClients, serverConfig } from './scripts/local-clients.ts'
    assert.deepEqual(requestedClients(['--client', 'custom-agent']), ['custom-agent'])
    assert.equal(serverConfig('custom-agent', '/tmp/timeline').env.TIMELINE_TOKEN_FILE, '/tmp/timeline/.local/clients/custom-agent/token')
  `,
    ],
    {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, TIMELINE_AGENT_CLIENTS: 'custom-agent=Custom agent' },
      encoding: 'utf8',
      timeout: 15000,
    },
  )
  assert.equal(result.status, 0, result.stderr)
})

test('fx can be selected explicitly with its own credential and MCP config', () => {
  assert.ok(clients.includes('fx'))
  assert.deepEqual(requestedClients(['--client', 'fx', '--client', 'fx']), ['fx'])
  const server = serverConfig('fx', '/tmp/timeline')
  assert.equal(server.env.TIMELINE_TOKEN_FILE, '/tmp/timeline/.local/clients/fx/token')
  assert.equal(server.env.TIMELINE_MCP_PROFILE, 'contributor')
  assert.deepEqual(JSON.parse(harnessConfigs(server)['mcp.json']).mcpServers.opentimeline, server)
})

test('empty discovery performs no API or credential operation', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-empty-discovery-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  t.mock.method(console, 'log', () => {})
  const request = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Unexpected registration')
  })
  const previous = process.env.PATH
  process.env.PATH = join(directory, 'missing')
  t.after(() => {
    process.env.PATH = previous
  })
  await setup(directory)
  assert.equal(request.mock.callCount(), 0)
})

test('the bridge checker reports no configured clients on a fresh machine without fake identities', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-empty-check-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const script = fileURLToPath(new URL('../apps/mcp/src/check.ts', import.meta.url))
  const result = spawnSync(process.execPath, ['--conditions=development', script, '--json'], {
    cwd: directory,
    encoding: 'utf8',
    timeout: 15000,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), [])
})

test('client setup uses the configured organization owner file and validates its slug', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-org-clients-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, '.local'))
  await writeFile(join(directory, '.local/partner-owner.token'), 'fixture-partner-owner')
  const previous = process.env.TIMELINE_ORG_SLUG
  process.env.TIMELINE_ORG_SLUG = 'partner'
  t.after(() => {
    if (previous === undefined) delete process.env.TIMELINE_ORG_SLUG
    else process.env.TIMELINE_ORG_SLUG = previous
  })
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.equal((options.headers as Record<string, string>).authorization, 'Bearer fixture-partner-owner')
    return Response.json({}, { status: 401 })
  })
  await assert.rejects(setup(directory, 'http://127.0.0.1:4431', ['codex']), /HTTP 401/)
  process.env.TIMELINE_ORG_SLUG = '../other'
  await assert.rejects(setup(directory, 'http://127.0.0.1:4431', ['codex']), /organization slug/)
})

test('setup reuses identities and private credentials, and stops on revocation without rotation', async (t) => {
  // The developer's .env may name another organization; this setup uses the default owner file.
  const slug = process.env.TIMELINE_ORG_SLUG
  delete process.env.TIMELINE_ORG_SLUG
  t.after(() => {
    if (slug !== undefined) process.env.TIMELINE_ORG_SLUG = slug
  })
  const directory = await mkdtemp(join(tmpdir(), 'timeline-clients-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, '.local'))
  await writeFile(join(directory, '.local/opentimeline-owner.token'), 'test-owner')
  const actors: {
    id: string
    name: string
    kind: string
    role: string
    agent?: { responsible: { id: string }; client: string; environment: string }
  }[] = []
  let mutations = 0
  let revoked = false
  t.mock.method(console, 'log', () => {})
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname
    const token = (options.headers as Record<string, string>).authorization.slice(7)
    const actor =
      token === 'test-owner'
        ? { id: 'owner', role: 'owner', kind: 'human' }
        : actors.find((a) => token === `test-${a.id}`)
    if (!actor || (revoked && token !== 'test-owner')) return Response.json({}, { status: 401 })
    if (path === '/v1/me') return Response.json({ actor, organization: { id: 'org' } })
    if (path === '/v1/people' && options.method === 'GET') return Response.json(actors)
    mutations++
    if (path === '/v1/people') {
      const person = { id: String(actors.length + 1), ...JSON.parse(String(options.body)) }
      person.agent = { ...person.agent, responsible: { id: person.agent.responsibleActorId } }
      actors.push(person)
      return Response.json(person)
    }
    const requested = JSON.parse(String(options.body))
    assert.deepEqual(requested.scopes, ['read', 'publish', 'participate'])
    const id = path.split('/')[3]
    return Response.json({ token: `test-${id}` })
  })
  await setup(directory, 'http://127.0.0.1:4431', ['codex', 'claude-review-team', 'fx'])
  assert.equal(mutations, 6)
  assert.deepEqual(
    actors.map((actor) => actor.name),
    ['Codex (local)', 'Claude · review-team', 'fx (local)'],
  )
  const fxDirectory = join(directory, '.local/clients/fx')
  const fxIdentity = JSON.parse(await readFile(join(fxDirectory, 'identity.json'), 'utf8'))
  assert.equal(fxIdentity.name, 'fx (local)')
  assert.equal(fxIdentity.agent.client, 'fx')
  assert.equal(fxIdentity.organizationId, 'org')
  const fxToken = await readFile(join(fxDirectory, 'token'), 'utf8')
  assert.equal(fxToken, `test-${fxIdentity.actorId}\n`)
  assert.equal((await stat(join(fxDirectory, 'token'))).mode & 0o777, 0o600)
  assert.deepEqual(
    JSON.parse(await readFile(join(fxDirectory, 'mcp.json'), 'utf8')).mcpServers.opentimeline,
    serverConfig('fx', directory),
  )
  const tokenPath = join(directory, '.local/clients/codex/token')
  const before = await readFile(tokenPath, 'utf8')
  assert.equal((await stat(tokenPath)).mode & 0o777, 0o600)
  await setup(directory, 'http://127.0.0.1:4431', ['codex', 'claude-review-team', 'fx'])
  assert.equal(mutations, 6)
  assert.equal(await readFile(tokenPath, 'utf8'), before)
  assert.equal(await readFile(join(fxDirectory, 'token'), 'utf8'), fxToken)
  revoked = true
  await assert.rejects(
    setup(directory, 'http://127.0.0.1:4431', ['codex', 'claude-review-team', 'fx']),
    /codex: Timeline rejected the saved credential in \.local\/clients\/codex\/token \(HTTP 401/,
  )
  assert.equal(mutations, 6)
  assert.equal(await readFile(tokenPath, 'utf8'), before)
  await assert.rejects(stat(join(directory, '.local/clients/.setup-lock')), { code: 'ENOENT' })
})

test('local chat imports only selected provider credentials, never fleet secrets', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-provider-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'provider.env')
  await writeFile(path, 'OPENROUTER_API_KEY="test-only"\nSLACK_BOT_TOKEN=do-not-inherit\n')
  assert.deepEqual(await providerEnvironment(path, ['OPENROUTER_API_KEY']), { OPENROUTER_API_KEY: 'test-only' })
  await assert.rejects(providerEnvironment(path, ['SLACK_BOT_TOKEN']), /explicitly named/)
  await assert.rejects(providerEnvironment(path, ['OPENAI_API_KEY']), /missing/)
})

test('host fragments share the same absolute stdio command, token file and contributor profile', () => {
  const server = serverConfig('cursor', '/tmp/a path with spaces'),
    files = harnessConfigs(server)
  assert.deepEqual(JSON.parse(files['mcp.json']).mcpServers.opentimeline, server)
  assert.deepEqual(JSON.parse(files['hermes.yaml']).mcp_servers.opentimeline, server)
  const open = JSON.parse(files['opencode.json']).mcp.opentimeline
  assert.deepEqual(open.command, [server.command, ...server.args])
  assert.deepEqual(open.environment, server.env)
  assert.equal(open.type, 'local')
  assert.equal(open.enabled, true)
  assert.ok(files['codex.toml'].includes(`command = ${JSON.stringify(server.command)}`))
  for (const [key, value] of Object.entries(server.env))
    assert.ok(files['codex.toml'].includes(`${key} = ${JSON.stringify(value)}`))
  for (const file of Object.values(files)) assert.ok(!file.includes('TIMELINE_TOKEN ='))
})
