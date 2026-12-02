import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { mkdir, readFile, rm, statfs, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, isAbsolute, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { askClaimWaitMs, credentialRenewal } from '@opentimeline/events'
import { localOrigin } from '../apps/ask-worker/src/worker.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const exec = promisify(execFile)
export interface RuntimeConfig {
  apiOrigin: string
  webOrigin: string
  responders: { name: string; config: string }[]
}
export async function runtimeConfig(path: string): Promise<RuntimeConfig> {
  const value = JSON.parse(await readFile(path, 'utf8'))
  if (
    !Array.isArray(value.responders) ||
    value.responders.length > 16 ||
    value.responders.some(
      (r: { name?: unknown; config?: unknown }) =>
        !r ||
        typeof r.name !== 'string' ||
        !/^[a-z][a-z0-9-]{0,47}$/.test(r.name) ||
        typeof r.config !== 'string' ||
        !isAbsolute(r.config),
    ) ||
    new Set(value.responders.map((r: { name: string }) => r.name)).size !== value.responders.length ||
    new Set(value.responders.map((r: { config: string }) => r.config)).size !== value.responders.length
  )
    throw new Error('INVALID_RUNTIME_CONFIG: use unique names and absolute responder config paths (maximum 16).')
  return {
    apiOrigin: localOrigin(value.apiOrigin),
    webOrigin: localOrigin(value.webOrigin),
    responders: value.responders,
  }
}
export async function health(origin: string, path: string) {
  try {
    // Never follows a redirect; a signed-out web page answers by redirecting to /login, which still means it is up.
    const response = await fetch(`${localOrigin(origin)}${path}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    })
    if (path === '/health/ready')
      return response.ok && (await response.json()).status === 'ready' ? 'ready' : 'unavailable'
    return response.ok || (response.status >= 300 && response.status < 400) ? 'ready' : 'unavailable'
  } catch {
    return 'unreachable'
  }
}
export async function inspectResponder(entry: RuntimeConfig['responders'][number], apiOrigin: string) {
  try {
    const config = JSON.parse(await readFile(entry.config, 'utf8'))
    if (localOrigin(config.apiUrl) !== apiOrigin) throw new Error('API_ORIGIN_MISMATCH')
    const { stdout } = await exec(
      process.execPath,
      ['--conditions=development', 'apps/ask-worker/src/index.ts', '--config', entry.config, '--check'],
      { cwd: root, timeout: 15000, maxBuffer: 32000 },
    )
    const checked = JSON.parse(stdout.trim())
    if (checked.event !== 'ask.worker.checked' || checked.inference !== false) throw new Error('INVALID_CHECK_RECEIPT')
    const age = Date.now() - Date.parse(checked.askLastSeenAt)
    return {
      name: entry.name,
      state: age >= 0 && age < 90000 ? 'recent-contact' : 'unconfirmed',
      actorId: checked.actorId,
      instance: checked.instance,
      organizationId: checked.organizationId,
      responsibleActorId: checked.responsibleActorId,
      jobs: checked.jobs ?? [],
      runtime: checked.runtime,
      credential: checked.credential,
      askLastSeenAt: checked.askLastSeenAt,
    }
  } catch (cause) {
    const error = cause as Error & { stdout?: string; stderr?: string }
    const code = `${error.stdout ?? ''}\n${error.stderr ?? ''}`
      .split('\n')
      .flatMap((line) => {
        try {
          const item = JSON.parse(line)
          return typeof item.code === 'string' && /^[A-Z0-9_]+$/.test(item.code) ? [item.code] : []
        } catch {
          return []
        }
      })
      .at(-1)
    return {
      name: entry.name,
      state: 'blocked',
      code: code ?? (error.message === 'API_ORIGIN_MISMATCH' ? error.message : 'CONFIG_CHECK_FAILED'),
    }
  }
}
/**
 * Another checkout's app can answer on the same ports. When this checkout has an owner credential, the API counts as
 * its own only if it accepts that credential. shortcut: without a credential (setup not run yet) nothing is compared.
 */
export async function ownApi(origin: string, directory = root) {
  const slug = process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'
  let token: string
  try {
    token = (
      await readFile(resolve(directory, process.env.TIMELINE_TOKEN_FILE ?? `.local/${slug}-owner.token`), 'utf8')
    ).trim()
  } catch {
    return true
  }
  try {
    const response = await fetch(`${localOrigin(origin)}/v1/me`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    })
    return response.status !== 401
  } catch {
    return false
  }
}
export async function inspectRuntime(config: RuntimeConfig, directory = root) {
  const [ready, web, space] = await Promise.all([
    health(config.apiOrigin, '/health/ready'),
    health(config.webOrigin, '/'),
    statfs(root),
  ])
  const api = ready === 'ready' && !(await ownApi(config.apiOrigin, directory)) ? 'another-checkout' : ready
  // A responder check needs the API; without it every responder would look blocked.
  const responders: Awaited<ReturnType<typeof inspectResponder>>[] =
    api === 'ready'
      ? await Promise.all(config.responders.map((entry) => inspectResponder(entry, config.apiOrigin)))
      : config.responders.map((entry) => ({ name: entry.name, state: 'waiting-for-api', code: 'API_NOT_READY' }))
  return {
    api: { origin: config.apiOrigin, state: api },
    web: { origin: config.webOrigin, state: web },
    responders,
    disk: { availableBytes: space.bavail * space.bsize, releaseReserveBytes: 5 * 1024 ** 3 },
    inference: false,
  }
}
/** Responders renew their own credential once they are running inside the renewal window. */
export function renewalNote(expiresAt: string, now = Date.now(), renewAfter?: string) {
  const day = 24 * 60 * 60 * 1000
  if (Date.parse(expiresAt) <= now) return ' · EXPIRED: issue a new credential; a running worker cannot renew it'
  const opens = renewAfter ? Date.parse(renewAfter) : Date.parse(expiresAt) - credentialRenewal.windowDays * day
  return now >= opens
    ? ' · renews automatically while its worker runs'
    : ` · renewal opens in ${Math.ceil((opens - now) / day)} days`
}
function printStatus(status: Awaited<ReturnType<typeof inspectRuntime>>) {
  console.log(
    `Disk: ${(status.disk.availableBytes / 1024 ** 3).toFixed(1)} GiB free${status.disk.availableBytes < status.disk.releaseReserveBytes ? ' · release rehearsal needs at least 5 GiB' : ''}`,
  )
  console.log(`Timeline API: ${status.api.state} · ${status.api.origin}`)
  console.log(`Timeline web: ${status.web.state} · ${status.web.origin}`)
  for (const r of status.responders)
    console.log(`${r.name}: ${r.state}${r.instance ? ` · ${r.instance}` : ''}${r.code ? ` · ${r.code}` : ''}`)
  for (const responder of status.responders)
    if (responder.credential)
      console.log(
        `  ${responder.name} access: ${responder.credential.scopes?.join(', ') ?? 'unrestricted membership'} · expires ${responder.credential.expiresAt}${renewalNote(responder.credential.expiresAt, Date.now(), responder.credential.renewAfter)}`,
      )
  if (!status.responders.length) console.log('No responders configured. Add explicit entries to .local/runtime.json.')
  console.log('Contact is observed polling, not a model-availability guarantee. Checks perform no inference.')
}
async function unusedPort(origin: string) {
  const url = new URL(origin),
    server = createServer()
  await new Promise<void>((done, reject) =>
    server
      .once('error', reject)
      .listen(Number(url.port || (url.protocol === 'https:' ? 443 : 80)), url.hostname.replaceAll(/[[\]]/g, ''), done),
  )
  await new Promise<void>((done) => server.close(() => done()))
}
export async function startRuntime(config: RuntimeConfig, directory = root) {
  const lock = resolve(directory, '.local/runtime-lock')
  await mkdir(dirname(lock), { recursive: true, mode: 0o700 })
  try {
    await mkdir(lock, { mode: 0o700 })
  } catch {
    throw new Error(
      'RUNTIME_LOCKED: inspect .local/runtime-lock/owner.json and run local:status. Remove a stale lock only after verifying its owner has exited.',
    )
  }
  const children: ChildProcess[] = []
  let stopping = false
  const stop = () => {
    stopping = true
    for (const child of children)
      if (child.pid && child.exitCode === null) {
        try {
          process.kill(-child.pid, 'SIGTERM')
        } catch {}
      }
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  function launch(args: string[], env = process.env) {
    const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', detached: true, env })
    children.push(child)
    child.on('error', stop)
    child.on('exit', () => {
      if (!stopping) {
        process.exitCode = 1
        stop()
      }
    })
  }
  try {
    await writeFile(
      resolve(lock, 'owner.json'),
      JSON.stringify({
        pid: process.pid,
        startedAt: new Date().toISOString(),
        apiOrigin: config.apiOrigin,
        webOrigin: config.webOrigin,
      }),
      { mode: 0o600, flag: 'wx' },
    )
    let status = await inspectRuntime(config, directory)
    printStatus(status)
    if (status.api.state === 'unreachable' && status.web.state === 'unreachable') {
      if (status.disk.availableBytes < 1024 ** 3)
        throw new Error(
          'DISK_RESERVE: free at least 1 GiB before starting the development app. No cache or data was removed.',
        )
      await unusedPort(config.apiOrigin)
      await unusedPort(config.webOrigin)
      const api = new URL(config.apiOrigin)
      if (api.protocol !== 'http:' || api.hostname !== '127.0.0.1' || new URL(config.webOrigin).protocol !== 'http:')
        throw new Error('Custom origins need an explicitly managed app. Start it, then rerun local:start.')
      launch(['--conditions=development', '--env-file-if-exists=.env', 'scripts/dev.mjs'], {
        ...process.env,
        API_HOST: '127.0.0.1',
        API_PORT: api.port || '80',
        TIMELINE_API_URL: config.apiOrigin,
        WEB_ORIGIN: config.webOrigin,
      })
      for (let n = 0; n < 60 && !stopping; n++) {
        if (
          (await health(config.apiOrigin, '/health/ready')) === 'ready' &&
          (await health(config.webOrigin, '/')) === 'ready'
        )
          break
        await delay(500)
      }
      status = await inspectRuntime(config, directory)
    }
    if (stopping) return
    if (status.api.state === 'another-checkout')
      throw new Error(
        `ANOTHER_CHECKOUT: ${config.apiOrigin} rejects this checkout's owner credential: another checkout's app, or an expired credential. Set TIMELINE_API_URL, API_PORT and WEB_ORIGIN in .env to free ports.`,
      )
    if (status.api.state !== 'ready' || status.web.state !== 'ready')
      throw new Error('APP_NOT_READY: inspect local:status and pnpm local:setup. Existing processes were preserved.')
    const blocked = status.responders.find((responder) => responder.state === 'blocked')
    if (blocked) throw new Error(`${blocked.name}: ${blocked.code}. No credential was rotated.`)
    // A contact seconds old can belong to a worker that was just stopped. Contact is recorded at most every 30 s and an
    // idle worker can wait one claim window before advancing it. Leave 5 s for the request to complete.
    let stale = new Set<string>()
    if (status.responders.some((responder) => responder.state === 'recent-contact')) {
      const waitMs = 30000 + askClaimWaitMs + 5000
      console.log(`Waiting ${waitMs / 1000} s to confirm that recently seen responders are still running…`)
      await delay(waitMs)
      const again = await Promise.all(config.responders.map((entry) => inspectResponder(entry, config.apiOrigin)))
      stale = new Set(
        status.responders
          .filter((r, index) => r.state === 'recent-contact' && again[index].askLastSeenAt === r.askLastSeenAt)
          .map((r) => r.name),
      )
    }
    for (const [index, responder] of status.responders.entries()) {
      if (responder.state === 'recent-contact' && !stale.has(responder.name)) {
        console.log(`${responder.name}: reusing a running responder; not owned by this command.`)
        continue
      }
      if (stale.has(responder.name)) console.log(`${responder.name}: last contact did not advance; it is not running.`)
      console.log(`${responder.name}: starting configured responder. Explicit queued Ask requests may run inference.`)
      launch(['--conditions=development', 'apps/ask-worker/src/index.ts', '--config', config.responders[index].config])
    }
    console.log(`Open ${config.webOrigin}. Ctrl+C stops only processes started here.`)
    if (!children.length) return
    while (!stopping) await delay(250)
  } finally {
    stop()
    for (let n = 0; n < 20 && children.some((child) => child.exitCode === null && child.signalCode === null); n++)
      await delay(250)
    for (const child of children)
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {}
      }
    await rm(lock, { recursive: true })
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { config: { type: 'string' }, json: { type: 'boolean' } },
    })
    const action = positionals[0] ?? 'status'
    if (!['status', 'start'].includes(action) || positionals.length > 1 || (action === 'start' && values.json))
      throw new Error('Use local:status [--json] or local:start, with optional --config <private manifest>.')
    let config: RuntimeConfig
    try {
      config = await runtimeConfig(resolve(values.config ?? '.local/runtime.json'))
    } catch (cause) {
      if (values.config || (cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
      config = {
        apiOrigin: localOrigin(process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431'),
        webOrigin: localOrigin(process.env.WEB_ORIGIN ?? 'http://127.0.0.1:4430'),
        responders: [],
      }
    }
    if (action === 'start') await startRuntime(config)
    else {
      const status = await inspectRuntime(config)
      if (values.json) console.log(JSON.stringify(status, null, 2))
      else printStatus(status)
      if (
        status.api.state !== 'ready' ||
        status.web.state !== 'ready' ||
        status.responders.some((r) => r.state !== 'recent-contact')
      )
        process.exitCode = 1
    }
  } catch (cause) {
    console.error(cause instanceof Error ? cause.message : 'LOCAL_RUNTIME_FAILED')
    process.exitCode = 1
  }
}
