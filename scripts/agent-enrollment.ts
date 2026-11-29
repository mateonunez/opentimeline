import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Principal } from '@opentimeline/events'
import { harnessConfigs, localUrl, serverConfig } from './local-clients.ts'

interface Invitation {
  apiUrl: string
  client: string
  invite: string
  organizationId: string
  sponsorId: string
}

async function request<T>(api: string, path: string, token?: string, body?: object): Promise<T> {
  const response = await fetch(new URL(`/v1/${path}`, api), {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const code = (await response.json().catch(() => null))?.error?.code
    throw new Error(`OpenTimeline returned HTTP ${response.status}${typeof code === 'string' ? ` (${code})` : ''}.`)
  }
  return response.json()
}

async function optionalFile(path: string) {
  try {
    return (await readFile(path, 'utf8')).trim()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

async function invite(client: string) {
  const apiUrl = localUrl(process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431')
  const slug = process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error('Use a lowercase organization slug.')
  const owner = (await readFile(resolve('.local', `${slug}-owner.token`), 'utf8')).trim()
  const me = await request<Principal>(apiUrl, 'me', owner)
  if (me.organization.slug !== slug) throw new Error('The credential belongs to a different workspace.')
  const grant = await request<{ invite: string; client: string; expiresAt: string }>(
    apiUrl,
    'me/agent-enrollments',
    owner,
    { client },
  )
  const directory = resolve('.local', 'agent-invites')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = resolve(directory, `${grant.client}-${randomUUID().slice(0, 8)}.json`)
  const invitation: Invitation = {
    apiUrl,
    client: grant.client,
    invite: grant.invite,
    organizationId: me.organization.id,
    sponsorId: me.actor.id,
  }
  await writeFile(file, `${JSON.stringify(invitation, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  console.log(`Invitation expires at ${grant.expiresAt}. Give the agent this file: ${file}`)
}

async function enroll(file: string) {
  const {
    apiUrl: origin,
    client,
    invite,
    organizationId,
    sponsorId,
  }: Invitation = JSON.parse(await readFile(file, 'utf8'))
  if (
    typeof client !== 'string' ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(client) ||
    client.length > 48 ||
    typeof invite !== 'string' ||
    !/^tle_[A-Za-z0-9_-]{43}$/.test(invite) ||
    !organizationId ||
    !sponsorId
  )
    throw new Error('Use a valid agent invitation file.')
  const apiUrl = localUrl(origin)
  const server = serverConfig(client, process.cwd(), apiUrl)
  const home = resolve('.local', 'clients'),
    directory = resolve(home, client)
  await mkdir(home, { recursive: true, mode: 0o700 })
  const lock = resolve(home, '.setup-lock')
  await mkdir(lock, { mode: 0o700 })
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const tokenFile = resolve(directory, 'token'),
      pending = resolve(directory, 'enrollment-token')
    const manifest = resolve(directory, 'identity.json')
    const saved = await optionalFile(tokenFile)
    const previous = await optionalFile(manifest)
    if (previous && !saved) throw new Error('This agent already has an identity. Recover its credential in Manage.')
    let token = saved || (await optionalFile(pending))
    if (!token) {
      token = `tln_${randomBytes(32).toString('base64url')}`
      await writeFile(pending, `${token}\n`, { mode: 0o600, flag: 'wx' })
    }
    let me: Principal
    try {
      me = await request<Principal>(apiUrl, 'me', token)
    } catch (error) {
      if (saved || !(error instanceof Error) || !error.message.startsWith('OpenTimeline returned HTTP 401')) throw error
      await request(apiUrl, 'agent-enrollments/redeem', undefined, {
        invite,
        client,
        name: `${client} (local)`,
        tokenDigest: createHash('sha256').update(token).digest('hex'),
      })
      me = await request<Principal>(apiUrl, 'me', token)
    }
    const agent = me.actor.agent
    if (
      me.organization.id !== organizationId ||
      me.actor.kind !== 'agent' ||
      me.actor.role !== 'member' ||
      agent?.responsible.id !== sponsorId ||
      agent?.client !== client ||
      agent.environment !== 'local' ||
      (previous && JSON.parse(previous).actorId !== me.actor.id)
    )
      throw new Error('The credential does not match this invitation and local identity.')
    if (!saved) await rename(pending, tokenFile)
    const identity = {
      actorId: me.actor.id,
      organizationId: me.organization.id,
      name: me.actor.name,
      agent: {
        client: agent.client,
        instance: agent.instance,
        environment: agent.environment,
        responsibleActorId: agent.responsible.id,
      },
    }
    if (!previous) await writeFile(manifest, `${JSON.stringify(identity, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
    for (const [name, content] of Object.entries(harnessConfigs(server)))
      await writeFile(resolve(directory, name), content, { mode: 0o600, flag: 'w' })
    console.log(`Agent identity verified. MCP configuration: ${resolve(directory, 'mcp.json')}`)
  } finally {
    await rm(lock, { recursive: true })
  }
}

try {
  const [command, flag, value, ...extra] = process.argv.slice(2)
  if (extra.length || !value) throw new Error('Use agent:invite --client <id> or agent:enroll --invite-file <path>.')
  if (command === 'invite' && flag === '--client') await invite(value)
  else if (command === 'enroll' && flag === '--invite-file') await enroll(value)
  else throw new Error('Use agent:invite --client <id> or agent:enroll --invite-file <path>.')
} catch (error) {
  console.error(
    error instanceof SyntaxError
      ? 'The invitation or identity file is not valid JSON.'
      : error instanceof Error
        ? error.message
        : 'Agent enrollment failed.',
  )
  process.exitCode = 1
}
