import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { askClaimWaitMs } from '@opentimeline/events'
import { health, inspectResponder, inspectRuntime, runtimeConfig, startRuntime } from '../scripts/local-runtime.ts'

test('runtime manifests refuse remote origins, duplicates and relative responder paths', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'timeline-runtime-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'runtime.json'),
    valid = {
      apiOrigin: 'http://127.0.0.1:4431',
      webOrigin: 'http://127.0.0.1:4430',
      responders: [{ name: 'builder', config: join(dir, 'worker.json') }],
    }
  await writeFile(path, JSON.stringify(valid))
  assert.deepEqual(await runtimeConfig(path), valid)
  for (const bad of [
    { ...valid, apiOrigin: 'https://example.com' },
    { ...valid, webOrigin: 'http://user:secret@localhost' },
    { ...valid, responders: [...valid.responders, ...valid.responders] },
    { ...valid, responders: [{ name: 'builder', config: './worker.json' }] },
  ]) {
    await writeFile(path, JSON.stringify(bad))
    await assert.rejects(runtimeConfig(path))
  }
})
test('worker check validates pinned identity and scope without claiming, writing a spool or running a harness', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'timeline-worker-check-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const requests: string[] = []
  const principal = {
    organization: { id: 'org' },
    actor: {
      id: 'agent',
      name: 'Synthetic agent',
      kind: 'agent',
      role: 'member',
      active: true,
      askEnabled: true,
      askLastSeenAt: new Date().toISOString(),
      agent: { responsible: { id: 'owner' }, environment: 'local', instance: 'test' },
    },
    credential: { scopes: ['read', 'respond'], expiresAt: '2026-12-01T00:00:00Z' },
  }
  const claimPath = `/v1/asks/claim?waitMs=${askClaimWaitMs}`
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`)
    res.setHeader('content-type', 'application/json')
    const body =
      req.url === '/health/ready' ? { status: 'ready' } : req.url === claimPath ? { delivery: null } : principal
    res.end(JSON.stringify(body))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise<void>((done) => server.close(() => done())))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const tokenFile = join(dir, 'token'),
    personaFile = join(dir, 'persona'),
    spoolDirectory = join(dir, 'spool'),
    config = join(dir, 'worker.json')
  await writeFile(tokenFile, `tln_${randomBytes(32).toString('base64url')}`, { mode: 0o600 })
  await writeFile(personaFile, 'Synthetic voice')
  const value = {
    apiUrl: origin,
    organizationId: 'org',
    actorId: 'agent',
    responsibleActorId: 'owner',
    tokenFile,
    personaFile,
    spoolDirectory,
    harness: {
      command: process.execPath,
      args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'ran'))},'bad')`],
      cwd: dir,
      output: 'text',
    },
  }
  await writeFile(config, JSON.stringify(value))
  assert.equal(await health(origin, '/health/ready'), 'ready')
  const checked = await inspectResponder({ name: 'synthetic', config }, origin)
  assert.equal(checked.state, 'recent-contact')
  assert.equal(checked.actorId, 'agent')
  assert.ok(requests.every((r) => r.startsWith('GET ')))
  await assert.rejects(stat(spoolDirectory), { code: 'ENOENT' })
  await assert.rejects(stat(join(dir, 'ran')), { code: 'ENOENT' })
  assert.equal(
    (await inspectResponder({ name: 'synthetic', config }, 'http://127.0.0.1:1')).code,
    'API_ORIGIN_MISMATCH',
  )
  principal.credential.scopes = ['read', 'publish']
  assert.equal((await inspectResponder({ name: 'synthetic', config }, origin)).code, 'CREDENTIAL_SCOPE')
  principal.credential.scopes = ['read', 'respond']
  value.actorId = 'another'
  await writeFile(config, JSON.stringify(value))
  assert.equal((await inspectResponder({ name: 'synthetic', config }, origin)).code, 'IDENTITY_MISMATCH')
  assert.equal(await readFile(personaFile, 'utf8'), 'Synthetic voice')
  value.actorId = 'agent'
  await writeFile(config, JSON.stringify(value))
  principal.actor.askLastSeenAt = ''
  t.mock.method(console, 'log', () => {})
  const running = startRuntime(
    { apiOrigin: origin, webOrigin: origin, responders: [{ name: 'synthetic', config }] },
    dir,
  )
  try {
    for (let i = 0; i < 100 && !requests.includes(`POST ${claimPath}`); i++) await delay(50)
    assert.ok(requests.includes(`POST ${claimPath}`), 'The owned synthetic responder started.')
    const owner = JSON.parse(await readFile(join(dir, '.local/runtime-lock/owner.json'), 'utf8'))
    assert.equal(owner.pid, process.pid)
    assert.equal(owner.apiOrigin, origin)
  } finally {
    process.emit('SIGINT')
    await running
  }
  assert.equal(server.listening, true, 'Borrowed web/API is preserved after stopping owned responders.')
  await assert.rejects(stat(join(dir, '.local/runtime-lock')), { code: 'ENOENT' })
  await assert.rejects(stat(join(dir, 'ran')), { code: 'ENOENT' })
})

