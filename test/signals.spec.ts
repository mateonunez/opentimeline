import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { sendSignals } from '../scripts/signals-send.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_signals_${randomUUID().replaceAll('-', '')}`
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
async function member(
  org: string,
  options: { kind?: 'human' | 'agent'; responsible?: string; scopes?: string[]; role?: string } = {},
) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`,
    kind = options.kind ?? 'human'
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, kind === 'human' ? 'Maya' : 'watcher', kind])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      options.role ?? (kind === 'human' ? 'owner' : 'member'),
      options.responsible ?? null,
      kind === 'agent' ? JSON.stringify({ client: 'watcher', instance: id, environment: 'local' }) : null,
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
async function workspace() {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const owner = await member(org)
  const system = await member(org, { kind: 'agent', responsible: owner.id, scopes: ['read', 'signal'] })
  return { org, owner, system }
}
let clock = Date.parse('2026-11-03T18:00:00.000Z')
const signal = (fields: Record<string, unknown> = {}) => {
  clock += 1000
  return {
    id: randomUUID(),
    kind: 'lane.state',
    subject: 'lane:build',
    state: 'asking',
    attention: 'attention',
    summary: 'farm: busy → asking',
    occurredAt: new Date(clock).toISOString(),
    ...fields,
  }
}
const report = (headers: Record<string, string>, ...signals: unknown[]) =>
  app.inject({ method: 'POST', url: '/v1/signals', headers, payload: { signals } })
const attention = async (headers: Record<string, string>) =>
  (await app.inject({ method: 'GET', url: '/v1/attention', headers })).json().items as {
    signal: { id: string; sequence: string; kind: string; subject: string; state?: string; system: { id: string } }
    pending: number
  }[]

test('a system reports signals once, and only a system with the signal scope can', async () => {
  const { org, owner, system } = await workspace()
  const first = signal()
  const accepted = await report(system.headers, first)
  assert.equal(accepted.statusCode, 201)
  assert.equal(accepted.json().signals[0].duplicate, false)
  assert.equal((await report(system.headers, first)).json().signals[0].duplicate, true)
  const sibling = await member(org, { kind: 'agent', responsible: owner.id, scopes: ['read', 'signal'] })
  assert.equal((await report(sibling.headers, first)).statusCode, 409, 'another system cannot reuse the ID')
  const other = await workspace()
  assert.equal((await report(other.system.headers, first)).statusCode, 201, 'IDs are scoped to the organization')
  const writer = await member(org, { kind: 'agent', responsible: owner.id, scopes: ['read', 'publish'] })
  assert.equal((await report(writer.headers, signal())).json().error.code, 'CREDENTIAL_SCOPE')
  assert.equal((await report(owner.headers, signal())).json().error.code, 'FORBIDDEN', 'people post, not signal')
  const publish = await app.inject({
    method: 'POST',
    url: '/v1/events',
    headers: system.headers,
    payload: { id: randomUUID(), kind: 'post', content: [{ type: 'text', text: 'A system does not converse.' }] },
  })
  assert.equal(publish.json().error.code, 'CREDENTIAL_SCOPE')
})

test('signals are validated at the boundary', async () => {
  const { system } = await workspace()
  const future = new Date(Date.now() + 10 * 60 * 1000).toISOString()
  assert.equal((await report(system.headers, signal({ occurredAt: future }))).json().error.code, 'INVALID_SIGNAL')
  assert.equal(
    (await report(system.headers, signal({ url: 'file:///etc/passwd' }))).json().error.code,
    'INVALID_SIGNAL',
  )
  assert.equal((await report(system.headers, signal({ subject: 'no ref here' }))).json().error.code, 'INVALID_INPUT')
  assert.equal((await report(system.headers, signal({ attributes: { 'bad key': 1 } }))).statusCode, 400)
})

test('a system names only the agents its own responsible person operates', async () => {
  const { org, owner, system } = await workspace()
  const operated = await member(org, { kind: 'agent', responsible: owner.id, scopes: ['read', 'publish'] })
  const someone = await member(org, { role: 'member' })
  const foreign = await member(org, { kind: 'agent', responsible: someone.id, scopes: ['read', 'publish'] })
  assert.equal((await report(system.headers, signal({ agentId: operated.id }))).statusCode, 201)
  assert.equal((await report(system.headers, signal({ agentId: foreign.id }))).json().error.code, 'UNKNOWN_AGENT')
  const [item] = await attention(owner.headers)
  assert.equal((item.signal as { agent?: { id: string } }).agent?.id, operated.id)
})

test('Needs you holds the open conditions of your systems until a later state or your ACK', async () => {
  const { org, owner, system } = await workspace()
  const colleague = await member(org, { role: 'member' })
  await report(system.headers, signal())
  assert.equal((await attention(owner.headers)).length, 1)
  assert.equal((await attention(colleague.headers)).length, 0, 'it needs the responsible person only')
  // A delayed older signal does not override the newer state.
  await report(system.headers, signal({ state: 'busy', attention: 'none', occurredAt: '2026-11-03T17:00:00.000Z' }))
  assert.equal((await attention(owner.headers))[0].signal.state, 'asking')
  await report(system.headers, signal({ state: 'busy', attention: 'none', summary: 'farm: asking → busy' }))
  assert.equal((await attention(owner.headers)).length, 0, 'answering the lane closes it')
  await report(
    system.headers,
    signal(),
    signal({ kind: 'command.risky', state: 'force-push', summary: 'farm: force-push' }),
  )
  const open = await attention(owner.headers)
  assert.deepEqual(open.map((item) => item.signal.kind).sort(), ['command.risky', 'lane.state'])
  const risky = open.find((item) => item.signal.kind === 'command.risky')!
  const ack = await app.inject({
    method: 'PUT',
    url: '/v1/attention/ack',
    headers: owner.headers,
    payload: { systemId: system.id, kind: 'command.risky', subject: 'lane:build', through: risky.signal.sequence },
  })
  assert.equal(ack.statusCode, 200)
  assert.deepEqual(
    (await attention(owner.headers)).map((item) => item.signal.kind),
    ['lane.state'],
  )
  await report(system.headers, signal({ kind: 'command.risky', state: 'kube-mutation' }))
  await report(system.headers, signal({ kind: 'command.risky', state: 'push' }))
  const reopened = (await attention(owner.headers)).find((item) => item.signal.kind === 'command.risky')!
  assert.equal(reopened.pending, 2, 'it counts what needed you since your ACK')
  const foreignAck = await app.inject({
    method: 'PUT',
    url: '/v1/attention/ack',
    headers: colleague.headers,
    payload: { systemId: system.id, kind: 'lane.state', subject: 'lane:build', through: risky.signal.sequence },
  })
  assert.equal(foreignAck.statusCode, 404)
  const systemAck = await app.inject({
    method: 'PUT',
    url: '/v1/attention/ack',
    headers: system.headers,
    payload: { systemId: system.id, kind: 'lane.state', subject: 'lane:build', through: risky.signal.sequence },
  })
  assert.equal(systemAck.json().error.code, 'CREDENTIAL_SCOPE')
})

test('signals are readable by members of the organization only, newest first with a cursor', async () => {
  const { org, system } = await workspace()
  const reader = await member(org, { role: 'reader' })
  for (const n of [1, 2, 3])
    await report(system.headers, signal({ subject: `github:acme/web#${n}`, kind: 'pr.state', attention: 'none' }))
  const page = (
    await app.inject({ method: 'GET', url: '/v1/signals?limit=2&kind=pr.state', headers: reader.headers })
  ).json()
  assert.deepEqual(
    page.signals.map((s: { subject: string }) => s.subject),
    ['github:acme/web#3', 'github:acme/web#2'],
  )
  const rest = (
    await app.inject({
      method: 'GET',
      url: `/v1/signals?cursor=${page.nextCursor}&kind=pr.state`,
      headers: reader.headers,
    })
  ).json()
  assert.deepEqual(
    rest.signals.map((s: { subject: string }) => s.subject),
    ['github:acme/web#1'],
  )
  const one = (
    await app.inject({
      method: 'GET',
      url: `/v1/signals?subject=${encodeURIComponent('github:acme/web#2')}`,
      headers: reader.headers,
    })
  ).json()
  assert.equal(one.signals.length, 1)
  const outsider = await workspace()
  assert.equal(
    (await app.inject({ method: 'GET', url: '/v1/signals', headers: outsider.owner.headers })).json().signals.length,
    0,
  )
})

