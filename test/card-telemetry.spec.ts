import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Role } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import { cardTelemetry } from '@opentimeline/events/service'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { createCardTally } from '../apps/web/lib/card-telemetry.ts'

test('a page counts each card as shown once and reports bounded totals per surface', () => {
  const tally = createCardTally()
  tally.add('latest', 'shown', 'a')
  tally.add('latest', 'shown', 'a')
  tally.add('latest', 'shown', 'b')
  tally.add('latest', 'expanded')
  tally.add('latest', 'expanded')
  tally.add('search', 'opened')
  assert.deepEqual(tally.take(), [
    { surface: 'latest', shown: 2, expanded: 2, collapsed: 0, opened: 0 },
    { surface: 'search', shown: 0, expanded: 0, collapsed: 0, opened: 1 },
  ])
  assert.deepEqual(tally.take(), [], 'a report is taken once')
  tally.add('latest', 'shown', 'a')
  assert.deepEqual(tally.take(), [], 'a card already shown on this page is not counted again')
  for (let n = 0; n < 150; n++) tally.add('space', 'collapsed')
  assert.equal(tally.take()[0].collapsed, 100, 'a report stays within what the API accepts')
})

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `cards_${randomUUID().replaceAll('-', '')}`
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
async function identity(org = randomUUID(), role: Role = 'member') {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
    org,
    org,
    'Card test',
  ])
  await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [id, 'Synthetic human', 'human'])
  await pool.query('INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,$3)', [org, id, role])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, headers: { authorization: `Bearer ${token}` } }
}
type Identity = Awaited<ReturnType<typeof identity>>
const send = (who: Identity, payload: object) =>
  app.inject({ url: '/v1/reading/cards', method: 'POST', headers: who.headers, payload })
const counts = (surface: string, shown: number, expanded = 0, collapsed = 0, opened = 0) => ({
  surface,
  shown,
  expanded,
  collapsed,
  opened,
})

test('Continue reading counts add up per organization and surface, without readers, and respect reading off', async () => {
  const one = await identity(),
    two = await identity(one.org, 'reader'),
    quiet = await identity(one.org),
    foreign = await identity()
  assert.equal(
    (await app.inject({ url: '/v1/reading/cards', method: 'POST', payload: counts('latest', 1) })).statusCode,
    401,
  )
  assert.deepEqual((await send(one, counts('latest', 3, 1))).json(), { recorded: true })
  assert.deepEqual((await send(two, counts('latest', 2, 1, 1, 1))).json(), { recorded: true })
  await send(one, counts('search', 1, 1))
  await send(foreign, counts('latest', 7))
  // A reader who turned reading off adds nothing.
  const prefs = await app.inject({ url: '/v1/preferences', headers: quiet.headers })
  await app.inject({
    url: '/v1/preferences',
    method: 'PUT',
    headers: quiet.headers,
    payload: { ...prefs.json<object>(), readingSignals: false },
  })
  assert.deepEqual((await send(quiet, counts('latest', 50, 50))).json(), { recorded: false })
  // Unknown surfaces and counts beyond one report's bounds are refused.
  assert.equal((await send(one, counts('inbox', 1))).statusCode, 400)
  assert.equal((await send(one, counts('latest', 501))).statusCode, 400)
  assert.equal((await send(one, { ...counts('latest', 1), actorId: one.id })).statusCode, 400)

  assert.deepEqual(await cardTelemetry(pool, one.org), {
    latest: { shown: 5, expanded: 2, collapsed: 1, opened: 1 },
    search: { shown: 1, expanded: 1, collapsed: 0, opened: 0 },
  })
  assert.deepEqual(await cardTelemetry(pool, foreign.org), {
    latest: { shown: 7, expanded: 0, collapsed: 0, opened: 0 },
  })
  const columns = await pool.query(
    "SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name='card_stats'",
    [schema],
  )
  assert.ok(!columns.rows.some((c) => /actor/.test(c.column_name)), 'no reader is stored')
})
