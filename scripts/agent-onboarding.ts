import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { type AcpCommand, inspectAcp } from '../apps/ask-worker/src/acp.ts'
import { type AskJobConfig, loadJobs, validateJobs } from '../apps/ask-worker/src/job.ts'
import { createApi, WorkerError } from '../apps/ask-worker/src/worker.ts'
import { checkClient } from '../apps/mcp/src/check.ts'
import { McpRequestError } from '../apps/mcp/src/request-error.ts'
import { configureResponder } from './ask-responder.ts'
import { localUrl, setup } from './local-clients.ts'
import { inspectResponder, type RuntimeConfig, runtimeConfig } from './local-runtime.ts'

type Bridge = Awaited<ReturnType<typeof checkClient>>
type Responder = Awaited<ReturnType<typeof inspectResponder>>
type Check = {
  capability: string
  state: 'verified' | 'configured' | 'blocked' | 'not-tested'
  detail: string
  next?: string
}

/** Only execution choices belong in a profile; credentials and attribution come from the verified MCP identity. */
export function nativeProfile(value: unknown): { acp: AcpCommand; jobs: Record<string, AskJobConfig> } {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !['acp', 'jobs'].includes(key))
  )
    throw new WorkerError('INVALID_ONBOARDING_PROFILE')
  const profile = value as { acp: AcpCommand; jobs?: Record<string, AskJobConfig> }
  validateJobs({ answer: { ...profile.acp, protocol: 'acp', title: 'Answer', description: 'Native answer' } })
  validateJobs(profile.jobs ?? {})
  return { acp: profile.acp, jobs: profile.jobs ?? {} }
}

