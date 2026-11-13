import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `searches_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
const app = await buildApp(pool)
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
async function identity(org = randomUUID(), kind: 'human' | 'agent' = 'human') {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
    org,
    org,
    'Search test',
  ])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, `Synthetic ${kind}`, kind])
  await pool.query('INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,$3)', [org, id, 'member'])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, headers: { authorization: `Bearer ${token}` } }
}
type Identity = Awaited<ReturnType<typeof identity>>
const search = (who: Identity, query: string) => app.inject({ url: `/v1/search?${query}`, headers: who.headers })
const recent = async (who: Identity) =>
  (await app.inject({ url: '/v1/reading/searches', headers: who.headers }))
    .json<{ items: { query: string }[] }>()
    .items.map((item) => item.query)

test("a person's own search words are kept for them alone, within bounds, and reading off forgets them", async () => {
  const person = await identity(),
    colleague = await identity(person.org),
    agent = await identity(person.org, 'agent')
  assert.equal((await app.inject({ url: '/v1/reading/searches' })).statusCode, 401)

  assert.equal((await search(person, 'q=Atlas%20export')).statusCode, 200)
  assert.equal((await search(person, 'q=checkout')).statusCode, 200)
  // The same words again move to the front instead of repeating; a continued page records nothing new.
  await search(person, 'q=atlas%20export&order=relevance')
  assert.deepEqual(await recent(person), ['atlas export', 'checkout'])

  // Never an agent's searches, a search inside one story, or one scoped to a private space.
  await search(agent, 'q=agent%20words')
  assert.deepEqual(await recent(agent), [])
  const space = randomUUID(),
    story = randomUUID()
  await pool.query(
    "INSERT INTO spaces(organization_id,id,slug,name,visibility) VALUES($1,$2,'vault','Vault','private')",
    [person.org, space],
  )
  await pool.query('INSERT INTO space_members(organization_id,space_id,actor_id) VALUES($1,$2,$3)', [
    person.org,
    space,
    person.id,
  ])
  assert.equal((await search(person, 'q=secret%20plan&space=vault')).statusCode, 200)
  const published = await app.inject({
    url: '/v1/events',
    method: 'POST',
    headers: person.headers,
    payload: { id: story, kind: 'post', content: [{ type: 'text', text: 'Quarterly notes for the synthetic team' }] },
  })
  assert.equal(published.statusCode, 201, published.body)
  assert.equal((await search(person, `q=notes&conversationId=${story}`)).statusCode, 200)
  assert.deepEqual(await recent(person), ['atlas export', 'checkout'])

  // Private to the reader: a colleague in the same organization sees and clears only their own.
  await search(colleague, 'q=roadmap')
  assert.deepEqual(await recent(colleague), ['roadmap'])
  assert.deepEqual(
    (await app.inject({ url: '/v1/reading/searches', method: 'DELETE', headers: colleague.headers })).json(),
    { cleared: 1 },
  )
  assert.deepEqual(await recent(colleague), [])
  assert.deepEqual(await recent(person), ['atlas export', 'checkout'])

  // Older than the window: not returned, and removed by the reader's next search.
  await pool.query(
    "UPDATE reader_searches SET searched_at=now()-interval '8 days' WHERE actor_id=$1 AND query='checkout'",
    [person.id],
  )
  assert.deepEqual(await recent(person), ['atlas export'])
  await search(person, 'q=fresh')
  assert.equal((await pool.query('SELECT 1 FROM reader_searches WHERE actor_id=$1', [person.id])).rowCount, 2)

  // Reading off deletes what was kept and stores nothing afterwards.
  const prefs = await app.inject({ url: '/v1/preferences', headers: person.headers })
  await app.inject({
    url: '/v1/preferences',
    method: 'PUT',
    headers: person.headers,
    payload: { ...prefs.json<object>(), readingSignals: false },
  })
  assert.equal((await pool.query('SELECT 1 FROM reader_searches WHERE actor_id=$1', [person.id])).rowCount, 0)
  await search(person, 'q=after%20off')
  assert.deepEqual(await recent(person), [])
})
