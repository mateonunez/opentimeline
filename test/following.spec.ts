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
async function call(
  who: Who,
  path: string,
  method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE' = 'GET',
  payload?: object,
  status = 200,
) {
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

test('following a reply isolates descendants, freezes pagination and marks only its own observed window', async () => {
  const owner = await identity('Reader', 'owner')
  const peer = await identity('Peer', 'member', owner.org)
  const outside = await identity('Outside')
  const root = await publish(peer)
  const reply = async (parentId: string) => publish(peer, { kind: 'reply', parentId })
  const anchor = await reply(root.id)
  const first = await reply(anchor.id)
  const sibling = await reply(root.id)
  const nested = await reply(first.id)
  const path = `events/${anchor.id}`
  const changes = `${path}/changes?scope=branch`
  await call(owner, `events/${root.id}/conversation`, 'PUT', { subscribed: true })
  assert.deepEqual(await call(owner, `${path}/branch`), {
    branchId: anchor.id,
    subscribed: false,
    readSequence: anchor.sequence,
  })
  const enroll = () => call(owner, `${path}/branch`, 'PUT', { subscribed: true })
  await Promise.all([enroll(), enroll()])
  assert.equal((await call(peer, `${path}/branch`)).subscribed, false)
  assert.equal((await call(owner, 'following')).branches[0].unread, 2)
  assert.equal((await call(owner, 'inbox/status')).branchUnread, 2)
  assert.equal(
    (await call(owner, `${changes}&since=${sibling.sequence}`, 'GET', undefined, 400)).error.code,
    'INVALID_CURSOR',
  )
  await call(owner, `events/${root.id}/changes?scope=branch`, 'GET', undefined, 400)
  await call(outside, changes, 'GET', undefined, 404)
  await call(outside, `${path}/branch`, 'PUT', { subscribed: true }, 404)

  const page = await call(owner, `${changes}&limit=1`)
  assert.equal(page.root.id, anchor.id)
  assert.equal(page.branchId, anchor.id)
  assert.equal(page.since, anchor.sequence)
  assert.equal(page.snapshot, nested.sequence)
  assert.deepEqual(
    page.items.map(({ id }: { id: string }) => id),
    [first.id],
  )
  const arrived = await reply(first.id)
  await reply(sibling.id)
  const corrected = await publish(peer, {
    supersedesId: root.id,
    correctionReason: 'The label was corrected.',
  })
  const continuation = await call(
    owner,
    `${changes}&since=${page.since}&snapshot=${page.snapshot}&cursor=${page.nextCursor}`,
  )
  assert.deepEqual(
    continuation.items.map(({ id }: { id: string }) => id),
    [nested.id],
  )
  assert.deepEqual(
    continuation.context.map(({ id }: { id: string }) => id),
    [first.id],
  )
  assert.equal(continuation.nextCursor, null)
  assert.equal(continuation.storyRootId, corrected.id)
  assert.equal((await call(owner, 'following')).branches[0].unread, 3)
  await call(owner, `${path}/branch`, 'PUT', { readSequence: sibling.sequence }, 400)
  await call(owner, `${path}/branch`, 'PUT', { readSequence: nested.sequence })
  await call(owner, `${path}/branch`, 'PUT', { readSequence: first.sequence })
  const list = await call(owner, 'following')
  assert.equal(list.branches[0].readSequence, nested.sequence)
  assert.equal(list.branches[0].unread, 1)
  assert.equal(list.branches[0].latest.eventId, arrived.id)
  assert.equal(row(list, root.id).unread, 3, 'Branch reads preserve all story notifications, including its correction')
  assert.equal((await call(owner, changes)).items[0].id, arrived.id)
  assert.equal((await call(peer, `${changes}&since=${anchor.sequence}`)).items.length, 3)
  await call(owner, `${path}/branch`, 'PUT', { subscribed: false })
  assert.equal((await call(owner, 'following')).branches, undefined)
})

test('private branches remain explicit reads and stay out of global Following', async () => {
  const owner = await identity('Private reader', 'owner')
  const peer = await identity('Private outsider', 'member', owner.org)
  await call(owner, 'spaces', 'POST', { name: 'Private work', slug: 'private-work', visibility: 'private' }, 201)
  const story = await publish(owner, { space: 'private-work' })
  const anchor = await publish(owner, { kind: 'reply', parentId: story.id })
  const update = await publish(owner, { kind: 'reply', parentId: anchor.id })
  const path = `events/${anchor.id}`
  assert.equal((await call(owner, `${path}/changes?scope=branch`)).items[0].id, update.id)
  await call(peer, `${path}/changes?scope=branch`, 'GET', undefined, 404)
  await call(owner, `${path}/branch`, 'PUT', { subscribed: true }, 409)
  assert.equal((await call(owner, 'following')).branches, undefined)
})

test('deletion and privacy changes free unavailable branch slots without changing an accessible follow', async () => {
  const owner = await identity('Space owner', 'owner')
  const reader = await identity('Branch reader', 'member', owner.org)
  const space = await call(owner, 'spaces', 'POST', { name: 'Branch space', slug: 'branch-space' }, 201)
  const privateLater = await publish(owner, { space: space.slug })
  const publicStory = await publish(owner)
  const replyTo = (parentId: string) => publish(owner, { kind: 'reply', parentId })
  const toBeHidden = await replyTo(privateLater.id)
  const toBeDeleted = await replyTo(publicStory.id)
  const toBeReplaced = await replyTo(publicStory.id)
  const replacement = await replyTo(publicStory.id)
  const extra = await replyTo(publicStory.id)
  const follow = (event: { id: string }, status = 200) =>
    call(reader, `events/${event.id}/branch`, 'PUT', { subscribed: true }, status)

  const kept = []
  for (let i = 0; i < 30; i++) {
    const branch = await publish(owner, {
      kind: 'reply',
      parentId: publicStory.id,
      topics: i === 0 ? ['old-branch'] : [],
    })
    kept.push(branch.id)
    await follow(branch)
  }
  await follow(toBeHidden)
  await follow(toBeDeleted)
  assert.equal((await follow(toBeReplaced, 409)).error.code, 'BRANCH_FOLLOW_LIMIT')
  await call(owner, `spaces/${space.id}`, 'PATCH', { visibility: 'private' })
  await call(reader, `events/${toBeHidden.id}/branch`, 'GET', undefined, 404)
  await follow(toBeReplaced)
  await call(owner, `events/${toBeDeleted.id}`, 'DELETE')
  assert.equal((await call(reader, `events/${toBeDeleted.id}/branch`)).subscribed, false)
  await follow(replacement)

  await call(owner, `spaces/${space.id}`, 'PATCH', { visibility: 'open' })
  assert.equal((await call(reader, `events/${toBeHidden.id}/branch`)).subscribed, false)
  const list: Following = await call(reader, 'following')
  assert.deepEqual(
    new Set(list.branches?.map((row) => row.branchId)),
    new Set([...kept, toBeReplaced.id, replacement.id]),
  )

  await call(reader, 'preferences', 'PUT', {
    notifications: 'participating',
    mutedActors: [],
    mutedTopics: ['old-branch'],
  })
  assert.equal((await follow(extra, 409)).error.code, 'BRANCH_REPLACEMENT_AVAILABLE')
  assert.equal((await call(reader, `events/${kept[0]}/branch`)).subscribed, true)
  await call(reader, `events/${extra.id}/branch`, 'PUT', { subscribed: true, replaceHidden: true })
  assert.equal((await call(reader, `events/${kept[0]}/branch`)).subscribed, false)
  assert.equal((await call(reader, `events/${extra.id}/branch`)).subscribed, true)
})
