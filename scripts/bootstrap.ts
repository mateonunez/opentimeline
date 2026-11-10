import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { database } from '@opentimeline/events/database'

const pool = database()
const slug = process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'
if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error('Use a lowercase organization slug.')
try {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query('SELECT pg_advisory_xact_lock(77432002)')
    const found = await db.query('SELECT id FROM organizations WHERE slug=$1', [slug])
    if (found.rowCount) {
      await db.query('ROLLBACK')
      console.log(`Organization ${slug} already exists. Credentials were not rotated.`)
    } else {
      const org = randomUUID(),
        actor = randomUUID(),
        token = `tln_${randomBytes(32).toString('base64url')}`
      await db.query('INSERT INTO organizations VALUES($1,$2,$3)', [
        org,
        slug,
        process.env.TIMELINE_ORG_NAME ?? 'OpenTimeline',
      ])
      await db.query('INSERT INTO actors VALUES($1,$2,$3)', [
        actor,
        process.env.TIMELINE_OWNER_NAME ?? 'Local owner',
        'human',
      ])
      await db.query('INSERT INTO memberships VALUES($1,$2,$3)', [org, actor, 'owner'])
      await db.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
        randomUUID(),
        org,
        actor,
        createHash('sha256').update(token).digest('hex'),
      ])
      await mkdir('.local', { recursive: true, mode: 0o700 })
      await writeFile(`.local/${slug}-owner.token`, `${token}\n`, { mode: 0o600, flag: 'wx' })
      await db.query('COMMIT')
      console.log(`Organization ${slug} created. Owner credential: .local/${slug}-owner.token (expires in 30 days).`)
    }
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
} finally {
  await pool.end()
}
