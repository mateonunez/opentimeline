import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, link, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs, parseEnv } from 'node:util'
import type { Principal } from '@opentimeline/events'
import { renewTokenFile } from '@opentimeline/events/credential'
import { acpGenerator } from './acp.ts'
import { harnessGenerator, providerEnvironment, validateHarness } from './harness.ts'
import { loadJobs, validateJobs } from './job.ts'
import { jobInstructions, responderInstructions } from './prompt.ts'
import {
  askIsOff,
  createApi,
  createUpload,
  type Generate,
  localOrigin,
  processAsk,
  readPreparedAnswers,
  recoverPrepared,
  responderAlreadyRunningExit,
  WorkerError,
} from './worker.ts'

const { values } = parseArgs({
  options: { config: { type: 'string' }, once: { type: 'boolean' }, check: { type: 'boolean' } },
})
const controller = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => controller.abort())
let ownership: DatabaseSync | undefined

async function bindSpool(directory: string, origin: string, principal: Principal) {
  const identity = JSON.stringify([origin, principal.organization.id, principal.actor.id])
  const binding = resolve(directory, '.responder-identity')
  const existing = await readFile(binding, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (existing === null) {
    await readPreparedAnswers(directory, principal.actor.id)
    const pending = resolve(directory, `.responder-identity.${randomUUID()}.tmp`)
    try {
      await writeFile(pending, identity, { flag: 'wx', mode: 0o600 })
      // Link only a complete identity. Another starter may bind the same spool first.
      await link(pending, binding).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
    } finally {
      await rm(pending, { force: true })
    }
  }
  if ((existing ?? (await readFile(binding, 'utf8'))) !== identity) throw new WorkerError('SPOOL_IDENTITY_MISMATCH')
}

try {
  if (!values.config) throw new WorkerError('CONFIG_REQUIRED')
  const config = JSON.parse(await readFile(resolve(values.config), 'utf8'))
  if (
    ![config.tokenFile, config.personaFile, config.spoolDirectory].every(
      (v) => typeof v === 'string' && isAbsolute(v),
    ) ||
    (config.providerEnvFile !== undefined &&
      (typeof config.providerEnvFile !== 'string' || !isAbsolute(config.providerEnvFile))) ||
    (config.providerEnvKeys !== undefined &&
      (!Array.isArray(config.providerEnvKeys) || config.providerEnvKeys.some((v: unknown) => typeof v !== 'string'))) ||
    (config.harness && config.acp) ||
    (!config.harness &&
      !config.acp &&
      (typeof config.providerEnvFile !== 'string' ||
        !isAbsolute(config.providerEnvFile) ||
        typeof config.model !== 'string' ||
        !config.model.trim() ||
        config.model.length > 160))
  )
    throw new WorkerError('INVALID_CONFIG')
  let token = (await readFile(config.tokenFile, 'utf8')).trim()
  if (!/^tln_[A-Za-z0-9_-]{43}$/.test(token)) throw new WorkerError('INVALID_TOKEN')
  const api = createApi(config.apiUrl, () => token, controller.signal)
  // Long-running responders renew their own credential near expiry, at start and then hourly; never during --check.
  let renewalCheckedAt = 0
  async function renew() {
    if (values.check || Date.now() - renewalCheckedAt < 60 * 60 * 1000) return
    renewalCheckedAt = Date.now()
    const result = await renewTokenFile({
      apiUrl: config.apiUrl,
      tokenFile: config.tokenFile,
      signal: controller.signal,
    })
    token = result.token
    if (result.renewed)
      console.log(
        JSON.stringify({ at: new Date().toISOString(), event: 'credential.renewed', expiresAt: result.expiresAt }),
      )
    else if (result.code && result.code !== 'RENEWAL_NOT_DUE')
      console.error(
        JSON.stringify({ at: new Date().toISOString(), event: 'credential.renewal_failed', code: result.code }),
      )
  }
  const me = await api<Principal>('me')
  if (
    me.organization.id !== config.organizationId ||
    me.actor.id !== config.actorId ||
    me.actor.kind !== 'agent' ||
    me.actor.active === false ||
    me.actor.role !== 'member' ||
    me.actor.agent?.responsible.id !== config.responsibleActorId ||
    me.actor.agent?.environment !== 'local'
  )
    throw new WorkerError('IDENTITY_MISMATCH')
  if (me.credential?.scopes && !me.credential.scopes.includes('respond')) throw new WorkerError('CREDENTIAL_SCOPE')
  const persona = await readFile(config.personaFile, 'utf8')
  if (Buffer.byteLength(persona) > 16000) throw new WorkerError('PERSONA_LIMIT')
  if (config.harness) {
    validateHarness(config.harness)
    await access(config.harness.command, constants.X_OK)
    if (!(await stat(config.harness.cwd)).isDirectory()) throw new WorkerError('INVALID_HARNESS_DIRECTORY')
  }
  if (config.acp) {
    validateJobs({ answer: { ...config.acp, protocol: 'acp', title: 'Answer', description: 'Native ACP answer' } })
    await access(config.acp.command, constants.X_OK)
    if (!(await stat(config.acp.cwd)).isDirectory()) throw new WorkerError('INVALID_HARNESS_DIRECTORY')
  }
  if (config.jobs !== undefined) validateJobs(config.jobs)
  const key =
    config.harness || config.acp
      ? undefined
      : parseEnv(await readFile(config.providerEnvFile, 'utf8')).OPENROUTER_API_KEY
  if (!config.harness && !config.acp && !key) throw new WorkerError('PROVIDER_KEY_REQUIRED')
  const harnessEnv =
    (config.harness || config.acp) && config.providerEnvFile
      ? await providerEnvironment(config.providerEnvFile, config.providerEnvKeys ?? [])
      : {}
  if (values.check) {
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        event: 'ask.worker.checked',
        actorId: me.actor.id,
        organizationId: me.organization.id,
        name: me.actor.name,
        responsibleActorId: me.actor.agent?.responsible.id,
        instance: me.actor.agent?.instance,
        askLastSeenAt: me.actor.askLastSeenAt ?? null,
        credential: me.credential ?? null,
        runtime: config.acp ? 'acp' : config.harness ? 'local-harness' : 'openrouter',
        jobs: Object.keys(config.jobs ?? {}),
        inference: false,
      }),
    )
  } else {
    await mkdir(config.spoolDirectory, { recursive: true, mode: 0o700 })
    await bindSpool(config.spoolDirectory, localOrigin(config.apiUrl), me)
    // Keep an OS-backed lock without storing job data. The OS releases it even after SIGKILL.
    ownership = new DatabaseSync(resolve(config.spoolDirectory, '.responder-lock.sqlite'))
    try {
      ownership.exec('BEGIN IMMEDIATE')
    } catch (cause) {
      const error = cause as { code?: string; errcode?: number }
      if (error.code === 'ERR_SQLITE_ERROR' && error.errcode === 5) throw new WorkerError('RESPONDER_ALREADY_RUNNING')
      throw cause
    }
    const generate: Generate = config.acp
      ? acpGenerator({ ...config.acp, env: { ...config.acp.env, ...harnessEnv } }, me.actor.name, persona)
      : config.harness
        ? harnessGenerator(
            { ...config.harness, env: { ...config.harness.env, ...harnessEnv } },
            me.actor.name,
            persona,
            controller.signal,
          )
        : async (context, question, job) => {
            const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
              method: 'POST',
              redirect: 'error',
              // A job's input can be a whole report (ADR 0035); the lease is kept while it is written.
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(job ? 120000 : 45000)]),
              headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
              body: JSON.stringify({
                model: config.model,
                max_completion_tokens: job ? 16000 : 1600,
                stream: false,
                reasoning: { effort: 'low' },
                messages: [
                  {
                    role: 'system',
                    content: job
                      ? jobInstructions(me.actor.name, persona, job)
                      : responderInstructions(me.actor.name, persona),
                  },
                  { role: 'user', content: `Question:\n${question}\n\nCaptured conversation evidence:\n${context}` },
                ],
              }),
            })
            if (!response.ok) throw new WorkerError('PROVIDER_UNAVAILABLE')
            const result = await response.json()
            const choice = result.choices?.[0]
            if (choice?.finish_reason !== 'stop' || typeof choice?.message?.content !== 'string')
              throw new WorkerError('INVALID_ANSWER')
            return choice.message.content
          }
    // Declaring replaces what Timeline lists, so a removed job disappears; enabling stays with the responsible person.
    // A delegated ACP agent is the model (ADR 0043): it gets the responder's provider keys, as the harness does.
    const jobs = (config.jobs ? await loadJobs(config.jobs) : []).map((job) =>
      job.protocol === 'acp' ? { ...job, env: { ...harnessEnv, ...job.env } } : job,
    )
    try {
      await api(
        'asks/jobs',
        {
          jobs: jobs.map(({ name, title, description, timeoutSeconds }) => ({
            name,
            title,
            description,
            ...(timeoutSeconds ? { timeoutSeconds } : {}),
          })),
        },
        'PUT',
      )
    } catch (cause) {
      if (jobs.length) throw cause
    }
    const runtime = {
      jobs,
      upload: createUpload(config.apiUrl, () => token, controller.signal),
      signal: controller.signal,
      waitForWork: !values.once,
    }
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        event: 'ask.worker.ready',
        jobs: jobs.map((j) => j.name),
        actorId: me.actor.id,
        runtime: config.acp ? 'acp' : config.harness ? 'local-harness' : 'openrouter',
        ...(config.acp || config.harness
          ? { command: (config.acp ?? config.harness).command }
          : { model: config.model }),
      }),
    )
    let recovered = false,
      waiting = false
    do {
      try {
        // Inside the loop: one answer the API refuses must not stop the worker, and with it the local runtime.
        if (!recovered) {
          await recoverPrepared(api, config.spoolDirectory, me.actor.id)
          recovered = true
        }
        await renew()
        const started = performance.now()
        const worked = await processAsk(api, generate, config.spoolDirectory, me.actor.id, runtime)
        if (!worked && !values.once) {
          const remaining = 10000 - (performance.now() - started)
          if (remaining > 0) await delay(remaining, undefined, { signal: controller.signal })
        }
      } catch (cause) {
        if (controller.signal.aborted) break
        if (askIsOff(cause) && !values.once) {
          if (!waiting)
            console.log(
              JSON.stringify({ at: new Date().toISOString(), event: 'ask.worker.waiting', actorId: me.actor.id }),
            )
          waiting = true
          await delay(60000, undefined, { signal: controller.signal }).catch(() => {})
          continue
        }
        waiting = false
        const code = cause instanceof WorkerError ? cause.code : 'WORKER_UNAVAILABLE'
        console.error(
          JSON.stringify({ at: new Date().toISOString(), event: 'ask.worker.error', actorId: me.actor.id, code }),
        )
        if (
          ['TIMELINE_HTTP_401', 'TIMELINE_HTTP_403', 'SPOOL_IDENTITY_MISMATCH', 'ANSWER_READBACK_MISMATCH'].includes(
            code,
          )
        )
          throw cause
        if (values.once) throw cause
        await delay(10000, undefined, { signal: controller.signal })
      }
    } while (!values.once && !controller.signal.aborted)
  }
} catch (cause) {
  const code = cause instanceof WorkerError ? cause.code : 'WORKER_START_FAILED'
  console.error(
    JSON.stringify({
      at: new Date().toISOString(),
      event: 'ask.worker.stopped',
      code,
    }),
  )
  if (!controller.signal.aborted)
    process.exitCode = code === 'RESPONDER_ALREADY_RUNNING' ? responderAlreadyRunningExit : 1
} finally {
  ownership?.close()
}
