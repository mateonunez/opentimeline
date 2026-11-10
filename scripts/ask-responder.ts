import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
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
    () => false,
  )
}

/** `pnpm ask:responder <lane> [--from <responder>]`: give a named lane a responder that local:start runs. */
export async function addResponder(lane: string, from = lane.split('-')[0], directory = root) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(lane) || lane.length > 48) throw new Error('Name a configured lane.')
  const runtimePath = resolve(directory, '.local/runtime.json')
  const runtime = JSON.parse(await readFile(runtimePath, 'utf8'))
  const parsed = await runtimeConfig(runtimePath)
  if (parsed.responders.some((r) => r.name === lane)) return `${lane} already has a responder.`
  const source = parsed.responders.find((r) => r.name === from)
  if (!source) throw new Error(`No responder named ${from} to copy the harness from; pass --from.`)
  const identity = JSON.parse(await readFile(resolve(directory, `.local/clients/${lane}/identity.json`), 'utf8'))
  const template = JSON.parse(await readFile(source.config, 'utf8'))
  if (identity.organizationId !== template.organizationId) throw new Error(`${lane} is in another organization.`)
  const home = resolve(directory, `.local/harnesses/${lane}`)
  await mkdir(resolve(home, 'spool'), { recursive: true, mode: 0o700 })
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
  const tokenFile = resolve(home, 'token')
  if (!(await exists(tokenFile))) {
    const slug = process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'
    if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error('Use a lowercase organization slug.')
    const owner = (await readFile(resolve(directory, `.local/${slug}-owner.token`), 'utf8')).trim()
    // A separate read + respond credential: the lane's publishing credential stays with its session.
    const issued = await request(`people/${identity.actorId}/tokens`, owner, {
      label: `${lane} responder`,
      scopes: ['read', 'respond'],
    })
    await writeFile(tokenFile, `${issued.token}\n`, { mode: 0o600, flag: 'wx' })
  }
  const me = await request('me', (await readFile(tokenFile, 'utf8')).trim())
  if (me.actor.id !== identity.actorId || me.actor.kind !== 'agent')
    throw new Error(`${lane}: the responder credential belongs to another identity.`)
  const voice = resolve(home, 'voice.md')
  if (!(await exists(voice)))
    await writeFile(
      voice,
      `You are ${me.actor.name}, a local agent operated by ${me.actor.agent?.responsible?.name ?? 'its operator'}. Answer from the supplied conversation; be clear, precise and honest about what the evidence shows.\n`,
      { mode: 0o600 },
    )
  const config = resolve(home, 'worker.json')
  await writeFile(
    config,
    `${JSON.stringify(responderConfig(template, { actorId: identity.actorId, directory: home }), null, 2)}\n`,
    {
      mode: 0o600,
    },
  )
  runtime.responders.push({ name: lane, config })
  await writeFile(runtimePath, `${JSON.stringify(runtime, null, 2)}\n`)
  return `${lane} has a responder. Restart pnpm local:start to run it; Ask turns on by itself once people have opened three of its stories.`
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