test('responders wait for the API instead of looking blocked while it is down', async () => {
  const status = await inspectRuntime({
    apiOrigin: 'http://127.0.0.1:1',
    webOrigin: 'http://127.0.0.1:2',
    responders: [{ name: 'synthetic', config: '/nonexistent/worker.json' }],
  })
  assert.equal(status.api.state, 'unreachable')
  assert.deepEqual(status.responders, [{ name: 'synthetic', state: 'waiting-for-api', code: 'API_NOT_READY' }])
})

test('a lane’s responder copies its family’s harness with its own identity, credential, voice and spool, never its jobs', async () => {
  const { responderConfig } = await import('../scripts/ask-responder.ts')
  const template = {
    apiUrl: 'http://127.0.0.1:4431',
    organizationId: 'org',
    actorId: 'codex',
    tokenFile: '/x/codex/token',
    personaFile: '/x/codex/voice.md',
    spoolDirectory: '/x/codex/spool',
    harness: { command: '/bin/codex', args: ['exec'] },
    jobs: { recap: {} },
  }
  assert.deepEqual(responderConfig(template, { actorId: 'build', directory: '/x/codex-build' }), {
    apiUrl: 'http://127.0.0.1:4431',
    organizationId: 'org',
    actorId: 'build',
    tokenFile: '/x/codex-build/token',
    personaFile: '/x/codex-build/voice.md',
    spoolDirectory: '/x/codex-build/spool',
    harness: { command: '/bin/codex', args: ['exec'] },
  })
})
test('a signed-out web page that redirects to /login counts as up, and the probe never follows it', async (t) => {
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(String(req.url))
    if (req.url === '/') res.writeHead(307, { location: 'https://example.com/login' }).end()
    else res.writeHead(500).end()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise<void>((done) => server.close(() => done())))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  assert.equal(await health(origin, '/'), 'ready')
  assert.equal(await health(origin, '/broken'), 'unavailable')
  assert.deepEqual(requests, ['/', '/broken'])
})
test('an API that rejects this checkout’s owner credential is another checkout’s, not ready', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'timeline-own-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const token = `tln_${randomBytes(32).toString('base64url')}`
  await writeFile(join(dir, 'owner.token'), `${token}\n`, { mode: 0o600 })
  const previous = process.env.TIMELINE_TOKEN_FILE
  process.env.TIMELINE_TOKEN_FILE = join(dir, 'owner.token')
  t.after(() => {
    if (previous === undefined) delete process.env.TIMELINE_TOKEN_FILE
    else process.env.TIMELINE_TOKEN_FILE = previous
  })
  let accepted = token
  const server = createServer((req, res) => {
    if (req.url === '/health/ready') return res.end(JSON.stringify({ status: 'ready' }))
    res.writeHead(req.headers.authorization === `Bearer ${accepted}` ? 200 : 401).end('{}')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise<void>((done) => server.close(() => done())))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const config = { apiOrigin: origin, webOrigin: origin, responders: [] }
  assert.equal((await inspectRuntime(config, dir)).api.state, 'ready')
  accepted = 'another'
  assert.equal((await inspectRuntime(config, dir)).api.state, 'another-checkout')
})
