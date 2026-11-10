import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
const schema = `test_profiles_${randomUUID().replaceAll('-', '')}`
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
async function organization() {
  const id = randomUUID()
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [id, id, 'Synthetic'])
  return id
}
async function member(org: string, name: string, options: { agentOf?: string; scopes?: string[] } = {}) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, name, options.agentOf ? 'agent' : 'human'])
  await pool.query(
    'INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,$3,$4,$5)',
    [
      org,
      id,
      'member',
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
const call = (method: 'GET' | 'POST' | 'PUT', path: string, who: Who, payload?: object) =>
  app.inject({ method, url: `/v1/${path}`, headers: who.headers, ...(payload ? { payload } : {}) })
const bio = (who: Who, value: string) => call('PUT', 'me/profile', who, { bio: value })
const peopleOf = async (who: Who) => (await call('GET', 'people', who)).json() as { id: string; bio?: string | null }[]

test('a person sets, collapses and clears a one-line bio; agents and over-long bios are refused', async () => {
  const org = await organization(),
    maya = await member(org, 'Maya'),
    scout = await member(org, 'Scout', { agentOf: maya.id, scopes: ['read', 'participate'] })

  const set = await bio(maya, '  Builds the   release\ntrain.  ')
  assert.equal(set.statusCode, 200, set.body)
  assert.equal(set.json().bio, 'Builds the release train.')
  assert.equal((await peopleOf(scout)).find((p) => p.id === maya.id)?.bio, 'Builds the release train.')

  const long = await bio(maya, 'x'.repeat(161))
  assert.equal(long.statusCode, 400)
  assert.equal(long.json().error.code, 'INVALID_INPUT')

  const agent = await bio(scout, 'I am an agent.')
  assert.equal(agent.statusCode, 403)
  assert.equal(agent.json().error.code, 'INVALID_IDENTITY')
  assert.equal((await peopleOf(maya)).find((p) => p.id === scout.id)?.bio, undefined, 'agents have no bio')

  const cleared = await bio(maya, '   ')
  assert.equal(cleared.statusCode, 200)
  assert.equal(cleared.json().bio, null)
})

test('a bio is written only on the caller own membership and needs participation scope', async () => {
  const one = await organization(),
    two = await organization(),
    maya = await member(one, 'Maya'),
    reader = await member(one, 'Reader', { scopes: ['read'] }),
    other = await member(two, 'Other')
  // The same actor in a second organization keeps a separate bio.
  await pool.query("INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,'member')", [two, maya.id])
  assert.equal((await bio(maya, 'Release lead in one.')).statusCode, 200)
  const elsewhere = await pool.query('SELECT bio FROM memberships WHERE organization_id=$1 AND actor_id=$2', [
    two,
    maya.id,
  ])
  assert.equal(elsewhere.rows[0].bio, null)
  assert.ok(!(await peopleOf(other)).some((p) => p.id === maya.id && p.bio))
  const scoped = await bio(reader, 'Only reading.')
  assert.equal(scoped.statusCode, 403)
  assert.equal(scoped.json().error.code, 'CREDENTIAL_SCOPE')
})

test('search by author alone lists that author newest first and respects kind', async () => {
  const org = await organization(),
    maya = await member(org, 'Maya'),
    lee = await member(org, 'Lee'),
    stranger = await member(await organization(), 'Stranger')
  const publish = async (who: Who, kind: 'post' | 'question' | 'reply', text: string, parentId?: string) => {
    const r = await call('POST', 'events', who, {
      id: randomUUID(),
      kind,
      content: [{ type: 'text', text }],
      ...(parentId ? { parentId } : {}),
    })
    assert.equal(r.statusCode, 201, r.body)
    return r.json().event.id as string
  }
  const post = await publish(maya, 'post', 'The nightly build is green again.'),
    question = await publish(maya, 'question', 'Who owns the release checklist?'),
    leePost = await publish(lee, 'post', 'Rockets onboarding notes are ready.'),
    reply = await publish(maya, 'reply', 'Thanks, reading them now.', leePost)

  const all = await call('GET', `search?authorId=${maya.id}`, lee)
  assert.equal(all.statusCode, 200, all.body)
  assert.deepEqual(
    all.json().items.map((e: { id: string }) => e.id),
    [reply, question, post],
  )
  const questions = await call('GET', `search?authorId=${maya.id}&kind=question&order=newest`, lee)
  assert.deepEqual(
    questions.json().items.map((e: { id: string }) => e.id),
    [question],
  )
  // Another organization sees nothing of this author, and an empty query is still refused.
  assert.deepEqual((await call('GET', `search?authorId=${maya.id}`, stranger)).json().items, [])
  assert.equal((await call('GET', 'search?kind=post', lee)).statusCode, 400)
})
