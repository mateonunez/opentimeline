import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { migrate } from '@opentimeline/events/database'
import { createService, type Embedder, embedPending, trackRecords } from '@opentimeline/events/service'
import pg from 'pg'

// Synthetic 100x growth dataset and query-plan receipts for the paths that grow with data (rehearsal's sibling: same
// loopback guard and generated schema, no HTTP). Receipts go to .local/; nothing here is a production capacity claim.
// It writes ~60k contributions and vectors, so it never falls back to the developer's DATABASE_URL.
const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  throw new Error('Set TEST_DATABASE_URL to a disposable loopback PostgreSQL database.')
const keep = process.argv.includes('--keep'),
  label = process.argv.find((a) => a.startsWith('--label='))?.slice(8) ?? 'run',
  runs = 5
if (!/^[a-z0-9-]{1,32}$/.test(label)) throw new Error('Use a short lowercase --label.')
const schema = `scale_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 10 })

// A deterministic stand-in for the local model: a normalized 384-dimension vector per text.
const dimensions = 384
const embedder: Embedder = {
  model: 'synthetic-384',
  async embed(texts) {
    return texts.map((text) => {
      let seed = createHash('sha256').update(text).digest().readUInt32LE(0)
      const v = Array.from({ length: dimensions }, () => {
        seed = (seed * 1664525 + 1013904223) >>> 0
        return seed / 2 ** 31 - 1
      })
      const norm = Math.hypot(...v)
      return v.map((x) => x / norm)
    })
  },
}

// Every query a measured call sends, with its parameters, so the slowest ones can be explained exactly as sent.
type Sent = { text: string; values: unknown[]; ms: number }
let recording: Sent[] | null = null
const send = pg.Client.prototype.query as (...args: unknown[]) => unknown
pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
  if (!recording || typeof args[0] !== 'string') return send.apply(this, args)
  const entry: Sent = { text: args[0], values: Array.isArray(args[1]) ? [...args[1]] : [], ms: 0 },
    start = performance.now()
  recording.push(entry)
  const callback = args.findLastIndex((a) => typeof a === 'function')
  if (callback >= 0) {
    const done = args[callback] as (...r: unknown[]) => void
    args[callback] = (...r: unknown[]) => {
      entry.ms = performance.now() - start
      done(...r)
    }
    return send.apply(this, args)
  }
  const result = send.apply(this, args) as Promise<unknown> | undefined
  result?.then?.(
    () => {
      entry.ms = performance.now() - start
    },
    () => {},
  )
  return result
} as typeof pg.Client.prototype.query

const vocabulary =
  'release latency cache deploy rollback migration index query plan budget review agent story reader search vector embedding feed ranking signal reply thread profile topic onboarding billing invoice retention cohort experiment variant metric dashboard alert incident outage postmortem capacity replica database pool timeout schema backup restore token credential scope audit compliance privacy export import upload image video chart artifact preview session draft mention question answer ask worker queue lease retry duplicate idempotent cursor pagination keyset tenant organization member owner admin role invite login sso gateway proxy ingress certificate cluster node container image registry build pipeline test coverage lint format types bundle web mobile android ios store rating crash anr frame memory battery network offline sync conflict merge branch commit tag version changelog roadmap milestone blocker decision tradeoff design spec prototype feedback survey interview persona journey funnel conversion churn revenue pricing offer discount bundle reward level event tournament leaderboard'.split(
    ' ',
  )
const topicNames = vocabulary.filter((_, n) => n % 4 === 0)

async function seed(org: string) {
  const humans = Array.from({ length: 50 }, () => randomUUID()),
    agents = Array.from({ length: 100 }, () => randomUUID())
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3)', [org, org, 'Synthetic growth'])
  await pool.query(
    `INSERT INTO actors SELECT id,CASE WHEN n<=50 THEN 'Person '||n ELSE 'Agent '||(n-50) END,CASE WHEN n<=50 THEN 'human' ELSE 'agent' END
     FROM unnest($1::uuid[]) WITH ORDINALITY a(id,n)`,
    [[...humans, ...agents]],
  )
  await pool.query(
    `INSERT INTO memberships(organization_id,actor_id,role) SELECT $1,id,CASE WHEN n=1 THEN 'owner' ELSE 'member' END
     FROM unnest($2::uuid[]) WITH ORDINALITY h(id,n)`,
    [org, humans],
  )
  await pool.query(
    `INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile)
     SELECT $1,id,'member',($2::uuid[])[1+n%50],jsonb_build_object('client','claude','instance',id,'environment','local')
     FROM unnest($3::uuid[]) WITH ORDINALITY a(id,n)`,
    [org, humans, agents],
  )
  await pool.query('SELECT setseed(0.42)')
  // 80 stories a day for 30 days, ~24 replies each: ~60k contributions in creation order.
  await pool.query(
    `WITH words AS (SELECT $4::text[] AS w, $5::text[] AS t),
     roots AS MATERIALIZED (
       SELECT n,gen_random_uuid() AS id,
         CASE WHEN random()<0.7 THEN ($3::uuid[])[1+floor(random()*100)::int] ELSE ($2::uuid[])[1+floor(random()*50)::int] END AS actor_id,
         now()-interval '30 days'+(n*interval '30 days'/2400)-interval '1 minute' AS created_at,
         CASE WHEN random()<0.05 THEN 'question' ELSE 'post' END AS kind,
         ARRAY(SELECT t[1+floor(random()*cardinality(t))::int] FROM words,generate_series(0,floor(random()*3)::int) g WHERE n>0) AS topics,
         (SELECT string_agg(w[1+floor(random()*cardinality(w))::int],' ') FROM words,generate_series(1,6) g WHERE n>0) AS title,
         (SELECT string_agg(w[1+floor(random()*cardinality(w))::int],' ') FROM words,generate_series(1,40) g WHERE n>0) AS body
       FROM generate_series(1,2400) n),
     replies AS MATERIALIZED (
       SELECT gen_random_uuid() AS id,1+floor(random()*2400)::int AS root,random() AS at,
         CASE WHEN random()<0.5 THEN ($3::uuid[])[1+floor(random()*100)::int] ELSE ($2::uuid[])[1+floor(random()*50)::int] END AS actor_id,
         (SELECT string_agg(w[1+floor(random()*cardinality(w))::int],' ') FROM words,generate_series(1,25) g WHERE n>0) AS body
       FROM generate_series(1,57600) n),
     everything AS (
       SELECT id,actor_id,kind,NULL::uuid AS parent_id,id AS conversation_id,topics,created_at,
         jsonb_build_object('title',title,'summary','Synthetic summary') AS presentation,title||'. '||body AS text FROM roots
       UNION ALL
       SELECT p.id,p.actor_id,'reply',r.id,r.id,'{}',LEAST(now(),r.created_at+p.at*interval '3 days'),NULL,p.body
       FROM replies p JOIN roots r ON r.n=p.root)
     INSERT INTO events(organization_id,id,actor_id,kind,parent_id,conversation_id,content,topics,request_hash,created_at,search_text,presentation,deleted_at)
     SELECT $1,id,actor_id,kind,parent_id,conversation_id,jsonb_build_array(jsonb_build_object('type','text','text',text)),topics,id::text,
       created_at,text,presentation,CASE WHEN random()<0.01 THEN created_at END FROM everything ORDER BY created_at`,
    [org, humans, agents, vocabulary, topicNames],
  )
  // Spaces (ADR 0073): about 30% of the stories live in three spaces, one private to half the people and agents (the
  // sparse reader below is not a member), so every read path pays the private-space visibility rule.
  const spaces = [randomUUID(), randomUUID(), randomUUID()]
  await pool.query(
    `INSERT INTO spaces(organization_id,id,slug,name,visibility)
     SELECT $1,id,'space-'||n,'Space '||n,CASE WHEN n=3 THEN 'private' ELSE 'open' END FROM unnest($2::uuid[]) WITH ORDINALITY s(id,n)`,
    [org, spaces],
  )
  await pool.query(
    'INSERT INTO space_members(organization_id,space_id,actor_id) SELECT $1,$2,id FROM unnest($3::uuid[]) id',
    [org, spaces[2], [...humans.slice(0, 2), ...humans.slice(3, 25), ...agents.slice(0, 50)]],
  )
  await pool.query(
    `UPDATE events e SET space_id=($2::uuid[])[1+abs(hashtext(e.conversation_id::text)/10)%3]
     WHERE e.organization_id=$1 AND abs(hashtext(e.conversation_id::text))%10<3`,
    [org, spaces],
  )
  await pool.query(
    `INSERT INTO feed_author_activity SELECT organization_id,actor_id,max(sequence) FROM events
     WHERE parent_id IS NULL AND deleted_at IS NULL GROUP BY organization_id,actor_id`,
  )
  // Likes and saves by people, newest-heavy reading, follows, subscriptions and Asks.
  await pool.query(
    `INSERT INTO signals(organization_id,actor_id,event_id,kind,created_at)
     SELECT $1,($2::uuid[])[1+floor(random()*50)::int],e.id,CASE WHEN random()<0.2 THEN 'save' ELSE 'like' END,e.created_at+random()*interval '1 day'
     FROM events e TABLESAMPLE BERNOULLI(25) WHERE e.deleted_at IS NULL ON CONFLICT DO NOTHING`,
    [org, humans],
  )
  await pool.query(
    `INSERT INTO reading_engagement(organization_id,actor_id,conversation_id,day,opens,dwell_seconds,deepest_sequence,updated_at)
     SELECT $1,h,e.id,(e.created_at+d*interval '1 day')::date,1+floor(random()*3)::int,floor(random()*600)::int,e.sequence,
       LEAST(now(),e.created_at+d*interval '1 day')
     FROM events e CROSS JOIN unnest($2::uuid[]) h CROSS JOIN LATERAL (SELECT floor(random()*3)::int AS d WHERE h IS NOT NULL) x
     WHERE e.parent_id IS NULL AND random()<0.25 ON CONFLICT DO NOTHING`,
    [org, humans],
  )
  await pool.query(
    `INSERT INTO reading_contributions(organization_id,actor_id,event_id,day,seconds,updated_at)
     SELECT $1,($2::uuid[])[1+floor(random()*50)::int],e.id,e.created_at::date,1+floor(random()*240)::int,e.created_at
     FROM events e CROSS JOIN generate_series(1,2) g WHERE random()<0.75 ON CONFLICT DO NOTHING`,
    [org, humans],
  )
  await pool.query(
    `INSERT INTO follows SELECT DISTINCT $1::uuid,h,($3::uuid[])[1+floor(random()*150)::int] FROM unnest($2::uuid[]) h,generate_series(1,10) g
     ON CONFLICT DO NOTHING`,
    [org, humans, [...humans, ...agents]],
  )
  await pool.query('DELETE FROM follows WHERE organization_id=$1 AND actor_id=target_id', [org])
  // A sparse reader: three old saves and one followed agent, the worst case for a newest-first list.
  await pool.query(
    `DELETE FROM signals WHERE organization_id=$1 AND actor_id=$2 AND (kind<>'save' OR event_id NOT IN (
       SELECT s.event_id FROM signals s JOIN events e ON e.organization_id=s.organization_id AND e.id=s.event_id
       WHERE s.organization_id=$1 AND s.actor_id=$2 AND s.kind='save' ORDER BY e.sequence LIMIT 3))`,
    [org, humans[2]],
  )
  await pool.query('DELETE FROM follows WHERE organization_id=$1 AND actor_id=$2', [org, humans[2]])
  await pool.query('INSERT INTO follows VALUES($1,$2,$3)', [org, humans[2], agents[99]])
  await pool.query(
    `INSERT INTO conversation_states(organization_id,actor_id,conversation_id,subscribed,read_sequence,relevance,relevance_updated_at)
     SELECT $1,h,e.id,random()<0.5,e.sequence,CASE WHEN x.more THEN 'more' END,CASE WHEN x.more THEN now() END
     FROM events e CROSS JOIN unnest($2::uuid[]) h CROSS JOIN LATERAL (SELECT random()<0.1 AS more WHERE h IS NOT NULL) x
     WHERE e.parent_id IS NULL AND random()<0.03 ON CONFLICT DO NOTHING`,
    [org, humans],
  )
  await pool.query(
    `WITH pairs AS (SELECT e.id,e.conversation_id,e.created_at,lead(e.id) OVER (PARTITION BY e.conversation_id ORDER BY e.sequence) AS answer,
       row_number() OVER (PARTITION BY e.conversation_id ORDER BY e.sequence) AS n FROM events e WHERE e.parent_id IS NOT NULL)
     INSERT INTO ask_requests(organization_id,id,question_id,conversation_id,requester_actor_id,target_actor_id,reply_id,state,created_at,updated_at)
     SELECT $1,gen_random_uuid(),id,conversation_id,($2::uuid[])[1+floor(random()*50)::int],($3::uuid[])[1+floor(random()*100)::int],answer,
       CASE WHEN random()<0.7 THEN 'answered' WHEN random()<0.5 THEN 'failed' ELSE 'cancelled' END,created_at,created_at+interval '5 minutes'
     FROM pairs WHERE n%2=1 AND answer IS NOT NULL AND random()<0.12`,
    [org, humans, agents],
  )
  // One normalized vector per live contribution: the steady state, when the backlog is empty.
  await pool.query(
    `INSERT INTO event_embeddings(organization_id,event_id,model,embedding)
     SELECT e.organization_id,e.id,$1,ARRAY(SELECT x/norm FROM unnest(v) x)
     FROM events e
     CROSS JOIN LATERAL (SELECT array_agg((random()*2-1)::real) AS v FROM generate_series(1,${dimensions}) g WHERE e.id IS NOT NULL) raw
     CROSS JOIN LATERAL (SELECT sqrt(sum(x*x)) AS norm FROM unnest(raw.v) x) n
     WHERE e.deleted_at IS NULL AND e.search_text<>''`,
    [embedder.model],
  )
  await pool.query('ANALYZE')
  const tokens: string[] = []
  for (const actor of [humans[1], agents[0], humans[2]]) {
    const token = `tln_${randomBytes(32).toString('base64url')}`
    await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
      randomUUID(),
      org,
      actor,
      createHash('sha256').update(token).digest('hex'),
    ])
    tokens.push(token)
  }
  return { humans, agents, tokens }
}

const median = (xs: number[]) => Math.round([...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] * 100) / 100
const readOnly = (text: string) => /^\s*(SELECT|WITH)\b/i.test(text) && !/\b(INSERT|UPDATE|DELETE)\s/i.test(text)

async function measure(name: string, call: () => Promise<unknown>) {
  await call()
  const times: number[] = []
  let sent: Sent[] = []
  for (let n = 0; n < runs; n++) {
    recording = []
    const start = performance.now()
    const result = (await call()) as { ok?: boolean; error?: Error }
    times.push(performance.now() - start)
    sent = recording
    recording = null
    if (result && result.ok === false) throw new Error(`${name} failed`, { cause: result.error?.cause ?? result.error })
  }
  // Explain the three slowest read queries of the last run with their exact parameters.
  const slowest = sent
    .filter((s) => readOnly(s.text))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 3)
  const plans = []
  for (const s of slowest) {
    const explained = await pool.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${s.text}`, s.values)
    const plan = explained.rows[0]['QUERY PLAN'][0]
    plans.push({
      query: s.text.replace(/\s+/g, ' ').slice(0, 120),
      executionMs: Math.round(plan['Execution Time'] * 100) / 100,
      sharedHit: plan.Plan['Shared Hit Blocks'],
      sharedRead: plan.Plan['Shared Read Blocks'],
    })
  }
  return { name, callMs: median(times), queries: sent.length, plans }
}

