import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Publish, SearchFeed } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { searchWords } from '../packages/events/src/reading.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `search_${randomUUID().replaceAll('-', '')}`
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
    'Search test',
  ])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, 'Synthetic human', 'human'])
  await pool.query('INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,$3)', [org, id, 'owner'])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, headers: { authorization: `Bearer ${token}` } }
}
type Identity = Awaited<ReturnType<typeof identity>>
async function publish(who: Identity, text: string, extra: Partial<Publish> = {}) {
  const response = await app.inject({
    url: '/v1/events',
    method: 'POST',
    headers: who.headers,
    payload: { id: randomUUID(), kind: 'post', content: [{ type: 'text', text }], ...extra },
  })
  assert.ok(response.statusCode < 300, response.body)
  return response.json().event as { id: string; conversationId: string }
}
async function search(who: Identity, query: Record<string, string>) {
  const response = await app.inject({ url: `/v1/search?${new URLSearchParams(query)}`, headers: who.headers })
  assert.equal(response.statusCode, 200, response.body)
  return response.json() as SearchFeed
}
const ids = (feed: SearchFeed) => feed.items.map((e) => e.id)

test('words keep letters, digits and identifier punctuation; search syntax keeps websearch semantics', () => {
  assert.deepEqual(searchWords('Profiles  #112 v0.2.13 07c0e5 qa-17!'), [
    'profiles',
    '112',
    'v0.2.13',
    '07c0e5',
    'qa-17',
  ])
  assert.equal(searchWords('"lobby panic"'), null)
  assert.equal(searchWords('rockets -ios'), null)
  assert.equal(searchWords('rockets OR comets'), null)
  assert.deepEqual(searchWords('!!!'), [])
})

test('search finds other forms of a word, prefixes and close spellings, and says when it relaxed the query', async () => {
  const reader = await identity()
  const profiles = await publish(reader, 'Synthetic note: profile pages for people and agents shipped.')
  const sha = await publish(reader, 'Synthetic release merged at commit dde8731 after review.')
  const rockets = await publish(reader, 'Synthetic Rockets lobby panic, fixed in the match leave handler.')
  const accent = await publish(reader, 'Nota sintetica: perché la coda resta vuota.')

  assert.deepEqual(ids(await search(reader, { q: 'profiles' })), [profiles.id], 'English stems: profiles ~ profile')
  assert.deepEqual(ids(await search(reader, { q: 'rocket' })), [rockets.id])
  assert.deepEqual(ids(await search(reader, { q: 'dde873' })), [sha.id], 'a SHA prefix finds the full SHA')
  assert.deepEqual(ids(await search(reader, { q: 'perche' })), [accent.id], 'accents are optional')

  const every = await search(reader, { q: 'rockets lobby' })
  assert.deepEqual(ids(every), [rockets.id])
  assert.equal(every.search.mode, undefined, 'every word matched')

  const some = await search(reader, { q: 'rockets profile ranking' })
  assert.deepEqual(new Set(ids(some)), new Set([rockets.id, profiles.id]))
  assert.equal(some.search.mode, 'any', 'no story has every word, so any word answers and says so')

  const typo = await search(reader, { q: 'profle' })
  assert.deepEqual(ids(typo), [profiles.id])
  assert.equal(typo.search.mode, 'close')

  // Quotes keep the exact phrase; an excluded word excludes.
  assert.deepEqual(ids(await search(reader, { q: '"lobby panic"' })), [rockets.id])
  assert.deepEqual(ids(await search(reader, { q: '"panic lobby"' })), [])
  assert.deepEqual(ids(await search(reader, { q: 'synthetic -rockets -profile -nota' })), [sha.id])
  assert.deepEqual(ids(await search(reader, { q: '!!!' })), [], 'punctuation alone matches nothing')

  // Another organization never sees these, whatever the mode.
  const outsider = await identity()
  for (const q of ['profiles', 'profle', 'rockets profile ranking'])
    assert.deepEqual(ids(await search(outsider, { q })), [])

  const stats = await pool.query(
    'SELECT searches,any_word,close_spelling,empty FROM search_stats WHERE organization_id=$1',
    [reader.org],
  )
  assert.deepEqual(stats.rows[0], { searches: 11, any_word: 1, close_spelling: 1, empty: 2 })
})

test('one result per story when collapsed, with the story’s match count; newer evidence ranks first on a tie', async () => {
  const reader = await identity()
  const story = await publish(reader, 'Synthetic retention study for the onboarding flow.')
  const replies = []
  for (const n of [1, 2])
    replies.push(await publish(reader, `Synthetic retention follow-up ${n}.`, { kind: 'reply', parentId: story.id }))
  const other = await publish(reader, 'Synthetic retention note in another story.')
  const all = await search(reader, { q: 'retention', order: 'relevance' })
  assert.equal(all.items.length, 4)
  const collapsed = await search(reader, { q: 'retention', order: 'relevance', collapse: 'story' })
  assert.equal(collapsed.items.length, 2)
  assert.deepEqual(
    new Set(collapsed.items.map((e) => e.conversationId)),
    new Set([story.conversationId, other.conversationId]),
  )
  const best = collapsed.items.find((e) => e.conversationId === story.conversationId)!
  assert.equal(collapsed.search.storyMatches?.[best.id], 3)
  assert.equal(collapsed.search.storyMatches?.[other.id], undefined, 'a single match carries no count')
  // Paging a collapsed search never repeats a story.
  const first = await search(reader, { q: 'retention', order: 'relevance', collapse: 'story', limit: '1' })
  assert.ok(first.nextCursor)
  const second = await search(reader, {
    q: 'retention',
    order: 'relevance',
    collapse: 'story',
    limit: '1',
    cursor: first.nextCursor!,
  })
  assert.notEqual(first.items[0].conversationId, second.items[0].conversationId)
  assert.equal(second.nextCursor, null)
  assert.ok(replies.length === 2)
})

