import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { refNeedles, refOf } from '../packages/events/src/refs.ts'

test('a URL names one ref, and a ref knows the URLs that name it', () => {
  assert.equal(refOf('https://github.com/Acme/App/pull/12'), 'github:acme/app#12')
  assert.equal(refOf('https://www.github.com/acme/app/issues/12/'), 'github:acme/app#12')
  assert.equal(refOf('https://github.com/acme/app/commit/ABCDEF1234567890'), 'github:acme/app@abcdef123456')
  assert.equal(refOf('https://github.com/acme/app/actions/runs/987'), 'github:acme/app/runs/987')
  assert.equal(refOf('https://github.com/acme/app/releases/tag/v0.1.9'), 'github:acme/app/releases/v0.1.9')
  assert.equal(refOf('https://github.com/acme/app'), 'github:acme/app')
  assert.equal(
    refOf('https://langfuse.example.com/project/x/traces/42?tab=1#a'),
    'url:langfuse.example.com/project/x/traces/42',
  )
  assert.equal(refOf('file:///etc/hosts'), null)
  assert.equal(refOf('not a url'), null)
  assert.deepEqual(refNeedles('github:acme/app#12'), [
    'github:acme/app#12',
    'github.com/acme/app/pull/12',
    'github.com/acme/app/issues/12',
  ])
  assert.deepEqual(refNeedles('lane:build'), ['lane:build'])
})

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_refs_${randomUUID().replaceAll('-', '')}`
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
async function member(org: string, kind: 'human' | 'agent', responsible?: string, scopes?: string[]) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, kind === 'human' ? 'Ana' : 'github', kind])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      kind === 'human' ? 'owner' : 'member',
      responsible ?? null,
      kind === 'agent' ? JSON.stringify({ client: 'github', instance: id, environment: 'local' }) : null,
    ],
  )
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest,scopes) VALUES($1,$2,$3,$4,$5)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
    scopes ?? null,
  ])
  return { id, headers: { authorization: `Bearer ${token}` } }
}
const publish = async (headers: Record<string, string>, fields: Record<string, unknown>) => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/events',
    headers,
    payload: { id: randomUUID(), kind: 'post', ...fields },
  })
  assert.equal(response.statusCode, 201, response.body)
  return response.json().event.id as string
}
const text = (value: string) => ({ content: [{ type: 'text', text: value }] })
const about = async (headers: Record<string, string>, ref: string) =>
  app.inject({ url: `/v1/refs?${new URLSearchParams({ ref })}`, headers })

test('everything about a ref: the contributions that name it and what systems saw', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const owner = await member(org, 'human')
  const github = await member(org, 'agent', owner.id, ['read', 'signal'])
  const linked = await publish(owner.headers, {
    content: [
      { type: 'text', text: 'The rerun of the Rockets task passed after the layout fix.' },
      { type: 'link', url: 'https://github.com/acme/app/pull/12', title: 'Fix layout' },
    ],
  })
  const mentioned = await publish(
    owner.headers,
    text('Follow-up to github.com/acme/app/issues/12: the bug is the same one.'),
  )
  const imported = await publish(owner.headers, {
    ...text('Imported summary of the pull request discussion from the source system.'),
    origin: {
      system: 'github',
      externalId: 'acme/app#12',
      revision: 'v1',
      url: 'https://github.com/acme/app/pull/12',
      publishedAt: '2026-11-01T08:00:00.000Z',
      updatedAt: '2026-11-01T08:00:00.000Z',
      capturedAt: '2026-11-01T09:00:00.000Z',
    },
  })
  await publish(owner.headers, text('An unrelated finding about github.com/acme/app/pull/120 and other work.'))
  const removed = await publish(owner.headers, text('A deleted mention of https://github.com/acme/app/pull/12 here.'))
  await app.inject({ method: 'DELETE', url: `/v1/events/${removed}`, headers: owner.headers })
  const signal = (kind: string, state: string, occurredAt: string) => ({
    id: randomUUID(),
    kind,
    subject: 'github:acme/app#12',
    state,
    attention: 'none',
    summary: `acme/app#12 ${state}`,
    occurredAt,
  })
  await app.inject({
    method: 'POST',
    url: '/v1/signals',
    headers: github.headers,
    payload: {
      signals: [
        signal('pr.state', 'open', '2026-11-03T10:00:00.000Z'),
        signal('pr.state', 'merged', '2026-11-03T11:00:00.000Z'),
        signal('ci.state', 'failure', '2026-11-03T10:30:00.000Z'),
      ],
    },
  })
  const story = (await about(owner.headers, 'github:acme/app#12')).json()
  assert.equal(story.ref, 'github:acme/app#12')
  assert.deepEqual(
    new Set(story.contributions.map((e: { id: string }) => e.id)),
    new Set([linked, mentioned, imported]),
  )
  assert.equal(story.signals.length, 3)
  assert.deepEqual(story.conditions.map((s: { kind: string; state: string }) => `${s.kind}=${s.state}`).sort(), [
    'ci.state=failure',
    'pr.state=merged',
  ])
  const byUrl = (await about(owner.headers, 'https://github.com/acme/app/pull/12')).json()
  assert.equal(byUrl.ref, 'github:acme/app#12')
  assert.equal(byUrl.contributions.length, 3)
  const wildcard = (await about(owner.headers, 'lane:%')).json()
  assert.equal(wildcard.contributions.length, 0, 'LIKE wildcards in a ref are literal')
  assert.equal((await about(owner.headers, 'not a ref')).json().error.code, 'INVALID_REF')
  const otherOrg = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [otherOrg, otherOrg, 'Other'])
  const outsider = await member(otherOrg, 'human')
  const foreign = (await about(outsider.headers, 'github:acme/app#12')).json()
  assert.equal(foreign.contributions.length + foreign.signals.length, 0)
})
