import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Today } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import { projectNames, projectOf } from '@opentimeline/events/service'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

test('a project is a short title lead that recurs; anything else stays with its space', () => {
  const story = (title: string, ...topics: string[]) => ({ title, topics })
  const recent = [
    story('Harbor: first playable build'),
    story('Harbor Android: store listing rejected', 'release'),
    story('Tide tables for the new level', 'harbor'),
    story('Lantern: one prototype'),
    story('Games: weekly notes'),
    story('Games: art review'),
    story('Games: build farm'),
    story('what we learned: a long sentence about nothing in particular'),
  ]
  const names = projectNames(recent, ['Games'])
  assert.deepEqual([...names], [['harbor', 'Harbor']], 'three stories name Harbor; Lantern is one, Games is a space')
  assert.equal(projectOf(story('Harbor Android: store listing rejected'), names), 'harbor')
  assert.equal(projectOf(story('Tide tables', 'Harbor'), names), 'harbor')
  assert.equal(projectOf(story('Notes after the harbor demo'), names), 'harbor')
  assert.equal(projectOf(story('Lantern: one prototype'), names), undefined)
})

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `today_${randomUUID().replaceAll('-', '')}`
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
async function identity(org = randomUUID()) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
    org,
    org,
    'Today test',
  ])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, `Synthetic ${id.slice(0, 4)}`, 'human'])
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
const body = 'Enough synthetic words here to pass the length floor for a text-only story.'
async function publish(who: Identity, payload: Record<string, unknown>) {
  const id = randomUUID()
  const response = await app.inject({
    url: '/v1/events',
    method: 'POST',
    headers: who.headers,
    payload: { id, kind: 'post', content: [{ type: 'text', text: body }], ...payload },
  })
  assert.equal(response.statusCode, 201, response.body)
  return id
}
const today = async (who: Identity) => (await app.inject({ url: '/v1/today', headers: who.headers })).json<Today>()

test('Today lists what others added since the reader last read, grouped, and never a private space', async () => {
  const reader = await identity(),
    author = await identity(reader.org)
  assert.equal((await app.inject({ url: '/v1/today' })).statusCode, 401)
  assert.deepEqual(await today(reader), { days: 7, stories: 0, updates: 0, minutes: 0, groups: [] })

  const space = randomUUID(),
    vault = randomUUID()
  await pool.query("INSERT INTO spaces(organization_id,id,slug,name) VALUES($1,$2,'games','Games')", [
    reader.org,
    space,
  ])
  await pool.query(
    "INSERT INTO spaces(organization_id,id,slug,name,visibility) VALUES($1,$2,'vault','Vault','private')",
    [reader.org, vault],
  )
  for (const actor of [reader.id, author.id])
    await pool.query('INSERT INTO space_members(organization_id,space_id,actor_id) VALUES($1,$2,$3)', [
      reader.org,
      vault,
      actor,
    ])
  // Three Harbor stories make Harbor a project; one other story stays with its space; one is private.
  const harbor = await publish(author, { space: 'games', presentation: { title: 'Harbor: first playable build' } })
  await publish(author, { space: 'games', presentation: { title: 'Harbor: store listing' } })
  await publish(author, { space: 'games', presentation: { title: 'Harbor Android: crash on resume' } })
  await publish(author, { space: 'games', presentation: { title: 'Art review notes' } })
  await publish(author, { space: 'vault', presentation: { title: 'Harbor: private budget' } })
  await publish(reader, { presentation: { title: 'Harbor: my own post' } })
  await publish(author, { kind: 'reply', parentId: harbor, mentions: [reader.id] })

  const first = await today(reader)
  assert.equal(first.stories, 4, 'own posts and private spaces are left out')
  assert.deepEqual(
    first.groups.map((g) => [g.name, g.stories.length]),
    [
      ['Harbor', 3],
      ['Games', 1],
    ],
  )
  const story = first.groups[0].stories.find((s) => s.conversationId === harbor)
  assert.ok(story)
  assert.equal(story.updates, 2)
  assert.equal(story.opened, false)
  assert.equal(story.needsYou, 'mention')
  assert.equal(story.changes[0].author.id, author.id)
  assert.equal(story.changes[0].summary, body)

  // Reading the story to its end takes it off Today; a later reply brings back only that reply.
  const latest = (await pool.query('SELECT max(sequence)::text AS s FROM events WHERE conversation_id=$1', [harbor]))
    .rows[0].s
  const read = await app.inject({
    url: `/v1/events/${harbor}/reading`,
    method: 'POST',
    headers: reader.headers,
    payload: { opened: true, dwellSeconds: 30, deepestSequence: latest },
  })
  assert.equal(read.statusCode, 200, read.body)
  assert.equal((await today(reader)).stories, 3)
  await publish(author, { kind: 'reply', parentId: harbor })
  const again = (await today(reader)).groups.flatMap((g) => g.stories).find((s) => s.conversationId === harbor)
  assert.deepEqual([again?.updates, again?.opened, again?.needsYou], [1, true, undefined])
  // Another reader's reading changes nothing here, and a foreign organization sees none of it.
  assert.equal((await today(await identity())).stories, 0)
})
