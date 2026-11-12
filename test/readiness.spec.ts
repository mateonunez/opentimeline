import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

test('readiness requires every current migration, including gaps below the latest version', async () => {
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
  assert.ok(url)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  const schema = `ready_${randomUUID().replaceAll('-', '')}`,
    admin = new pg.Pool({ connectionString: url }),
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` }),
    app = await buildApp(pool)
  try {
    await admin.query(`CREATE SCHEMA ${schema}`)
    assert.equal((await app.inject('/health/live')).statusCode, 200)
    assert.equal((await app.inject('/health/ready')).statusCode, 503)
    assert.ok((await migrate(pool)) > 0)
    assert.equal(await migrate(pool), 0, 'A second run applies nothing')
    assert.equal((await app.inject('/health/ready')).statusCode, 200)
    const versions = await pool.query<{ version: number; applied_at: Date }>(
      'SELECT version,applied_at FROM schema_migrations ORDER BY version',
    )
    for (const row of versions.rows) {
      await pool.query('DELETE FROM schema_migrations WHERE version=$1', [row.version])
      const response = await app.inject('/health/ready')
      assert.equal(response.statusCode, 503, `Missing migration ${row.version} must prevent readiness`)
      assert.deepEqual(response.json(), { status: 'unavailable' })
      assert.equal((await app.inject('/health/live')).statusCode, 200)
      await pool.query('INSERT INTO schema_migrations(version,applied_at) VALUES($1,$2)', [row.version, row.applied_at])
    }
    // A newer additive marker does not hide a missing required version or reject a compatible schema.
    await pool.query('INSERT INTO schema_migrations(version) VALUES(999)')
    assert.equal((await app.inject('/health/ready')).statusCode, 200)
    await pool.query('DELETE FROM schema_migrations WHERE version=1')
    assert.equal((await app.inject('/health/ready')).statusCode, 503)
  } finally {
    await app.close()
    await pool.end()
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await admin.end()
  }
})
