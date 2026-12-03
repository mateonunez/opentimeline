import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nativeProfile, onboardingChecks } from '../scripts/agent-onboarding.ts'
import { configureResponder } from '../scripts/ask-responder.ts'

const bridge = {
  config: '/tmp/client/mcp.json',
  state: 'ready',
  actorId: 'agent',
  organizationId: 'org',
  workspace: 'local-workspace',
  instance: 'scout-local',
  responsible: 'operator',
  responsibleActorId: 'person',
  askEnabled: true,
  askLastSeenAt: null,
  jobs: [{ name: 'report', title: 'Report', description: 'A report', enabled: true }],
  profile: 'contributor',
  tools: 10,
  scopes: null,
  expiresAt: undefined,
  inference: false,
}
const responder = {
  name: 'scout',
  state: 'recent-contact',
  actorId: 'agent',
  organizationId: 'org',
  responsibleActorId: 'person',
  instance: 'scout-local',
  runtime: 'local-harness',
  jobs: ['report'],
  credential: undefined,
  askLastSeenAt: '2026-11-12T12:00:00Z',
}

test('one AX outcome rejects registration-only readiness and names the missing responder and jobs', () => {
  const result = onboardingChecks(bridge, undefined, ['answer', 'report'])
  assert.equal(result.state, 'blocked')
  assert.equal(result.inference, false)
  assert.equal(result.checks.find((check) => check.capability === 'identity')?.state, 'verified')
  assert.equal(result.checks.find((check) => check.capability === 'responder')?.state, 'blocked')
  assert.equal(result.checks.find((check) => check.capability === 'report')?.state, 'blocked')
  assert.equal(result.checks.find((check) => check.capability === 'acceptance')?.state, 'not-tested')
})

test('a mismatched worker cannot satisfy another instance’s requested capabilities', () => {
  for (const changed of [
    { actorId: 'other' },
    { organizationId: 'other' },
    { responsibleActorId: 'other' },
    { instance: 'other' },
  ]) {
    const result = onboardingChecks(bridge, { ...responder, ...changed }, ['report'])
    assert.equal(result.state, 'blocked')
    assert.equal(result.checks.find((check) => check.capability === 'report')?.state, 'blocked')
  }
})

test('contact and enabled jobs still require execution acceptance; pauses and connection-only intent stay explicit', () => {
  assert.equal(onboardingChecks(bridge, responder, ['answer', 'report']).state, 'acceptance-required')
  assert.equal(onboardingChecks({ ...bridge, askEnabled: false }, responder, ['answer']).state, 'blocked')
  assert.equal(
    onboardingChecks({ ...bridge, jobs: [{ ...bridge.jobs[0], enabled: false }] }, responder, ['report']).state,
    'blocked',
  )
  assert.equal(onboardingChecks(bridge, undefined, []).state, 'connection-verified')
  assert.equal(bridge.askEnabled, true)
})

test('native profiles accept protocol commands and shared jobs, never credential or identity overrides', () => {
  const acp = { command: '/bin/agent', args: ['acp'], cwd: '/tmp/work', modeId: 'ask' }
  assert.deepEqual(nativeProfile({ acp }), { acp, jobs: {} })
  for (const key of ['actorId', 'organizationId', 'tokenFile', 'harness', 'responsibleActorId'])
    assert.throws(() => nativeProfile({ acp, [key]: 'override' }), { code: 'INVALID_ONBOARDING_PROFILE' })
  for (const changed of [{ command: 'agent' }, { args: ['acp', 1] }, { modeId: '' }])
    assert.throws(() => nativeProfile({ acp: { ...acp, ...changed } }), { code: 'INVALID_JOB_CONFIG' })
})

test('native preparation binds the same identity, reuses credentials and preserves conflicting configuration', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-onboarding-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const slug = process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'
  const local = join(directory, '.local')
  await mkdir(join(local, 'clients/scout'), { recursive: true })
  await writeFile(join(local, `${slug}-owner.token`), 'owner')
  const agent = { client: 'scout', instance: 'scout-local', environment: 'local', responsible: { id: 'person' } }
  await writeFile(
    join(local, 'clients/scout/identity.json'),
    JSON.stringify({ organizationId: 'org', actorId: 'agent', agent: { ...agent, responsibleActorId: 'person' } }),
  )
  await writeFile(
    join(local, 'runtime.json'),
    JSON.stringify({ apiOrigin: 'http://127.0.0.1:4431', webOrigin: 'http://127.0.0.1:4430', responders: [] }),
  )
  let issued = 0,
    revoked = false,
    otherOwner = false
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname,
      token = (options.headers as Record<string, string>).authorization.slice(7)
    if (revoked && token !== 'owner') return Response.json({}, { status: 401 })
    const person = { id: 'agent', name: 'Scout', role: 'member', kind: 'agent', active: true, agent }
    if (path === '/v1/me')
      return Response.json({
        organization: { id: 'org' },
        actor: token === 'owner' ? { id: otherOwner ? 'other' : 'person', kind: 'human' } : person,
        credential: { scopes: ['read', 'respond'] },
      })
    if (path === '/v1/people') return Response.json([person])
    assert.equal(path, '/v1/people/agent/tokens')
    assert.deepEqual(JSON.parse(String(options.body)).scopes, ['read', 'respond'])
    issued++
    return Response.json({ token: 'responder' })
  })
  const template = {
    apiUrl: 'http://127.0.0.1:4431',
    organizationId: 'org',
    responsibleActorId: 'person',
    acp: { command: '/bin/agent', args: ['acp'], cwd: '/tmp' },
    jobs: {},
  }
  otherOwner = true
  await assert.rejects(configureResponder('scout', template, true, directory), /IDENTITY_MISMATCH/)
  assert.equal(issued, 0)
  otherOwner = false
  await configureResponder('scout', template, true, directory)
  const workerFile = join(local, 'harnesses/scout/worker.json'),
    tokenFile = join(local, 'harnesses/scout/token')
  const before = await readFile(workerFile, 'utf8')
  await configureResponder('scout', template, true, directory)
  assert.equal(issued, 1)
  assert.equal(JSON.parse(await readFile(join(local, 'runtime.json'), 'utf8')).responders.length, 1)
  await assert.rejects(
    configureResponder('scout', { ...template, acp: { ...template.acp, args: ['different'] } }, true, directory),
    /RESPONDER_CONFIG_CONFLICT/,
  )
  revoked = true
  await assert.rejects(configureResponder('scout', template, true, directory), /HTTP 401/)
  assert.equal(await readFile(workerFile, 'utf8'), before)
  assert.equal(await readFile(tokenFile, 'utf8'), 'responder\n')
  assert.equal(issued, 1)
})
