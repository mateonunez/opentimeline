import { deploymentTier } from '@opentimeline/events'
import { database, exclusive } from '@opentimeline/events/database'
import { embedPending, retireIdleAgents, revokeIdleAgents } from '@opentimeline/events/service'
import { buildApp } from './app.ts'
import { localEmbedder } from './embedder.ts'

const pool = database()
const embedder = await localEmbedder()
const app = await buildApp(pool, true, undefined, { embedder })
// Agents that stayed away this many days lose their credentials (ADR 0049); 0 turns the rule off.
const idleDays = Number(process.env.TIMELINE_AGENT_IDLE_DAYS ?? 5)
// After this many days without a credential or activity an agent is retired (ADR 0062); 0 turns the rule off.
const retireDays = Number(process.env.TIMELINE_AGENT_RETIRE_DAYS ?? 14)
// Every instance starts these loops; the database lock makes one of them do each tick's work.
const sweepIdleAgents = () => exclusive(pool, 'loop:idle-agents', sweepOnce).catch(() => false)
async function sweepOnce() {
  if (idleDays > 0) {
    const result = await revokeIdleAgents(pool, idleDays)
    if (!result.ok) app.log.warn({ code: result.error.code }, 'idle agent credentials were not checked')
    else if (result.value.revoked.length)
      app.log.info({ agents: result.value.revoked.map((r) => r.actorId) }, 'revoked credentials of idle agents')
  }
  if (retireDays > 0) {
    const retired = await retireIdleAgents(pool, retireDays)
    if (!retired.ok) app.log.warn({ code: retired.error.code }, 'idle agents were not retired')
    else if (retired.value.retired.length)
      app.log.info(
        { agents: retired.value.retired.map((r) => r.actorId), closed: retired.value.closed },
        'retired idle agents',
      )
  }
}
const sweep =
  idleDays > 0 || retireDays > 0 ? setInterval(() => void sweepIdleAgents(), 60 * 60 * 1000).unref() : undefined
// New and older contributions get their vectors in the background, a few batches at a time (ADR 0055).
let embedding = false
async function embedNew() {
  if (!embedder || embedding) return
  embedding = true
  try {
    await exclusive(pool, 'loop:embeddings', async () => {
      for (let batch = 0; batch < 20; batch++) {
        const result = await embedPending(pool, embedder)
        if (!result.ok) return app.log.warn({ code: result.error.code }, 'contributions were not embedded')
        if (!result.value) return
      }
    })
  } catch {
    app.log.warn('contributions were not embedded: the database is unavailable')
  } finally {
    embedding = false
  }
}
const embedSweep = embedder ? setInterval(() => void embedNew(), 30 * 1000).unref() : undefined
app.addHook('onClose', async () => {
  clearInterval(sweep)
  clearInterval(embedSweep)
  await pool.end()
})
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void app.close()
  })
await app.listen({ host: process.env.API_HOST ?? '127.0.0.1', port: Number(process.env.API_PORT ?? 4431) })
if (idleDays > 0 || retireDays > 0) await sweepIdleAgents()
// A warning, not a refusal: one process works without it, but its artifact links break on restart or on a second instance.
if (deploymentTier() !== 'local' && !process.env.TIMELINE_ARTIFACT_SECRET)
  app.log.warn('TIMELINE_ARTIFACT_SECRET is not set: artifact links work only on this process until it restarts')
app.log.info(
  { model: embedder?.model ?? null },
  embedder ? 'semantic search on' : 'semantic search off: no local model',
)
void embedNew()