export async function prepareAgentOnboarding(
  client: string,
  profileFile: string,
  activate = false,
  directory = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(client) || client.length > 48) throw new WorkerError('INVALID_CLIENT')
  const profile = nativeProfile(JSON.parse(await readFile(resolve(profileFile), 'utf8')))
  await access(profile.acp.command, constants.X_OK)
  if (!(await stat(profile.acp.cwd)).isDirectory()) throw new WorkerError('INVALID_HARNESS_DIRECTORY')
  // These operator-declared programs negotiate capabilities/schema; no model prompt or test contribution is sent.
  await inspectAcp(profile.acp)
  const jobs = await loadJobs(profile.jobs)
  const runtimePath = resolve(directory, '.local/runtime.json')
  let runtime: RuntimeConfig
  try {
    runtime = await runtimeConfig(runtimePath)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
    runtime = {
      apiOrigin: localUrl(process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431'),
      webOrigin: localUrl(process.env.WEB_ORIGIN ?? 'http://127.0.0.1:4430'),
      responders: [],
    }
    await mkdir(resolve(directory, '.local'), { recursive: true, mode: 0o700 })
    await writeFile(runtimePath, `${JSON.stringify(runtime, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  }
  await setup(directory, runtime.apiOrigin, [client], () => {})
  const bridge = await checkClient(resolve(directory, `.local/clients/${client}/mcp.json`))
  await configureResponder(
    client,
    {
      apiUrl: runtime.apiOrigin,
      organizationId: bridge.organizationId,
      responsibleActorId: bridge.responsibleActorId,
      ...profile,
    },
    true,
    directory,
  )
  if (activate) {
    const config = JSON.parse(await readFile(resolve(directory, `.local/harnesses/${client}/worker.json`), 'utf8'))
    const api = createApi(runtime.apiOrigin, (await readFile(config.tokenFile, 'utf8')).trim())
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
    const slug = process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'
    if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new WorkerError('INVALID_ORGANIZATION')
    const owner = createApi(
      localUrl(runtime.apiOrigin),
      (await readFile(resolve(directory, `.local/${slug}-owner.token`), 'utf8')).trim(),
    )
    await owner(`people/${bridge.actorId}/ask`, { active: true }, 'PUT')
    for (const { name } of jobs) await owner(`people/${bridge.actorId}/ask/jobs/${name}`, { active: true }, 'PUT')
  }
  return ['answer', ...jobs.map((job) => job.name)]
}

/** One onboarding outcome; a connected bridge or heartbeat never proves an answer or artifact ran. */
export function onboardingChecks(bridge: Bridge, responder: Responder | undefined, capabilities: string[]) {
  const sameIdentity =
    responder?.state !== 'blocked' &&
    responder?.actorId === bridge.actorId &&
    responder?.organizationId === bridge.organizationId &&
    responder?.instance === bridge.instance &&
    responder?.responsibleActorId === bridge.responsibleActorId
  const checks: Check[] = [
    {
      capability: 'identity',
      state: 'verified',
      detail: `${bridge.instance} is connected to ${bridge.workspace}. Profile: ${bridge.profile}. Scopes: ${bridge.scopes?.join(', ') ?? 'membership defaults'}.`,
    },
  ]
  if (capabilities.length) {
    if (!responder)
      checks.push({
        capability: 'responder',
        state: 'blocked',
        detail: 'No responder is configured for this instance.',
        next: 'Run agent:onboard <client> --profile <private-profile.json> to prepare this instance’s native ACP responder and shared jobs under its own identity.',
      })
    else if (responder.state === 'blocked')
      checks.push({
        capability: 'responder',
        state: 'blocked',
        detail: `Responder check failed: ${responder.code}.`,
        next: 'Repair the declared configuration; do not rotate credentials or borrow another harness’s identity.',
      })
    else if (!sameIdentity)
      checks.push({
        capability: 'responder',
        state: 'blocked',
        detail: 'The responder does not match the verified agent identity.',
        next: 'Reconcile actor, organization, instance and responsible person before starting it.',
      })
    else
      checks.push({
        capability: 'responder',
        state: responder.state === 'recent-contact' ? 'verified' : 'blocked',
        detail:
          responder.state === 'recent-contact'
            ? 'The matching responder has recent contact.'
            : 'The matching responder has not connected recently.',
        ...(responder.state !== 'recent-contact'
          ? { next: 'Start the configured responder, then rerun this same onboarding check.' }
          : {}),
      })
    checks.push({
      capability: 'ask-permission',
      state: bridge.askEnabled ? 'configured' : 'blocked',
      detail: bridge.askEnabled
        ? 'Ask is enabled for this identity; execution is checked separately.'
        : 'Ask is paused or has not been enabled.',
      ...(!bridge.askEnabled
        ? {
            next: 'Its responsible person can enable Ask after the responder is configured. An explicit pause is preserved.',
          }
        : {}),
    })
    for (const name of capabilities.filter((name) => name !== 'answer')) {
      const job = bridge.jobs.find((job) => job.name === name)
      const declared = sameIdentity && responder?.jobs?.includes(name)
      checks.push({
        capability: name,
        state: declared && job?.enabled ? 'configured' : 'blocked',
        detail:
          !declared || !job
            ? 'The requested job is not declared by this responder.'
            : !job.enabled
              ? 'The declared job is not enabled.'
              : 'The requested job is declared and enabled; execution is checked separately.',
        ...(!declared || !job
          ? { next: 'Declare the shared job once in this instance’s operator-managed worker configuration.' }
          : !job.enabled
            ? { next: 'Its responsible person can enable this declared job in the agent profile.' }
            : {}),
      })
    }
    checks.push({
      capability: 'acceptance',
      state: 'not-tested',
      detail: 'This read-only check runs no model and publishes no test question.',
      next: 'Verify one bounded answer and each requested artifact through the same instance, then read back attribution and the actual files. A heartbeat alone is insufficient.',
    })
  }
  return {
    state: checks.some((check) => check.state === 'blocked')
      ? 'blocked'
      : capabilities.length
        ? 'acceptance-required'
        : 'connection-verified',
    checks,
    inference: false,
    canStart: Boolean(sameIdentity),
  }
}

export async function inspectAgentOnboarding(
  client: string,
  capabilities: string[],
  directory = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
) {
  if (
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(client) ||
    client.length > 48 ||
    capabilities.some((name) => !/^[a-z][a-z0-9-]{0,47}$/.test(name))
  )
    throw new Error('Name one configured client and valid requested capabilities.')
  const bridge = await checkClient(resolve(directory, `.local/clients/${client}/mcp.json`))
  let responder: Responder | undefined
  try {
    const runtime = await runtimeConfig(resolve(directory, '.local/runtime.json'))
    const entry = runtime.responders.find((entry) => entry.name === client)
    if (entry) responder = await inspectResponder(entry, runtime.apiOrigin)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return {
    client,
    actorId: bridge.actorId,
    instance: bridge.instance,
    workspace: bridge.workspace,
    profile: bridge.profile,
    scopes: bridge.scopes,
    ...onboardingChecks(bridge, responder, [...new Set(capabilities)]),
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: {
        capability: { type: 'string', multiple: true },
        'connection-only': { type: 'boolean' },
        json: { type: 'boolean' },
        profile: { type: 'string' },
        activate: { type: 'boolean' },
        start: { type: 'boolean' },
      },
    })
    if (
      positionals.length !== 1 ||
      (values['connection-only'] && (values.capability || values.profile || values.start)) ||
      (values.activate && !values.profile) ||
      (values.json && values.start) ||
      values.capability?.some((name) => !/^[a-z][a-z0-9-]{0,47}$/.test(name))
    )
      throw new Error(
        'Use agent:onboard <client> [--profile <file> [--activate]] [--start] [--capability <name> ... | --connection-only] [--json].',
      )
    const selected = values.profile
      ? await prepareAgentOnboarding(positionals[0], values.profile, values.activate)
      : undefined
    const result = await inspectAgentOnboarding(
      positionals[0],
      values['connection-only'] ? [] : (values.capability ?? selected ?? ['answer', 'video-recap', 'story-report']),
    )
    if (values.json) console.log(JSON.stringify(result, null, 2))
    else {
      console.log(`${result.client}: ${result.state} · ${result.instance}`)
      for (const check of result.checks)
        console.log(
          `${check.state} · ${check.capability}: ${check.detail}${check.next ? `\n  Next: ${check.next}` : ''}`,
        )
    }
    if (values.start && result.checks.some((check) => check.capability === 'responder' && check.state === 'verified')) {
      console.log(
        'The responder has recent contact; no second worker was started. Execution acceptance remains separate.',
      )
    } else if (values.start) {
      const config = await runtimeConfig(resolve(dirname(fileURLToPath(import.meta.url)), '../.local/runtime.json'))
      const entry = config.responders.find((entry) => entry.name === positionals[0])
      if (!entry || !result.canStart) throw new WorkerError('RESPONDER_NOT_VERIFIED')
      const worker = spawn(
        process.execPath,
        [
          '--conditions=development',
          resolve(dirname(fileURLToPath(import.meta.url)), '../apps/ask-worker/src/index.ts'),
          '--config',
          entry.config,
        ],
        { stdio: 'inherit' },
      )
      const stop = () => worker.kill('SIGTERM')
      process.once('SIGTERM', stop)
      process.once('SIGINT', stop)
      process.exitCode = await new Promise<number>((resolve, reject) => {
        worker.once('error', reject)
        worker.once('exit', (code) => resolve(code ?? 1))
      })
    } else if (result.state !== 'connection-verified') process.exitCode = 1
  } catch (cause) {
    const code =
      cause instanceof McpRequestError
        ? cause.details.code
        : cause instanceof WorkerError
          ? cause.code
          : 'ONBOARDING_FAILED'
    console.error(
      JSON.stringify({
        state: 'blocked',
        ...(cause instanceof McpRequestError && cause.details),
        code,
        detail:
          'Inspect the dedicated client manifest and local configuration. Existing identities and credentials were preserved; partial setup can be retried.',
      }),
    )
    process.exitCode = 1
  }
}
