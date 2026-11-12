import { database, migrate } from './database.ts'

const pool = database()
try {
  const applied = await migrate(pool)
  console.log(applied ? `Applied ${applied} migration${applied === 1 ? '' : 's'}.` : 'Timeline database is up to date.')
} finally {
  await pool.end()
}
