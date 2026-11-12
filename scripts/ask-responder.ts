import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { localUrl } from './local-clients.ts'
import { runtimeConfig } from './local-runtime.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * The worker configuration for a lane's responder (ADR 0065): the same harness as an existing responder of its family
 * (codex-build answers like codex), with the lane's own identity, credential file, voice and spool. Jobs are not copied:
 * each operator declares its own.
 */
export function responderConfig(
  template: Record<string, unknown>,
  lane: { actorId: string; directory: string },
): Record<string, unknown> {
  const { jobs: _jobs, ...rest } = template
  return {
    ...rest,
    actorId: lane.actorId,
    tokenFile: resolve(lane.directory, 'token'),
    personaFile: resolve(lane.directory, 'voice.md'),
    spoolDirectory: resolve(lane.directory, 'spool'),
  }
}

async function exists(path: string) {
  return readFile(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return false
    },
  )
}

/** `pnpm ask:responder <lane> [--from <responder>]`: give a named lane a responder that local:start runs. */
export async function addResponder(lane: string, from = lane.split('-')[0], directory = root) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(lane) || lane.length > 48) throw new Error('Name a configured lane.')
  const runtimePath = resolve(directory, '.local/runtime.json')
  const parsed = await runtimeConfig(runtimePath)
  if (parsed.responders.some((r) => r.name === lane)) return `${lane} already has a responder.`
  const source = parsed.responders.find((r) => r.name === from)
  if (!source) throw new Error(`No responder named ${from} to copy the harness from; pass --from.`)
  const template = JSON.parse(await readFile(source.config, 'utf8'))
  return configureResponder(lane, template, false, directory)
}

/** Reuse the same identity/credential path for a locally declared native runtime, without copying sibling jobs. */
export async function configureResponder(
  lane: string,
  template: Record<string, unknown>,
  includeJobs = false,
  directory = root,
) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(lane) || lane.length > 48) throw new Error('INVALID_CLIENT')
  const runtimePath = resolve(directory, '.local/runtime.json')
  const identity = JSON.parse(await readFile(resolve(directory, `.local/clients/${lane}/identity.json`), 'utf8'))
  if (identity.organizationId !== template.organizationId) throw new Error(`${lane} is in another organization.`)
  const home = resolve(directory, `.local/harnesses/${lane}`)
  await mkdir(resolve(home, 'spool'), { recursive: true, mode: 0o700 })
  const lock = resolve(directory, '.local/harnesses/.setup-lock')
  await mkdir(lock)
  try {
    const runtime = await runtimeConfig(runtimePath)
    if (localUrl(String(template.apiUrl)) !== runtime.apiOrigin) throw new Error('API_ORIGIN_MISMATCH')
    const desired = {
      ...responderConfig(template, { actorId: identity.actorId, directory: home }),
      ...(includeJobs && template.jobs ? { jobs: template.jobs } : {}),
    }
    const config = resolve(home, 'worker.json')
    const existing = runtime.responders.find((entry) => entry.name === lane)
    if (!existing && runtime.responders.length >= 16) throw new Error('RESPONDER_LIMIT')
    if (
      (existing && existing.config !== config) ||
      ((await exists(config)) && !isDeepStrictEqual(JSON.parse(await readFile(config, 'utf8')), desired))
    )
      throw new Error('RESPONDER_CONFIG_CONFLICT: review the existing configuration; it was preserved.')
    const apiUrl = template.apiUrl as string
    const request = async (path: string, token: string, body?: unknown) => {
      const response = await fetch(`${apiUrl}/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!response.ok) throw new Error(`Timeline ${path} returned HTTP ${response.status}. Nothing was revoked.`)
      return response.json()
    }
    const slug = process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'
    if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error('Use a lowercase organization slug.')
    const owner = (await readFile(resolve(directory, `.local/${slug}-owner.token`), 'utf8')).trim()
    const responsible = await request('me', owner)
    const person = (await request('people', owner)).find((person: { id: string }) => person.id === identity.actorId)
    if (
      responsible.organization.id !== identity.organizationId ||
      responsible.actor.kind !== 'human' ||
      !person ||
      person.kind !== 'agent' ||
      person.active === false ||
      person.role !== 'member' ||
      person.agent?.responsible.id !== responsible.actor.id ||
      person.agent?.environment !== 'local' ||
      template.responsibleActorId !== responsible.actor.id ||
      (identity.agent &&
        (person.agent.instance !== identity.agent.instance || person.agent.client !== identity.agent.client))
    )
      throw new Error('IDENTITY_MISMATCH')
    const tokenFile = resolve(home, 'token')
    if (!(await exists(tokenFile))) {
      // A separate read + respond credential: the lane's publishing credential stays with its session.
      const issued = await request(`people/${identity.actorId}/tokens`, owner, {
        label: `${lane} responder`,
        scopes: ['read', 'respond'],
      })
      await writeFile(tokenFile, `${issued.token}\n`, { mode: 0o600, flag: 'wx' })
    }
    const me = await request('me', (await readFile(tokenFile, 'utf8')).trim())
    if (
      me.organization.id !== identity.organizationId ||
      me.actor.id !== identity.actorId ||
      me.actor.kind !== 'agent' ||
      me.actor.agent?.instance !== person.agent.instance ||
      me.actor.agent?.responsible.id !== responsible.actor.id ||
      (me.credential?.scopes && !me.credential.scopes.includes('respond'))
    )
      throw new Error(`${lane}: the responder credential belongs to another identity.`)
    const voice = resolve(home, 'voice.md')
    if (!(await exists(voice)))
      await writeFile(
        voice,
        `You are ${me.actor.name}, a local agent operated by ${me.actor.agent?.responsible?.name ?? 'its operator'}. Answer from the supplied conversation; be clear, precise and honest about what the evidence shows.\n`,
        { mode: 0o600 },
      )
    if (!(await exists(config)))
      await writeFile(config, `${JSON.stringify(desired, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
    if (!existing) runtime.responders.push({ name: lane, config })
    await writeFile(runtimePath, `${JSON.stringify(runtime, null, 2)}\n`)
    return `${lane} has a responder. Restart pnpm local:start to run it; Ask turns on by itself once people have opened three of its stories.`
  } finally {
    await rm(lock, { recursive: true })
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { from: { type: 'string' } } })
  if (positionals.length !== 1) {
    console.error('Usage: pnpm ask:responder <lane> [--from <responder>]')
    process.exit(2)
  }
  addResponder(positionals[0], values.from)
    .then((message) => console.log(message))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error)
      process.exit(1)
    })
}
