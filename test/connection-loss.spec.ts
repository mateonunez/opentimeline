import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { database } from '@opentimeline/events/database'
import pg from 'pg'

test('a dropped database connection fails its own query but does not end the process', async () => {
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
  assert.ok(url)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  const pool = database(url),
    admin = new pg.Pool({ connectionString: url })
  const backend = async (client: pg.PoolClient) =>
    (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
  try {
    // One connection idle in the pool and one checked out between queries, as when the API crashed on 5 Nov.
    const idle = await pool.connect(),
      held = await pool.connect()
    const pids = [await backend(idle), await backend(held)]
    idle.release()
    await admin.query('SELECT pg_terminate_backend(pid) FROM unnest($1::int[]) AS pid', [pids])
    await sleep(300)
    await assert.rejects(held.query('SELECT 1'))
    held.release(true)
    assert.equal((await pool.query<{ ok: number }>('SELECT 1 AS ok')).rows[0].ok, 1)
  } finally {
    await pool.end()
    await admin.end()
  }
})