test('a system reports at most a thousand signals an hour', async () => {
  const { org, owner, system } = await workspace()
  await pool.query(
    `INSERT INTO system_signals(organization_id,id,system_id,responsible_id,kind,subject,attention,summary,occurred_at)
     SELECT $1,gen_random_uuid(),$2,$3,'lane.state','lane:build','none','fixture',now() FROM generate_series(1,999)`,
    [org, system.id, owner.id],
  )
  assert.equal((await report(system.headers, signal(), signal())).json().error.code, 'SIGNAL_LIMIT')
  assert.equal((await report(system.headers, signal())).statusCode, 201)
})

test('an owner can issue a signal-only credential', async () => {
  const { owner, system } = await workspace()
  const issued = await app.inject({
    method: 'POST',
    url: `/v1/people/${system.id}/tokens`,
    headers: owner.headers,
    payload: { scopes: ['read', 'signal'], label: 'watcher signals' },
  })
  assert.equal(issued.statusCode, 201)
  assert.deepEqual(issued.json().scopes, ['read', 'signal'])
})

test('the sender batches lines, flushes when input pauses and keeps a batch through outages', async () => {
  const posted: number[] = []
  const answers = [0, 429, 201, 400, 201]
  const waits: number[] = []
  async function* lines() {
    for (let n = 0; n < 60; n++) yield JSON.stringify({ n })
    yield 'not json'
    await new Promise((resolve) => setTimeout(resolve, 30))
    yield JSON.stringify({ n: 'late' })
  }
  const sent = await sendSignals(
    lines(),
    async (batch) => {
      posted.push(batch.length)
      return { status: answers.shift() ?? 201 }
    },
    { wait: async (ms) => waits.push(ms), pauseMs: 10, log: () => {} },
  )
  // 50 fail twice then pass; the 10 left flush on the pause and are refused; the late line passes.
  assert.deepEqual(posted, [50, 50, 50, 10, 1])
  assert.deepEqual(waits, [1000, 60000])
  assert.equal(sent, 51)
})
