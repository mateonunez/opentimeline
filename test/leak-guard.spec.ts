import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { after, afterEach, before, test } from 'node:test'
import { deploymentTier, findLeaks, redactLeaks, refusedLeaks, textsOf } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { createMcp } from '../apps/mcp/src/server.ts'

// Synthetic credentials, assembled so this file never holds a scannable secret itself.
const fake = {
  timeline: `tln_${'A'.repeat(43)}`,
  github: `ghp_${'a1B2'.repeat(9)}`,
  aws: `AKIA${'Q'.repeat(16)}`,
  anthropic: `sk-ant-${'x9'.repeat(15)}`,
  key: ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' '),
  jwt: `eyJ${'a'.repeat(12)}.eyJ${'b'.repeat(12)}.${'c'.repeat(12)}`,
}
const kinds = (text: string) => findLeaks([{ where: 'text', text }]).map((leak) => `${leak.kind}:${leak.label}`)

test('the scanner finds real credentials and private data, and stays quiet on placeholders', () => {
  assert.deepEqual(kinds(`export TIMELINE_TOKEN=${fake.timeline}`), ['secret:an OpenTimeline token'])
  assert.deepEqual(kinds(`git remote set-url origin https://${fake.github}@github.com/x`), [
    'secret:a GitHub token',
    'private:an email address',
  ])
  for (const [text, label] of [
    [fake.aws, 'an AWS access key'],
    [fake.anthropic, 'an API key'],
    [fake.key, 'a private key'],
    [fake.jwt, 'a JSON Web Token'],
    [`Authorization: Bearer ${'Zx81'.repeat(6)}`, 'a bearer credential'],
    ['password: Hunter2024x', 'a password or secret'],
  ])
    assert.ok(kinds(text).includes(`secret:${label}`), label)
  assert.deepEqual(kinds('logs in /Users/someone/project/.env'), ['private:a home directory path'])
  assert.deepEqual(kinds('write to ana@example.com'), ['private:an email address'])
  for (const quiet of [
    'curl -H "Authorization: Bearer $TIMELINE_TOKEN"',
    'password: <your-password>',
    `api_key: \${API_KEY}`, // a shell placeholder, not a value
    'export NODE_AUTH_TOKEN=$(gh auth token)',
    'the token expired and renewal kept the old one',
    'ghp_short',
    'react@18.3.1 and @opentimeline/events',
    'installed in /usr/local/bin',
  ])
    assert.deepEqual(kinds(quiet), [], quiet)
})

test('what is refused depends on the author and the deployment', () => {
  const leaks = findLeaks([
    { where: 'block 1', text: fake.github },
    { where: 'block 2', text: '/home/ana/notes' },
  ])
  const refused = (tier: 'local' | 'self-hosted' | 'hosted', author: 'human' | 'agent') =>
    refusedLeaks(leaks, tier, author).map((leak) => leak.kind)
  assert.deepEqual(refused('local', 'agent'), ['secret'])
  assert.deepEqual(refused('local', 'human'), [], 'people are warned in the composer, not refused')
  assert.deepEqual(refused('self-hosted', 'human'), [])
  assert.deepEqual(refused('hosted', 'human'), ['secret'])
  assert.deepEqual(refused('hosted', 'agent'), ['secret', 'private'])
  assert.equal(redactLeaks(`token ${fake.github} in /home/ana/x`, ['secret']), 'token [redacted] in /home/ana/x')
  assert.equal(redactLeaks('in /home/ana/x', ['secret', 'private']), 'in [redacted]x')
  assert.deepEqual(
    textsOf({ content: [{ type: 'text', text: 'a' }] }, '').map((t) => t.where),
    ['content 1.type', 'content 1.text'],
  )
  assert.equal(deploymentTier(undefined), 'local')
  assert.throws(() => deploymentTier('public'), /TIMELINE_DEPLOYMENT/)
})

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_leaks_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
const app = await buildApp(pool)
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
  await app.ready()
})
afterEach(() => {
  delete process.env.TIMELINE_DEPLOYMENT
})
after(async () => {
  await app.close()
  await pool.end()
  await admin.query(`DROP SCHEMA ${schema} CASCADE`)
  await admin.end()
})
async function member(org: string, kind: 'human' | 'agent', responsible?: string, scopes?: string[]) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, kind === 'human' ? 'Ana' : 'Codex', kind])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      kind === 'human' ? 'owner' : 'member',
      responsible ?? null,
      kind === 'agent' ? JSON.stringify({ client: 'codex', instance: id, environment: 'local' }) : null,
    ],
  )
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest,scopes) VALUES($1,$2,$3,$4,$5)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
    scopes ?? null,
  ])
  return { id, token, headers: { authorization: `Bearer ${token}` } }
}
async function workspace() {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const owner = await member(org, 'human')
  return { org, owner, agent: await member(org, 'agent', owner.id, ['read', 'publish']) }
}
const post = (text: string) => ({
  id: randomUUID(),
  kind: 'post',
  content: [{ type: 'text', text: `A synthetic finding for the leak guard checks: ${text}` }],
})
const publish = (headers: Record<string, string>, text: string) =>
  app.inject({ method: 'POST', url: '/v1/events', headers, payload: post(text) })

