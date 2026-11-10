import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { exclusive } from '@opentimeline/events/database'
import pg from 'pg'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const pool = new pg.Pool({ connectionString: url })
after(() => pool.end())

test('a loop started by several instances runs once per tick and frees its lock', async () => {
  const name = `test:${randomUUID()}`
  let runs = 0,
    release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const first = exclusive(pool, name, async () => {
    runs++
    await held
  })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(await exclusive(pool, name, async () => void runs++), false)
  release()
  assert.equal(await first, true)
  assert.equal(await exclusive(pool, name, async () => void runs++), true)
  assert.equal(runs, 2)
})

test('a failing job still frees the lock', async () => {
  const name = `test:${randomUUID()}`
  await assert.rejects(
    exclusive(pool, name, async () => {
      throw new Error('boom')
    }),
    /boom/,
  )
  assert.equal(await exclusive(pool, name, async () => {}), true)
})
