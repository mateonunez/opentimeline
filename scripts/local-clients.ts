import { constants } from 'node:fs'
import { access, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { delimiter, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const harnesses: Record<string, string> = {
  fx: 'fx',
  codex: 'Codex',
  claude: 'Claude',
  cursor: 'Cursor',
  hermes: 'Hermes',
  opencode: 'OpenCode',
}
/** Named agents that are not executables on PATH, e.g. TIMELINE_AGENT_CLIENTS="scout=Scout,builder=Builder". */
const named = Object.fromEntries(
  (process.env.TIMELINE_AGENT_CLIENTS ?? '')
    .split(',')
    .map((pair) => pair.split('=').map((part) => part.trim()))
    .filter(
      ([id, name]) =>
        id && name && id.length <= 48 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) && !Object.hasOwn(harnesses, id),
    ),
)
/** Systems report signals only (ADR 0031), e.g. TIMELINE_SYSTEM_CLIENTS="watcher=Session watcher". */
const systems = Object.fromEntries(
  (process.env.TIMELINE_SYSTEM_CLIENTS ?? '')
    .split(',')
    .map((pair) => pair.split('=').map((part) => part.trim()))
    .filter(([id, name]) => id && name && /^[a-z][a-z0-9]{0,23}$/.test(id) && !Object.hasOwn(harnesses, id)),
)
const display: Record<string, string> = { ...harnesses, ...named, ...systems }
const scopesOf = (client: string) =>
  Object.hasOwn(systems, client) ? ['read', 'signal'] : ['read', 'publish', 'participate']
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const clients = Object.keys(display)

function clientDetails(entry: string) {
  if (Object.hasOwn(named, entry)) return { client: entry, name: `${display[entry]} (local)` }
  const [client, ...suffix] = entry.split('-')
  if (entry.length > 64 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(entry) || !Object.hasOwn(display, client))
    throw new Error(`Choose a supported harness (${clients.join(', ')}) and an optional named lane.`)
  if (Object.hasOwn(systems, client) && suffix.length) throw new Error(`${client}: a system has no named lanes.`)
  return {
    client,
    name: Object.hasOwn(systems, client)
      ? display[client]
      : suffix.length
        ? `${display[client]} · ${suffix.join('-')}`
        : `${display[client]} (local)`,
  }
}

export async function discoverClients(path = process.env.PATH ?? '') {
  const found: string[] = []
  for (const client of Object.keys(harnesses)) {
    for (const directory of path.split(delimiter).filter(Boolean)) {
      const executable = resolve(directory, client)
      try {
        await access(executable, constants.X_OK)
        if (!(await stat(executable)).isFile()) continue
        found.push(client)
        break
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      }
    }
  }
  return found
}

export function requestedClients(args: string[]) {
  const selected: string[] = []
  for (let i = 0; i < args.length; i += 2) {
    if (args[i] !== '--client' || !args[i + 1])
      throw new Error('Use --client <harness-or-lane>, repeatable; omit it for local discovery.')
    clientDetails(args[i + 1])
    selected.push(args[i + 1])
  }
  return args.length ? [...new Set(selected)] : undefined
}

export function localUrl(value: string) {
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Local clients require a loopback API origin without credentials, path or query.')
  return url.origin
}

export function serverConfig(client: string, directory = root, apiUrl = 'http://127.0.0.1:4431') {
  clientDetails(client)
  return {
    command: process.execPath,
    args: ['--conditions=development', resolve(directory, 'apps/mcp/src/index.ts')],
    env: {
      TIMELINE_API_URL: localUrl(apiUrl),
      ...(process.env.WEB_ORIGIN && { TIMELINE_WEB_ORIGIN: process.env.WEB_ORIGIN }),
      TIMELINE_TOKEN_FILE: resolve(directory, `.local/clients/${client}/token`),
      TIMELINE_MCP_PROFILE: 'contributor',
    },
  }
}

export function harnessConfigs(server: ReturnType<typeof serverConfig>) {
  return {
    'mcp.json': `${JSON.stringify({ mcpServers: { opentimeline: server } }, null, 2)}\n`,
    // Codex hands a server only its own env; forward what names the lane (ADR 0086).
    'codex.toml': `[mcp_servers.opentimeline]\ncommand = ${JSON.stringify(server.command)}\nargs = ${JSON.stringify(server.args)}\nenv_vars = ["TIMELINE_LANE", "TMUX", "TMUX_PANE", "PATH"]\n[mcp_servers.opentimeline.env]\n${Object.entries(
      server.env,
    )
      .map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
      .join('\n')}\n`,
    'opencode.json': `${JSON.stringify({ $schema: 'https://opencode.ai/config.json', mcp: { opentimeline: { type: 'local', command: [server.command, ...server.args], environment: server.env, enabled: true } } }, null, 2)}\n`,
    // JSON is valid YAML. This is a mergeable MCP fragment, not an entire Hermes profile.
    'hermes.yaml': `${JSON.stringify({ mcp_servers: { opentimeline: server } }, null, 2)}\n`,
  }
}

async function json(path: string) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function setup(
  directory = root,
  apiUrl = 'http://127.0.0.1:4431',
  requested?: string[],
  log = console.log,
) {
  apiUrl = localUrl(apiUrl)
  const selected = [...new Set(requested ?? (await discoverClients()))]
  for (const entry of selected) clientDetails(entry)
  if (!selected.length) {
    log('No executable local harness found. Use --client for an explicitly configured integration or named lane.')
    return
  }
  const slug = process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error('Use a lowercase organization slug.')
  const home = resolve(directory, '.local/clients')
  await mkdir(home, { recursive: true, mode: 0o700 })
  const lock = resolve(home, '.setup-lock')
  await mkdir(lock)
  try {
    const owner = (await readFile(resolve(directory, `.local/${slug}-owner.token`), 'utf8')).trim()
    async function request(path: string, token: string, body?: unknown, method = body ? 'POST' : 'GET') {
      const response = await fetch(`${apiUrl}/v1/${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!response.ok)
        throw new Error(`Timeline ${path} returned HTTP ${response.status}. No credentials were rotated.`)
      return response.json()
    }
    const ownerIdentity = await request('me', owner)
    if (ownerIdentity.actor.kind !== 'human')
      throw new Error('Local clients require a human responsible for the instance.')
    const people = await request('people', owner)
    for (const entry of selected) {
      const { client, name } = clientDetails(entry)
      const dir = resolve(home, entry)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const manifestPath = resolve(dir, 'identity.json')
      let identity = await json(manifestPath)
      if (!identity) {
        if (people.some((person: { name: string }) => person.name === name))
          throw new Error(
            `${name} already exists without a local identity record. Recover it explicitly in Manage; do not create a duplicate.`,
          )
        const person = await request('people', owner, {
          name,
          kind: 'agent',
          role: 'member',
          agent: {
            responsibleActorId: ownerIdentity.actor.id,
            client,
            instance: `${entry}-${ownerIdentity.actor.id.slice(0, 8)}`,
            environment: 'local',
            project: process.env.TIMELINE_AGENT_PROJECT ?? 'OpenTimeline',
          },
        })
        identity = { actorId: person.id, organizationId: ownerIdentity.organization.id, name }
        await writeFile(manifestPath, `${JSON.stringify(identity, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
      }
      if (identity.organizationId !== ownerIdentity.organization.id)
        throw new Error(`${client}: organization changed; preserve the previous credentials.`)
      const current = people.find((person: { id: string }) => person.id === identity.actorId)
      if (current && !current.agent)
        await request(
          `people/${identity.actorId}/identity`,
          owner,
          {
            agent: {
              responsibleActorId: ownerIdentity.actor.id,
              client,
              instance: `${entry}-${ownerIdentity.actor.id.slice(0, 8)}`,
              environment: 'local',
              project: process.env.TIMELINE_AGENT_PROJECT ?? 'OpenTimeline',
            },
          },
          'PATCH',
        )
      const tokenFile = resolve(dir, 'token')
      let token: string
      try {
        token = (await readFile(tokenFile, 'utf8')).trim()
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        const issued = await request(`people/${identity.actorId}/tokens`, owner, {
          label: `${entry} ${Object.hasOwn(systems, client) ? 'signals' : 'publishing'}`,
          scopes: scopesOf(client),
        })
        token = issued.token
        await writeFile(tokenFile, `${token}\n`, { mode: 0o600, flag: 'wx' })
      }
      const me = await request('me', token).catch((error: Error) => {
        if (!error.message.includes('HTTP 401')) throw error
        throw new Error(
          `${entry}: Timeline rejected the saved credential in .local/clients/${entry}/token (HTTP 401: expired or revoked). ` +
            'No credentials were rotated. To replace it, its responsible person moves that file aside and reruns this setup.',
        )
      })
      if (
        me.actor.id !== identity.actorId ||
        me.organization.id !== identity.organizationId ||
        me.actor.role !== 'member' ||
        me.actor.kind !== 'agent' ||
        me.actor.agent?.responsible.id !== ownerIdentity.actor.id ||
        me.actor.agent?.client !== client ||
        me.actor.agent?.environment !== 'local' ||
        (me.credential?.scopes && scopesOf(client).some((scope) => !me.credential.scopes.includes(scope)))
      )
        throw new Error(`${client}: credential identity or role mismatch.`)
      const agent = {
        client: me.actor.agent.client,
        instance: me.actor.agent.instance,
        environment: me.actor.agent.environment,
        responsibleActorId: me.actor.agent.responsible.id,
      }
      if (identity.agent && !isDeepStrictEqual(identity.agent, agent))
        throw new Error(`${entry}: agent attribution changed; review it before updating the manifest.`)
      if (!identity.agent)
        await writeFile(manifestPath, `${JSON.stringify({ ...identity, agent }, null, 2)}\n`, { mode: 0o600 })
      if (Object.hasOwn(systems, client)) {
        log(
          `${identity.name}: system configured (${identity.actorId}); send with pnpm signals:send .local/clients/${entry}`,
        )
        continue
      }
      const server = serverConfig(entry, directory, apiUrl)
      for (const [file, content] of Object.entries(harnessConfigs(server)))
        await writeFile(resolve(dir, file), content, { mode: 0o600 })
      // JSON is valid YAML; Hermes reads this isolated profile without any other capabilities.
      if (client === 'hermes')
        await writeFile(
          resolve(dir, 'config.yaml'),
          `${JSON.stringify({ mcp_servers: { opentimeline: server }, plugins: { enabled: [] }, agent: { max_turns: 8 } }, null, 2)}\n`,
          { mode: 0o600 },
        )
      log(`${identity.name}: configured (${identity.actorId}); config .local/clients/${entry}/mcp.json`)
    }
  } finally {
    await rm(lock, { recursive: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await setup(root, process.env.TIMELINE_API_URL, requestedClients(process.argv.slice(2)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Local client setup failed.')
    process.exitCode = 1
  }
}