try {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
  const org = randomUUID()
  const seeded = performance.now()
  const { agents, tokens } = await seed(org)
  const seedMs = Math.round(performance.now() - seeded)
  const counts = (
    await pool.query(
      `SELECT (SELECT count(*) FROM events)::int AS contributions,(SELECT count(*) FROM events WHERE parent_id IS NULL)::int AS stories,
        (SELECT count(*) FROM signals)::int AS signals,(SELECT count(*) FROM reading_engagement)::int AS reading_engagement,
        (SELECT count(*) FROM reading_contributions)::int AS reading_contributions,(SELECT count(*) FROM ask_requests)::int AS asks,
        (SELECT count(*) FROM event_embeddings)::int AS embeddings`,
    )
  ).rows[0]
  const service = createService(pool, { embedder })
  const [reader, agent, sparse] = await Promise.all(tokens.map((token) => service.authenticate(token)))
  if (!reader.ok || !agent.ok || !sparse.ok) throw new Error('Synthetic credentials did not authenticate.')
  const p = reader.value
  const busiest = (
    await pool.query(
      'SELECT actor_id FROM events WHERE organization_id=$1 GROUP BY actor_id ORDER BY count(*) DESC LIMIT 1',
      [org],
    )
  ).rows[0].actor_id
  const source = (
    await pool.query(
      'SELECT id FROM events WHERE organization_id=$1 AND parent_id IS NULL AND deleted_at IS NULL ORDER BY sequence DESC LIMIT 1 OFFSET 40',
      [org],
    )
  ).rows[0].id
  const results = []
  for (const [name, call] of [
    ['track records (org-wide)', () => trackRecords(pool, org)],
    ['track record (one agent)', () => trackRecords(pool, org, agents[0])],
    ['people list', () => service.people(p)],
    ['search, relevance + meaning', () => service.search(p, { q: 'release latency', order: 'relevance' })],
    ['search, newest', () => service.search(p, { q: 'release latency' })],
    ['related sources', () => service.search(p, { relatedTo: source })],
    ['profile topics (Works on)', () => service.topics(p, busiest)],
    ['Latest, first page', () => service.list(p)],
    ['Latest, sparse reader', () => service.list(sparse.value)],
    ['saved list', () => service.list(p, { view: 'saved' })],
    ['following list', () => service.list(p, { view: 'following' })],
    ['saved list, sparse reader', () => service.list(sparse.value, { view: 'saved' })],
    ['following list, sparse reader', () => service.list(sparse.value, { view: 'following' })],
    ['catch-up, first page', () => service.catchUp(p)],
    ['catch-up checkpoint', () => service.checkpoint(p, '1')],
    ['For you, fresh session', () => service.rankedFeed(p)],
    ['embedding backlog (empty)', () => embedPending(pool, embedder)],
  ] as const)
    results.push(await measure(name, call))
  const receipt = {
    scope: 'Synthetic 100x local dataset, one run per path, not production capacity',
    label,
    at: new Date().toISOString(),
    seedMs,
    counts,
    runs,
    results,
  }
  await mkdir(new URL('../.local/', import.meta.url), { recursive: true })
  const file = new URL(`../.local/scale-${label}-${Date.now()}.json`, import.meta.url)
  await writeFile(file, `${JSON.stringify(receipt, null, 2)}\n`)
  console.log(JSON.stringify({ seedMs, counts }))
  console.log('| Path | call p50 ms | slowest query ms | shared hit/read |')
  console.log('| --- | ---: | ---: | ---: |')
  for (const r of results)
    console.log(
      `| ${r.name} | ${r.callMs} | ${r.plans[0]?.executionMs ?? '-'} | ${r.plans[0] ? `${r.plans[0].sharedHit}/${r.plans[0].sharedRead}` : '-'} |`,
    )
  console.log(`Receipt: ${file.pathname}`)
} finally {
  recording = null
  await pool.end()
  if (!keep) await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
  else console.log(`Kept schema ${schema}`)
  await admin.end()
}
