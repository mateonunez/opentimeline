import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Publish, SearchFeed } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import { type Embedder, embedPending } from '@opentimeline/events/service'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

// A deterministic stand-in for the model: one dimension per concept, whatever the language.
const concepts = [
  ['crash', 'crashes', 'panic', 'crasha', 'kills'],
  ['notification', 'notifications', 'notifiche', 'digest'],
  ['invoice', 'invoices', 'billing', 'fattura'],
]
const embedder: Embedder = {
  model: 'test/concepts',
  async embed(texts) {
    return texts.map((text) => {
      const words = text.toLowerCase().split(/[^\p{L}]+/u)
      const vector = concepts.map((group) => words.filter((w) => group.includes(w)).length)
      const length = Math.hypot(...vector) || 1
      return vector.map((v) => v / length)
    })
  },
}

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `semantic_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
const app = await buildApp(pool, false, undefined, { embedder })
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
    'Semantic test',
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
async function embedAll() {
  for (;;) {
    const result = await embedPending(pool, embedder)
    assert.ok(result.ok)
    if (!result.value) return
  }
}

test('meaning finds what no word matched, across languages, and says so; exact syntax stays lexical', async () => {
  const reader = await identity()
  const crash = await publish(reader, 'Synthetic incident: a lobby panic kills the match on reconnect.')
  const digest = await publish(reader, 'Synthetic change: notifications now arrive in a twice-a-day digest.')
  await embedAll()
  const meaning = await search(reader, { q: 'il gioco crasha', order: 'relevance' })
  assert.deepEqual(
    meaning.items.map((e) => e.id),
    [crash.id],
  )
  assert.equal(meaning.search.mode, 'meaning')
  // Words and meaning agree: the match stays first and nothing is reported as relaxed.
  const both = await search(reader, { q: 'notifications', order: 'relevance' })
  assert.equal(both.items[0].id, digest.id)
  assert.equal(both.search.mode, undefined)
  // Newest order, quoted text and filters that exclude it stay lexical only.
  assert.deepEqual((await search(reader, { q: 'il gioco crasha', order: 'newest' })).items, [])
  assert.deepEqual((await search(reader, { q: '"il gioco crasha"', order: 'relevance' })).items, [])
  assert.deepEqual((await search(reader, { q: 'il gioco crasha', order: 'relevance', kind: 'reply' })).items, [])
  // Another organization never meets these vectors.
  const outsider = await identity()
  assert.deepEqual((await search(outsider, { q: 'il gioco crasha', order: 'relevance' })).items, [])
})

test('related stories include close meaning without shared topics; deleting forgets the vector', async () => {
  const reader = await identity()
  const source = await publish(reader, 'Synthetic billing run: invoices were late.', { topics: ['finance'] })
  const near = await publish(reader, 'Synthetic follow-up: the fattura batch is fixed.', { topics: ['ops'] })
  await publish(reader, 'Synthetic unrelated note about a lobby panic.', { topics: ['games'] })
  await embedAll()
  const related = await search(reader, { relatedTo: source.id, order: 'relevance' })
  assert.deepEqual(
    related.items.map((e) => e.id),
    [near.id],
  )
  await app.inject({ url: `/v1/events/${near.id}`, method: 'DELETE', headers: reader.headers })
  const vectors = await pool.query('SELECT count(*)::int AS n FROM event_embeddings WHERE event_id=$1', [near.id])
  assert.equal(vectors.rows[0].n, 0, 'a deleted contribution keeps no vector')
})

test('similarity is the exact dot product, with unnest semantics for ragged, empty and missing values', async () => {
  const random = () => Array.from({ length: 384 }, () => Math.random() * 2 - 1)
  const pairs = [
    ['{1,2,3}', '{4,5,6}'],
    ['{1,2,3}', '{1,2}'],
    ['{}', '{}'],
    ['{1,2,3}', '{}'],
    ['{1,NULL,3}', '{1,2,3}'],
    ['{NULL}', '{1}'],
    [null, '{1}'],
    ['{NaN,1}', '{1,1}'],
    [random(), random()],
    [random(), random()],
  ]
  for (const [a, b] of pairs) {
    const r = await pool.query(
      `SELECT embedding_similarity($1::real[],$2::real[])::text AS fast,
       (SELECT sum(x::double precision * y) FROM unnest($1::real[],$2::real[]) AS t(x, y))::text AS exact`,
      [a, b],
    )
    assert.equal(r.rows[0].fast, r.rows[0].exact, JSON.stringify([a, b]).slice(0, 60))
  }
})

test('an idle sweep looks only after its last full check; the hourly full check catches an earlier straggler', async () => {
  const { fullSweepMs } = await import('../packages/events/src/embeddings.ts')
  const reader = await identity()
  const older = await publish(reader, 'Synthetic invoices are late again.')
  // Far enough ahead that earlier tests' checks are stale: this sweep starts with a full check.
  const at = Date.now() + 10 * fullSweepMs
  for (;;) {
    const result = await embedPending(pool, embedder, 32, at)
    assert.ok(result.ok)
    if (!result.value) break
  }
  await publish(reader, 'Synthetic panic on reconnect.')
  assert.deepEqual(await embedPending(pool, embedder, 32, at + 1), { ok: true, value: 1 }, 'newer work is found')
  // A vector missing below the watermark, as when a publication commits late with an earlier sequence.
  await pool.query('DELETE FROM event_embeddings WHERE event_id=$1', [older.id])
  assert.deepEqual(await embedPending(pool, embedder, 32, at + 2), { ok: true, value: 0 })
  assert.deepEqual(await embedPending(pool, embedder, 32, at + fullSweepMs), { ok: true, value: 1 })
})

// Runs where the test database has pgvector (ADR 0071); stock PostgreSQL skips it and keeps embedding_similarity.
const vectors = await (await import('../packages/events/src/embeddings.ts')).vectorSchema(admin)
test('with pgvector installed, similarity is its exact inner product', { skip: !vectors }, async () => {
  const { similaritySql } = await import('../packages/events/src/embeddings.ts')
  assert.equal(similaritySql(null, 'a', 'b'), 'embedding_similarity(a,b)')
  const random = () => Array.from({ length: 384 }, () => Math.random() * 2 - 1)
  for (const [a, b] of [
    [random(), random()],
    [
      [1, 2, 3],
      [4, 5, 6],
    ],
    [null, [1]],
  ]) {
    const r = await pool.query(
      `SELECT ${similaritySql(vectors, '$1::real[]', '$2::real[]')} AS fast, embedding_similarity($1::real[],$2::real[]) AS exact`,
      [a, b],
    )
    if (a === null) assert.equal(r.rows[0].fast, null)
    else assert.ok(Math.abs(r.rows[0].fast - r.rows[0].exact) < 1e-4, `${r.rows[0].fast} vs ${r.rows[0].exact}`)
  }
})