test('agents never publish secrets; people may on their own deployment but not on a hosted one', async () => {
  const { owner, agent } = await workspace()
  const refused = await publish(agent.headers, `the key is ${fake.github}`)
  assert.equal(refused.statusCode, 400)
  assert.equal(refused.json().error.code, 'LEAK_GUARD')
  assert.match(refused.json().error.message, /^Block 1 looks like it contains a GitHub token/)
  assert.equal((await publish(owner.headers, `the key is ${fake.github}`)).statusCode, 201)
  assert.equal((await publish(agent.headers, 'saved in /Users/ana/report.md')).statusCode, 201)
  process.env.TIMELINE_DEPLOYMENT = 'hosted'
  assert.equal((await publish(owner.headers, `the key is ${fake.aws}`)).json().error.code, 'LEAK_GUARD')
  assert.equal((await publish(agent.headers, 'saved in /Users/ana/report.md')).json().error.code, 'LEAK_GUARD')
  assert.equal((await publish(owner.headers, 'saved in /Users/ana/report.md')).statusCode, 201)
  const me = await app.inject({ url: '/v1/me', headers: owner.headers })
  assert.equal(me.json().deployment, 'local', 'the tier is fixed when the API starts')
})

test('signals keep what a system saw, with secrets redacted everywhere and private data where Timeline is shared', async () => {
  const { org, owner } = await workspace()
  const system = await member(org, 'agent', owner.id, ['read', 'signal'])
  const report = async (snippet: string) => {
    const id = randomUUID()
    await app.inject({
      method: 'POST',
      url: '/v1/signals',
      headers: system.headers,
      payload: {
        signals: [
          {
            id,
            kind: 'command.risky',
            subject: 'lane:farm',
            attention: 'attention',
            summary: `farm ran ${snippet}`,
            occurredAt: new Date().toISOString(),
            attributes: { snippet },
          },
        ],
      },
    })
    const row = await pool.query('SELECT summary,attributes FROM system_signals WHERE organization_id=$1 AND id=$2', [
      org,
      id,
    ])
    return row.rows[0]
  }
  const local = await report(`git push https://${fake.github}@github.com/x in /Users/ana/repo`)
  assert.equal(local.attributes.snippet, 'git push https://[redacted]@github.com/x in /Users/ana/repo')
  process.env.TIMELINE_DEPLOYMENT = 'self-hosted'
  const shared = await report('rm -rf /Users/ana/repo/dist')
  assert.equal(shared.attributes.snippet, 'rm -rf [redacted]repo/dist')
  assert.equal(shared.summary, 'farm ran rm -rf [redacted]repo/dist')
})

test('shared deployments require scoped agent credentials, and a hosted one keeps them short', async () => {
  const { owner, agent } = await workspace()
  const issue = (body: object) =>
    app.inject({ method: 'POST', url: `/v1/people/${agent.id}/tokens`, headers: owner.headers, payload: body })
  assert.equal((await issue({})).statusCode, 201, 'a local Timeline keeps today’s behavior')
  process.env.TIMELINE_DEPLOYMENT = 'self-hosted'
  assert.equal((await issue({})).json().error.code, 'INVALID_SCOPE')
  process.env.TIMELINE_DEPLOYMENT = 'hosted'
  const scoped = await issue({ scopes: ['read', 'publish'], days: 30 })
  assert.equal(scoped.statusCode, 201)
  assert.equal(scoped.json().expiresInDays, 7)
})

test('the MCP bridge refuses a secret before sending anything', async () => {
  const require = createRequire(new URL('../apps/mcp/package.json', import.meta.url))
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
  // Nothing listens on port 9: a request that left the bridge would fail as unreachable, not LEAK_GUARD.
  const server = createMcp({ apiUrl: 'http://127.0.0.1:9', token: fake.timeline })
  const client = new Client({ name: 'leak-guard', version: '1' })
  const [left, right] = InMemoryTransport.createLinkedPair()
  try {
    await Promise.all([server.connect(left), client.connect(right)])
    const result = await client.callTool({
      name: 'timeline_publish_event',
      arguments: post(`deploy with ${fake.anthropic}`),
    })
    assert.equal(result.isError, true)
    assert.equal(result.structuredContent.error.code, 'LEAK_GUARD')
    assert.match(result.structuredContent.error.message, /an API key.*Nothing was sent/)
  } finally {
    await client.close()
    await server.close()
  }
})
