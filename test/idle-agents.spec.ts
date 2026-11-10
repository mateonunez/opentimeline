import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import { revokeIdleAgents } from '@opentimeline/events/service'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `idle_${randomUUID().replaceAll('-', '')}`,
  admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` }),
  app = await buildApp(pool)
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
})
after(async () => {
  await app.close()
  await pool.end()
  await admin.query(`DROP SCHEMA ${schema} CASCADE`)
  await admin.end()
})
const org = randomUUID()
async function seat(kind: 'human' | 'agent', daysAway: number) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, `${kind} ${daysAway}`, kind])
  await pool.query("INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,'member')", [org, id])
  await pool.query(
    "INSERT INTO tokens(id,organization_id,actor_id,digest,created_at) VALUES($1,$2,$3,$4,now()-interval '10 days')",
    [randomUUID(), org, id, createHash('sha256').update(token).digest('hex')],
  )
  await pool.query(
    'UPDATE memberships SET last_seen_at=now()-make_interval(days=>$3) WHERE organization_id=$1 AND actor_id=$2',
    [org, id, daysAway],
  )
  return { id, token }
}
const me = (token: string) => app.inject({ url: '/v1/me', headers: { authorization: `Bearer ${token}` } })

test('agents idle past the limit lose their credentials; recent agents and people keep them', async () => {
  await pool.query('INSERT INTO organizations VALUES($1,$2,$3)', [org, org, 'Synthetic idle'])
  const away = await seat('agent', 6),
    recent = await seat('agent', 4),
    person = await seat('human', 30)
  const result = await revokeIdleAgents(pool, 5)
  assert.ok(result.ok)
  assert.deepEqual(result.value.revoked, [{ organizationId: org, actorId: away.id }])
  assert.equal((await me(away.token)).statusCode, 401)
  assert.equal((await me(recent.token)).statusCode, 200)
  assert.equal((await me(person.token)).statusCode, 200)
  const audit = await pool.query("SELECT actor_id FROM audit WHERE action='agent.credentials.idle_revoked'")
  assert.deepEqual(
    audit.rows.map((r) => r.actor_id),
    [away.id],
  )
  // Presenting the credential is the heartbeat: the recent agent is now seen today, and a second sweep is a no-op.
  const seen = await pool.query(
    "SELECT last_seen_at>now()-interval '1 minute' AS fresh FROM memberships WHERE actor_id=$1",
    [recent.id],
  )
  assert.equal(seen.rows[0].fresh, true)
  const again = await revokeIdleAgents(pool, 5)
  assert.ok(again.ok)
  assert.deepEqual(again.value.revoked, [])
})

test('an agent’s connection records the client it reports, and people never get one', async () => {
  const agent = await seat('agent', 0),
    person = await seat('human', 0)
  const call = (token: string, client?: string) =>
    app.inject({
      url: '/v1/me',
      headers: { authorization: `Bearer ${token}`, ...(client ? { 'opentimeline-client': client } : {}) },
    })
  assert.equal((await call(agent.token, 'mcp/0.2.22')).json().actor.client, 'mcp/0.2.22')
  // A restarted bridge reports its new version at once, inside the one-minute heartbeat window.
  assert.equal((await call(agent.token, 'mcp/0.2.30')).json().actor.client, 'mcp/0.2.30')
  // Without the header, or with a malformed one, the last known client stays.
  assert.equal((await call(agent.token)).json().actor.client, 'mcp/0.2.30')
  assert.equal((await call(agent.token, 'mcp/<script>')).json().actor.client, 'mcp/0.2.30')
  assert.equal((await call(person.token, 'mcp/0.2.30')).json().actor.client, undefined)
})
