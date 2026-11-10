import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  throw new Error('Use loopback PostgreSQL for this synthetic rehearsal.')
const databaseName = new URL(url).pathname.slice(1)
if (!/^[a-zA-Z0-9_]+$/.test(databaseName)) throw new Error('Use a simple local test database name.')
const schema = `rehearsal_${randomUUID().replaceAll('-', '')}`,
  restored = `restore_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 10 }),
  restorePool = new pg.Pool({ connectionString: url, options: `-c search_path=${restored}` })
const app = await buildApp(pool),
  restoredApp = await buildApp(restorePool)
const org = randomUUID(),
  actor = randomUUID()
const token = `tln_${randomBytes(32).toString('base64url')}`
const headers = { authorization: `Bearer ${token}` }
const percentile = (sorted: number[], fraction: number) =>
  Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] * 100) / 100
try {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [
    org,
    org,
    'Synthetic capacity rehearsal',
  ])
  await pool.query("INSERT INTO actors VALUES($1,'Synthetic operator','human')", [actor])
  await pool.query("INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,'owner')", [org, actor])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    actor,
    createHash('sha256').update(token).digest('hex'),
  ])
  await pool.query(
    `WITH fixtures AS MATERIALIZED (SELECT gen_random_uuid() AS id,n FROM generate_series(1,10000) n)
 INSERT INTO events(organization_id,id,actor_id,kind,content,topics,request_hash,search_text,conversation_id,presentation)
 SELECT $1,id,$2,'post',jsonb_build_array(jsonb_build_object('type','text','text',repeat('Synthetic observation with a bounded source and a measured result. ',12))),ARRAY['QA'],id::text,'Synthetic observation QA',id,jsonb_build_object('title','Synthetic observation '||n,'summary','Synthetic preview; no production telemetry.') FROM fixtures`,
    [org, actor],
  )
  const roots = await pool.query('SELECT id FROM events WHERE organization_id=$1 ORDER BY sequence DESC LIMIT 100', [
    org,
  ])
  for (const row of roots.rows)
    await pool.query(
      `INSERT INTO events(organization_id,id,actor_id,kind,parent_id,conversation_id,content,request_hash)
 SELECT $1,gen_random_uuid(),$2,'reply',$3,$3,'[{"type":"text","text":"Synthetic reply"}]',gen_random_uuid()::text FROM generate_series(1,10)`,
      [org, actor, row.id],
    )
  await pool.query(
    `INSERT INTO feed_author_activity SELECT organization_id,actor_id,max(sequence) FROM events WHERE parent_id IS NULL GROUP BY organization_id,actor_id`,
  )
  await pool.query('ANALYZE events')
  const times: number[] = []
  // Keep the application limiter active: 80 chronological plus 28 ranked authenticated requests, eight workers, bounded feed pages.
  let next = 0
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next++ < 80) {
        const start = performance.now()
        const response = await app.inject({ url: '/v1/events?limit=25', headers })
        assert.equal(response.statusCode, 200, response.body)
        assert.equal(response.json().items.length, 25)
        times.push(performance.now() - start)
      }
    }),
  )
  times.sort((a, b) => a - b)
  const rankedTimes: number[] = []
  for (let n = 0; n < 20; n++) {
    const start = performance.now()
    const response = await app.inject({ url: '/v1/feed?limit=10', headers })
    assert.equal(response.statusCode, 200, response.body)
    const ranked = response.json()
    assert.equal(ranked.items.length, 3, 'one noisy author contributes at most three root candidates')
    assert.ok(ranked.ranking.diagnostics.candidates <= 500)
    rankedTimes.push(performance.now() - start)
  }
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      const result = await app.inject({ url: '/v1/feed', headers })
      assert.equal(result.statusCode, 200, result.body)
    }),
  )
  assert.equal(
    (
      await pool.query('SELECT count(*)::int AS n FROM feed_sessions WHERE organization_id=$1 AND actor_id=$2', [
        org,
        actor,
      ])
    ).rows[0].n,
    5,
  )
  const viewer = randomUUID(),
    viewerToken = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query("INSERT INTO actors VALUES($1,'Synthetic reader','human')", [viewer])
  await pool.query("INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,'reader')", [org, viewer])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    viewer,
    createHash('sha256').update(viewerToken).digest('hex'),
  ])
  await pool.query(
    `INSERT INTO conversation_states(organization_id,actor_id,conversation_id,relevance,relevance_updated_at)
     SELECT $1,$2,id,'more',now() FROM events WHERE organization_id=$1 AND parent_id IS NULL ORDER BY sequence LIMIT 1000`,
    [org, viewer],
  )
  const relevanceTimes: number[] = []
  for (let n = 0; n < 10; n++) {
    const start = performance.now(),
      response = await app.inject({ url: '/v1/feed?limit=10', headers: { authorization: `Bearer ${viewerToken}` } })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(
      response.json().ranking.diagnostics.relevanceMore,
      100,
      'personal positive recall stays bounded with 1000 choices',
    )
    relevanceTimes.push(performance.now() - start)
  }
  relevanceTimes.sort((a, b) => a - b)
  const readingTimes: Record<string, number[]> = { search: [], catchUp: [] }
  let catchUpSnapshot = '0'
  for (const [name, path] of [
    ['search', '/v1/search?q=observation&limit=25'],
    ['catchUp', '/v1/catch-up?limit=15'],
  ] as const) {
    for (let n = 0; n < 20; n++) {
      const start = performance.now(),
        response = await app.inject({ url: path, headers: { authorization: `Bearer ${viewerToken}` } })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().items.length, name === 'search' ? 25 : 15)
      if (name === 'catchUp') catchUpSnapshot = response.json().catchUp.snapshot
      readingTimes[name].push(performance.now() - start)
    }
    readingTimes[name].sort((a, b) => a - b)
  }
  const checkpoint = await app.inject({
    method: 'PUT',
    url: '/v1/catch-up/checkpoint',
    headers: { authorization: `Bearer ${viewerToken}` },
    payload: { through: catchUpSnapshot },
  })
  assert.equal(checkpoint.statusCode, 200, checkpoint.body)
  const plan = await pool.query(
    `EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT id FROM events WHERE organization_id=$1 AND actor_id=$2 AND parent_id IS NULL AND deleted_at IS NULL ORDER BY sequence DESC LIMIT 3`,
    [org, actor],
  )
  const candidatePlan = plan.rows[0]['QUERY PLAN'][0].Plan
  assert.equal(candidatePlan['Actual Rows'], 3)
  assert.match(JSON.stringify(candidatePlan), /Index (?:Only )?Scan/)
  const candidateIndexes = [...JSON.stringify(candidatePlan).matchAll(/"Index Name":"([^"]+)"/g)].map((m) => m[1])
  rankedTimes.sort((a, b) => a - b)
  const container = process.env.TIMELINE_TEST_DB_CONTAINER ?? 'opentimeline-db-1'
  // Synthetic schema only; never dump or overwrite the operator's public schema.
  const dump = spawnSync(
    'docker',
    [
      'exec',
      container,
      'pg_dump',
      '-U',
      'timeline',
      '-d',
      databaseName,
      `--schema=${schema}`,
      '--no-owner',
      '--no-privileges',
    ],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  )
  if (dump.status !== 0) throw new Error('Synthetic pg_dump failed. Check the configured local database container.')
  const restore = spawnSync(
    'docker',
    ['exec', '-i', container, 'psql', '-U', 'timeline', '-d', databaseName, '-v', 'ON_ERROR_STOP=1'],
    { input: dump.stdout.replaceAll(schema, restored), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  )
  if (restore.status !== 0) throw new Error('Synthetic SQL restore failed.')
  const counts = await restorePool.query('SELECT count(*)::int AS total FROM events')
  assert.equal(counts.rows[0].total, 11000)
  assert.equal((await restoredApp.inject({ url: '/v1/events', headers })).json().items.length, 25)
  const restoredCatchUp = await restoredApp.inject({
    url: '/v1/catch-up',
    headers: { authorization: `Bearer ${viewerToken}` },
  })
  assert.equal(restoredCatchUp.statusCode, 200, restoredCatchUp.body)
  assert.equal(restoredCatchUp.json().catchUp.since, catchUpSnapshot)
  assert.equal(restoredCatchUp.json().items.length, 0)
  console.log(
    JSON.stringify(
      {
        scope: 'Synthetic local HTTP/DB rehearsal, not production capacity',
        rootPosts: 10000,
        replies: 1000,
        requests: times.length,
        concurrency: 8,
        p50Ms: percentile(times, 0.5),
        p95Ms: percentile(times, 0.95),
        p99Ms: percentile(times, 0.99),
        rankedFeed: {
          requests: rankedTimes.length,
          p50Ms: percentile(rankedTimes, 0.5),
          p95Ms: percentile(rankedTimes, 0.95),
          concurrentRefreshes: 8,
          readerSessions: 5,
          actorCandidateIndexes: candidateIndexes,
        },
        reading: Object.fromEntries(
          Object.entries(readingTimes).map(([name, times]) => [
            name,
            { requests: times.length, p50Ms: percentile(times, 0.5), p95Ms: percentile(times, 0.95) },
          ]),
        ),
        relevanceRecall: {
          preferences: 1000,
          recalled: 100,
          requests: relevanceTimes.length,
          p50Ms: percentile(relevanceTimes, 0.5),
          p95Ms: percentile(relevanceTimes, 0.95),
        },
        checkpointRestore: 'passed',
        backupRestore: 'passed: synthetic schema, 11000 events, authenticated readback',
      },
      null,
      2,
    ),
  )
} finally {
  await app.close()
  await restoredApp.close()
  await pool.end()
  await restorePool.end()
  await admin.query(`DROP SCHEMA IF EXISTS ${restored} CASCADE`)
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
  await admin.end()
}
