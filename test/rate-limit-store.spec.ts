import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { postgresRateLimitStore } from '../apps/api/src/rate-limit-store.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `limits_${randomUUID().replaceAll('-', '')}`,
  admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
})
after(async () => {
  await pool.end()
  await admin.query(`DROP SCHEMA ${schema} CASCADE`)
  await admin.end()
})
type Store = InstanceType<ReturnType<typeof postgresRateLimitStore>>
const call = (store: Store, method: 'incr' | 'read', key: string, window: number) =>
  new Promise<{ current: number; ttl: number }>((resolve, reject) =>
    store[method](key, (error, result) => (error ? reject(error) : resolve(result!)), window),
  )

test('two instances share one count per key, reads do not count, and the window resets (ADR 0069)', async () => {
  const Store = postgresRateLimitStore(pool)
  const first = new Store(),
    second = new Store()
  assert.equal((await call(first, 'incr', 'actor', 60_000)).current, 1)
  const shared = await call(second, 'incr', 'actor', 60_000)
  assert.equal(shared.current, 2)
  assert.ok(shared.ttl > 0 && shared.ttl <= 60_000)
  assert.equal((await call(first, 'read', 'actor', 60_000)).current, 2)
  assert.equal((await call(first, 'read', 'actor', 60_000)).current, 2)
  assert.equal((await call(first, 'incr', 'other', 60_000)).current, 1)
  assert.equal((await call(first, 'incr', 'short', 50)).current, 1)
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.deepEqual(await call(first, 'read', 'short', 50), { current: 0, ttl: 0 })
  assert.equal((await call(first, 'incr', 'short', 50)).current, 1, 'a new window starts at 1')
  const route = first.child({ routeInfo: { method: 'GET', url: '/v1/artifacts/:id' } })
  assert.equal((await call(route, 'incr', 'actor', 60_000)).current, 1, 'a route limit counts separately')
})