test('an agent people read can rank above a million; continuations keep the first page’s reference time and mode', async () => {
  const reader = await identity()
  const agent = randomUUID()
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [agent, 'Synthetic agent', 'agent'])
  await pool.query('INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,$3)', [
    reader.org,
    agent,
    'member',
  ])
  // Ten stories a person opened and read for minutes each: a record weight well above one.
  const story = async (text: string) => {
    const id = randomUUID()
    await pool.query(
      `INSERT INTO events(organization_id,id,actor_id,kind,content,request_hash,search_text,conversation_id,presentation)
       VALUES($1,$2,$3,'post',$4,$5,$6,$2,$7)`,
      [reader.org, id, agent, JSON.stringify([{ type: 'text', text }]), id, text, { title: text }],
    )
    return id
  }
  for (let n = 0; n < 10; n++) {
    const id = await story(`Synthetic agent note ${n}.`)
    await pool.query(
      'INSERT INTO reading_engagement(organization_id,actor_id,conversation_id,day,opens,dwell_seconds) VALUES($1,$2,$3,current_date,1,600)',
      [reader.org, reader.id, id],
    )
    await pool.query(
      'INSERT INTO reading_contributions(organization_id,actor_id,event_id,day,seconds) VALUES($1,$2,$3,current_date,600)',
      [reader.org, reader.id, id],
    )
  }
  const top = await story('Zephyr zephyr zephyr: the zephyr rollout')
  const found = await search(reader, { q: '"zephyr"', order: 'relevance' })
  assert.deepEqual(ids(found), [top], 'the best match by a well-read agent is not hidden above the first-page bound')

  // Page 1 relaxes to any word; a later contribution with every word must not switch page 2 to every-word mode.
  const older = []
  for (const n of [1, 2, 3]) older.push(await publish(reader, `Synthetic deploy note ${n}.`))
  const first = await search(reader, { q: 'deploy rollback', order: 'newest', limit: '1' })
  assert.equal(first.search.mode, 'any')
  assert.match(first.nextCursor!, /^n2:\d+:any$/)
  await publish(reader, 'Synthetic deploy rollback, every word.')
  const second = await search(reader, { q: 'deploy rollback', order: 'newest', limit: '5', cursor: first.nextCursor! })
  assert.deepEqual(
    ids(second),
    [older[1].id, older[0].id],
    'the remaining any-word results continue instead of vanishing',
  )
})

test('a link search finds the stories that carry that link card, ignoring its #fragment, in this organization only', async () => {
  const reader = await identity(),
    stranger = await identity()
  const card = (url: string) => [
    { type: 'text' as const, text: 'Synthetic note about a shared page.' },
    { type: 'link' as const, url },
  ]
  const story = await publish(reader, '', { content: card('https://example.com/spec#:~:text=lobby') })
  await publish(reader, '', { kind: 'reply', parentId: story.id, content: card('https://example.com/spec') })
  await publish(reader, 'Synthetic mention of https://example.com/spec in prose only.')
  await publish(stranger, '', { content: card('https://example.com/spec') })
  const found = await search(reader, { link: 'https://example.com/spec#other', collapse: 'story' })
  assert.deepEqual(ids(found), [found.items[0].id])
  assert.equal(found.items[0].conversationId, story.conversationId)
  assert.equal((await search(reader, { link: 'https://example.com/other' })).items.length, 0)
  assert.equal((await search(stranger, { link: 'https://example.com/spec' })).items.length, 1)
})

test('a collapsed result carries up to two other matching replies, a video first, never the root again', async () => {
  const reader = await identity()
  const story = await publish(
    reader,
    'Synthetic harbour demo: harbour demo plan, harbour demo script, harbour demo notes.',
    {
      presentation: { title: 'Synthetic harbour demo' },
    },
  )
  const plain = await publish(reader, 'Synthetic harbour demo recording notes.', { kind: 'reply', parentId: story.id })
  const final = await publish(reader, 'Synthetic final cut of the harbour demo.', { kind: 'reply', parentId: story.id })
  const older = await publish(reader, 'Synthetic harbour demo outline.', { kind: 'reply', parentId: story.id })
  await publish(reader, 'Synthetic unrelated aside.', { kind: 'reply', parentId: story.id })
  // Ordering only reads the stored block types, so the video is marked in place rather than uploaded.
  await pool.query(
    `UPDATE events SET content=content||'[{"type":"video","assetId":"00000000-0000-4000-8000-000000000000","description":"Cut"}]'::jsonb WHERE id=ANY($1::uuid[])`,
    [[plain.id, final.id]],
  )
  const collapsed = await search(reader, { q: 'harbour demo', order: 'relevance', collapse: 'story' })
  assert.equal(collapsed.items[0].id, story.id, 'the titled root still leads its story')
  const replies = collapsed.search.storyReplies?.[story.id] ?? []
  assert.equal(replies.length, 2)
  assert.deepEqual(
    replies.map((e) => e.id),
    [final.id, plain.id],
    'replies with a video come first, the newest (the final cut) before the earlier one',
  )
  assert.ok(older.id)
  assert.ok(!replies.some((e) => e.id === story.id))
  const flat = await search(reader, { q: 'harbour demo', order: 'relevance' })
  assert.equal(flat.search.storyReplies, undefined, 'only collapsed searches add replies')
})
