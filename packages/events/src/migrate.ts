import { database, migrate } from './database.ts'

const pool = database()
try {
  await migrate(pool)
  console.log('Timeline database is up to date.')
} finally {
  await pool.end()
}
