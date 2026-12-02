import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Following, FollowingItem } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `following_${randomUUID().replaceAll('-', '')}`,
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
async function identity(name: string, role = 'member', org: string = randomUUID()) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO organizations VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [org, org, 'Synthetic'])
  await pool.query("INSERT INTO actors VALUES($1,$2,'human')", [id, name])
  await pool.query('INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,$3)', [org, id, role])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, headers: { authorization: `Bearer ${token}` } }
}
type Who = Awaited<ReturnType<typeof identity>>
async function call(who: Who, path: string, method: 'GET' | 'PUT' | 'POST' = 'GET', payload?: object, status = 200) {
  const response = await app.inject({ url: `/v1/${path}`, method, headers: who.headers, payload })
  assert.equal(response.statusCode, status, response.body)
  return response.json()
}
const publish = async (who: Who, extra: object = {}) =>
  (
    await call(
      who,
      'events',
      'POST',
      { id: randomUUID(), kind: 'post', content: [{ type: 'text', text: 'A synthetic contribution.' }], ...extra },
      201,
    )
  ).event
const row = (list: Following, id: string) => list.items.find((item) => item.conversationId === id) as FollowingItem

test('Following groups what moved per story, says why, and reading the story clears its notifications', async () => {
  const owner = await identity('Owner', 'owner'),
    peer = await identity('Peer', 'member', owner.org),
    author = await identity('Author', 'member', owner.org),
    outside = await identity('Outside')
  const mine = await publish(owner, { presentation: { title: 'My story' } }),
    followed = await publish(peer, { presentation: { title: 'Followed story' } })
  await call(owner, `events/${followed.id}/conversation`, 'PUT', { subscribed: true })
  await publish(peer, { kind: 'reply', parentId: mine.id })
  await publish(author, { kind: 'reply', parentId: followed.id })
  const last = await publish(peer, { kind: 'reply', parentId: followed.id })
  const mention = await publish(peer, { mentions: [owner.id] })

  const list: Following = await call(owner, 'following')
  assert.deepEqual(
    list.items.map((item) => item.conversationId),
    [mention.id, followed.id, mine.id],
    'One row per story, newest first',
  )
  assert.equal(list.unread, 4)
  assert.equal(row(list, mention.id).why, 'mention')
  assert.equal(row(list, mine.id).why, 'reply', 'A reply to your own contribution is addressed to you')
  const story = row(list, followed.id)
  assert.equal(story.why, 'following', 'Replies in a followed story are not replies to you')
  assert.equal(story.title, 'Followed story')
  assert.equal(story.unread, 2)
  assert.deepEqual(story.contributors.sort(), ['Author', 'Peer'])
  assert.equal(story.subscribed, true)
  assert.equal(story.rootId, followed.id)
  assert.equal(story.latest.eventId, last.id)
  assert.deepEqual((await call(outside, 'following')).items, [])

  await call(owner, `events/${story.rootId}/changes`)
  assert.equal(row(await call(owner, 'following'), followed.id).unread, 2, 'opening updates keeps notifications')
  await call(owner, `events/${followed.id}/conversation`, 'PUT', { readSequence: story.latest.sequence })
  const after = await call(owner, 'following')
  assert.equal(row(after, followed.id).unread, 0)
  assert.equal(row(after, followed.id).why, 'following')
  assert.equal(after.unread, 2)
  assert.equal((await call(owner, 'inbox/status')).unread, 2, 'The bell and the story share one read state')
  // Clients that explicitly clear notifications through the row can leave the story's read position as it was.
  await call(owner, 'inbox/read', 'PUT', { through: row(after, mention.id).position, conversationId: mention.id })
  assert.equal(row(await call(owner, 'following'), mention.id).unread, 0)
  assert.equal((await call(owner, 'inbox/status')).unread, 1)
})

test('Following pages by story and rejects a malformed cursor', async () => {
  const owner = await identity('Owner', 'owner'),
    peer = await identity('Peer', 'member', owner.org)
  for (let i = 0; i < 21; i++) await publish(peer, { mentions: [owner.id] })
  const first: Following = await call(owner, 'following')
  assert.equal(first.items.length, 20)
  assert.ok(first.nextCursor)
  const second: Following = await call(owner, `following?cursor=${first.nextCursor}`)
  assert.equal(second.items.length, 1)
  assert.equal(second.nextCursor, null)
  assert.ok(!first.items.some((item) => item.conversationId === second.items[0].conversationId))
  await call(owner, 'following?cursor=abc', 'GET', undefined, 400)
})
