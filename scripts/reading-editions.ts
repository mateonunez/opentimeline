import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { database } from '@opentimeline/events/database'
import { createService } from '@opentimeline/events/service'
import { clientConfig } from '../apps/mcp/src/client-config.ts'
import { applyReadingEditions } from '../packages/events/src/reading-editions.ts'

const [manifestPath, planPath, mode] = process.argv.slice(2)
if (!manifestPath || !planPath || (mode && mode !== '--apply'))
  throw new Error('Usage: reading-editions.ts <own-client-mcp.json> <private-plan.json> [--apply]. Dry run by default.')
if (
  !process.env.DATABASE_URL ||
  !['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.DATABASE_URL).hostname)
)
  throw new Error('Reading-edition maintenance is local only.')
const config = await clientConfig(manifestPath)
const api = new URL(config.env.TIMELINE_API_URL)
if (
  api.protocol !== 'http:' ||
  !['localhost', '127.0.0.1', '[::1]'].includes(api.hostname) ||
  api.username ||
  api.password ||
  api.pathname !== '/' ||
  api.search ||
  api.hash
)
  throw new Error('Use the configured local client.')
const pool = database()
try {
  const result = await createService(pool).authenticate((await readFile(config.env.TIMELINE_TOKEN_FILE, 'utf8')).trim())
  if (!result.ok) throw result.error
  const expected = JSON.parse(await readFile(join(dirname(manifestPath), 'identity.json'), 'utf8'))
  if (
    result.value.actor.id !== expected.actorId ||
    result.value.organization.id !== expected.organizationId ||
    result.value.actor.agent?.instance !== expected.agent?.instance ||
    result.value.actor.agent?.client !== expected.agent?.client
  )
    throw new Error(
      'Credential identity does not match the adjacent client manifest. Stop instead of borrowing another identity.',
    )
  console.log(
    await applyReadingEditions(pool, result.value, JSON.parse(await readFile(planPath, 'utf8')), mode === '--apply'),
  )
} finally {
  await pool.end()
}
