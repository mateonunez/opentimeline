import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Following, FollowingItem, InboxStatus, Preferences } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { digestSlots } from '../packages/events/src/digest.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `digest_${randomUUID().replaceAll('-', '')}`,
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
const row = (items: FollowingItem[], id: string) => items.find((item) => item.conversationId === id)
const quiet = { notifications: 'participating', mutedActors: [], mutedTopics: [] }

test('the digest preference needs a real IANA zone and survives clients that do not send it', async () => {
  const reader = await identity('Reader')
  await call(reader, 'preferences', 'PUT', { ...quiet, notificationDelivery: 'digest' }, 400)
  await call(reader, 'preferences', 'PUT', { ...quiet, notificationDelivery: 'digest', timeZone: 'Mars/Olympus' }, 400)
  await call(reader, 'preferences', 'PUT', { ...quiet, notificationDelivery: 'digest', timeZone: '+01:00' }, 400)
  await call(reader, 'preferences', 'PUT', { ...quiet, notificationDelivery: 'digest', timeZone: 'Europe/Rome' })
  const kept: Preferences = await call(reader, 'preferences', 'PUT', { ...quiet, notifications: 'mentions' })
  assert.equal(kept.notificationDelivery, 'digest', 'An older client keeps the stored delivery')
  assert.equal(kept.timeZone, 'Europe/Rome')
  assert.equal(kept.notifications, 'mentions')
})

test('in digest mode the bell holds what moved until the slot and delivers what is addressed to you at once', async () => {
  const reader = await identity('Reader', 'owner'),
    peer = await identity('Peer', 'member', reader.org)
  const mine = await publish(reader, { presentation: { title: 'My story' } }),
    followed = await publish(peer, { presentation: { title: 'Followed story' } }),
    earlier = await publish(peer, { presentation: { title: 'Earlier story' } })
  await call(reader, `events/${followed.id}/conversation`, 'PUT', { subscribed: true })
  await call(reader, `events/${earlier.id}/conversation`, 'PUT', { subscribed: true })
  const before = await publish(peer, { kind: 'reply', parentId: earlier.id })
  await publish(peer, { kind: 'reply', parentId: followed.id })
  await publish(peer, { kind: 'reply', parentId: followed.id })
  await publish(peer, { kind: 'reply', parentId: mine.id })
  const mention = await publish(peer, { mentions: [reader.id] })
  // The earlier reply arrived an hour before the last slot, so that slot delivered it.
  const slots = digestSlots('UTC', new Date())
  await pool.query("UPDATE notifications SET created_at=$1::timestamptz - interval '1 hour' WHERE event_id=$2", [
    slots.last,
    before.id,
  ])

  const immediate: InboxStatus = await call(reader, 'inbox/status')
  assert.deepEqual(immediate, { unread: 5, capped: false }, 'Choosing the digest needs its preview')
  await call(reader, 'feature-previews', 'PUT', { key: 'digest', enabled: true })
  assert.deepEqual(await call(reader, 'inbox/status'), immediate, 'The preview alone changes nothing')
  await call(reader, 'preferences', 'PUT', { ...quiet, notificationDelivery: 'digest', timeZone: 'UTC' })

  const status: InboxStatus = await call(reader, 'inbox/status')
  assert.equal(status.unread, 3, 'The mention, the reply to you and the delivered reply')
  assert.equal(status.waiting, 2)
  assert.equal(status.nextDelivery, slots.next.toISOString())
  assert.equal(status.timeZone, 'UTC')

  const list: Following = await call(reader, 'following')
  assert.deepEqual(
    list.items.map((item) => item.conversationId).sort(),
    [mention.id, mine.id, earlier.id].sort(),
    'Only delivered stories are listed',
  )
  assert.equal(list.unread, 3)
  assert.equal(row(list.items, mine.id)?.why, 'reply')
  assert.ok(list.digest)
  assert.equal(list.digest.lastDelivery, slots.last.toISOString())
  assert.equal(list.digest.previousDelivery, slots.previous.toISOString())
  assert.equal(list.digest.delivered, 1, 'One story moved between the two latest slots')
  assert.equal(list.digest.waiting.stories, 1)
  const waiting = row(list.digest.waiting.items, followed.id)
  assert.equal(waiting?.unread, 2)
  assert.equal(waiting?.title, 'Followed story')

  // Mark all read reads what was delivered; what waits stays unread until its slot.
  const newest = (await call(reader, 'inbox')).items[0]
  await call(reader, 'inbox/read', 'PUT', { through: newest.sequence })
  assert.deepEqual(
    { unread: (await call(reader, 'inbox/status')).unread, waiting: (await call(reader, 'inbox/status')).waiting },
    { unread: 0, waiting: 2 },
  )
  // Reading the story itself reads its notifications, waiting or not.
  await call(reader, `events/${followed.id}/conversation`, 'PUT', { readSequence: waiting?.latest.sequence })
  assert.equal((await call(reader, 'inbox/status')).waiting, 0)

  await publish(peer, { kind: 'reply', parentId: followed.id })
  await call(reader, 'feature-previews', 'PUT', { key: 'digest', enabled: false })
  const off: InboxStatus = await call(reader, 'inbox/status')
  assert.deepEqual(off, { unread: 1, capped: false }, 'Turning the preview off delivers everything at once')
  assert.equal((await call(reader, 'following')).digest, undefined)
  assert.equal((await call(reader, 'preferences')).notificationDelivery, 'digest', 'The choice is kept')
})
