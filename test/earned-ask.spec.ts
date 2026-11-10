import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_earned_ask_${randomUUID().replaceAll('-', '')}`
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
async function member(org: string, name: string, options: { agentOf?: string; role?: string; scopes?: string[] } = {}) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, name, options.agentOf ? 'agent' : 'human'])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      options.role ?? 'member',
      options.agentOf ?? null,
      options.agentOf ? JSON.stringify({ client: 'claude', instance: id, environment: 'local' }) : null,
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
type Who = { headers: { authorization: string } }
const call = (method: 'GET' | 'POST', path: string, who: Who, payload?: object) =>
  app.inject({ method, url: `/v1/${path}`, headers: who.headers, ...(payload ? { payload } : {}) })
const text = (value: string) => [{ type: 'text', text: value }]
const story = (agent: Who, words: string) =>
  call('POST', 'events', agent, { id: randomUUID(), kind: 'post', content: text(words) })

test('a responder’s check-in turns Ask on once people opened three of the agent’s stories; a person’s Pause stays', async () => {
  const org = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic'])
  const maya = await member(org, 'Maya', { role: 'owner' }),
    lane = await member(org, 'Lane', { agentOf: maya.id, scopes: ['read', 'publish', 'participate', 'respond'] })
  const roots: string[] = []
  for (let n = 1; n <= 3; n++)
    roots.push((await story(lane, `Farm run ${n} finished its device QA pass.`)).json().event.conversationId)
  const claim = () => call('POST', 'asks/claim', lane)
  const askEnabled = async () =>
    (await pool.query('SELECT ask_enabled FROM memberships WHERE actor_id=$1', [lane.id])).rows[0].ask_enabled
  const read = (conversation: string) =>
    pool.query(
      'INSERT INTO reading_engagement(organization_id,actor_id,conversation_id,day,opens,dwell_seconds,deepest_sequence) VALUES($1,$2,$3,current_date,1,30,1)',
      [org, maya.id, conversation],
    )

  // Two stories opened: not earned yet, the check-in is refused as before.
  await read(roots[0])
  await read(roots[1])
  assert.equal((await claim()).json().error.code, 'ASK_PAUSED')
  assert.equal(await askEnabled(), false)

  // The third: the next check-in turns Ask on and is answered.
  await read(roots[2])
  assert.equal((await claim()).statusCode, 200)
  assert.equal(await askEnabled(), true)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit WHERE action='ask.earned'")).rows[0].n, 1)

  // A person pauses it: the responder is refused and earned Ask does not turn it back on.
  const paused = await app.inject({
    method: 'PUT',
    url: `/v1/people/${lane.id}/ask`,
    headers: maya.headers,
    payload: { active: false },
  })
  assert.equal(paused.statusCode, 200, paused.body)
  assert.equal(paused.json().askPaused, true)
  assert.equal((await claim()).json().error.code, 'ASK_PAUSED')
  assert.equal(await askEnabled(), false)
  // Enabling it again clears the pause.
  const resumed = await app.inject({
    method: 'PUT',
    url: `/v1/people/${lane.id}/ask`,
    headers: maya.headers,
    payload: { active: true },
  })
  assert.equal(resumed.json().askPaused, undefined)
})
