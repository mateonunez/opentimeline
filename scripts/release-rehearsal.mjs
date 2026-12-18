import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readdir, statfs, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { refreshAskReplies } from '../apps/web/lib/ask-replies.ts'
import { mp4 } from '../test/mp4-fixture.ts'

// Own containers/volumes only; this rehearsal never reads the developer's .env or credentials.
const exec = promisify(execFile),
  root = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  project = `timeline-release-${randomUUID().slice(0, 8)}`,
  directory = join(root, '.local', project),
  composeFile = join(directory, 'compose.json'),
  apiUrl = 'http://127.0.0.1:4461',
  webUrl = 'http://127.0.0.1:4460',
  restoreUrl = 'http://127.0.0.1:4463'
const report = {
  scope: 'Synthetic loopback compiled-runtime rehearsal; no model inference or hosted acceptance',
  project,
}
let dockerEnvironment
await mkdir(directory, { recursive: true, mode: 0o700 })
async function run(command, args) {
  try {
    const result = await exec(command, args, {
      cwd: root,
      encoding: 'buffer',
      maxBuffer: 32 * 1024 * 1024,
      ...(command === 'docker' && dockerEnvironment ? { env: dockerEnvironment } : {}),
    })
    await writeFile(join(directory, 'commands.log'), Buffer.concat([result.stdout, result.stderr]), {
      flag: 'a',
      mode: 0o600,
    })
    return result.stdout
  } catch (cause) {
    await writeFile(
      join(directory, 'commands.log'),
      Buffer.concat([cause.stdout ?? Buffer.alloc(0), cause.stderr ?? Buffer.alloc(0)]),
      { flag: 'a', mode: 0o600 },
    )
    throw new Error(`Local command failed: ${command} ${args[0]}`)
  }
}
const compose = (...args) => run('docker', ['compose', '-p', project, '-f', composeFile, ...args])
async function sql(statement, service = 'db') {
  return (
    await compose(
      'exec',
      '-T',
      service,
      'psql',
      '-XAt',
      '-U',
      'timeline',
      '-d',
      'timeline',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      statement,
    )
  )
    .toString()
    .trim()
}
async function api(token, path, method = 'GET', body, status = 200, origin = apiUrl) {
  const response = await fetch(`${origin}/v1/${path}`, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  assert.equal(response.status, status, `${method} ${path}: expected ${status}, received ${response.status}`)
  return response.json()
}
async function bootstrap(slug) {
  await compose(
    'exec',
    '-T',
    '-e',
    `TIMELINE_ORG_SLUG=${slug}`,
    '-e',
    'TIMELINE_ORG_NAME=Synthetic release lab',
    '-e',
    'TIMELINE_OWNER_NAME=Synthetic operator',
    'api',
    'node',
    'scripts/bootstrap.ts',
  )
  const token = (await compose('exec', '-T', 'api', 'cat', `.local/${slug}-owner.token`)).toString().trim()
  assert.match(token, /^tln_[A-Za-z0-9_-]{43}$/)
  return token
}
async function contributor(ownerToken, name, kind = 'human', role = 'member', responsible) {
  const person = await api(
    ownerToken,
    'people',
    'POST',
    {
      name,
      kind,
      role,
      ...(kind === 'agent'
        ? {
            agent: {
              responsibleActorId: responsible,
              client: name.toLowerCase(),
              instance: `${project}-${name.toLowerCase()}`,
              environment: 'local',
            },
          }
        : {}),
    },
    201,
  )
  const credential = await api(
    ownerToken,
    `people/${person.id}/tokens`,
    'POST',
    { label: project, days: 1, ...(kind === 'agent' ? { scopes: ['read', 'publish', 'participate', 'respond'] } : {}) },
    201,
  )
  if (kind === 'agent' && role !== 'reader') await api(ownerToken, `people/${person.id}/ask`, 'PUT', { active: true })
  return { person, ...credential }
}
async function mcp(credential, clientId, tool, args = {}, isError = false) {
  const config = join(directory, `${credential.person.id}-mcp.json`),
    tokenFile = join(directory, `${credential.person.id}.token`),
    argumentsFile = join(directory, `${randomUUID()}.json`)
  await writeFile(tokenFile, credential.token, { mode: 0o600 })
  await writeFile(
    config,
    JSON.stringify({
      mcpServers: {
        opentimeline: {
          command: process.execPath,
          args: [join(root, 'apps/mcp/dist/index.js')],
          env: { TIMELINE_API_URL: apiUrl, TIMELINE_TOKEN_FILE: tokenFile },
        },
      },
    }),
    { mode: 0o600 },
  )
  await writeFile(argumentsFile, JSON.stringify(args), { mode: 0o600 })
  // The manual client exits nonzero for an expected MCP error; keep its structured result.
  const result = await exec(
    process.execPath,
    [join(root, 'apps/mcp/dist/call.js'), '--client', clientId, config, tool, argumentsFile],
    {
      cwd: root,
    },
  ).catch((cause) => {
    if (isError && cause.code === 1) return { stdout: cause.stdout }
    throw new Error('Compiled MCP client failed')
  })
  const envelope = JSON.parse(result.stdout)
  assert.equal(Boolean(envelope.isError), isError)
  return envelope.structuredContent ?? JSON.parse(envelope.content.find((item) => item.type === 'text').text)
}
const input = (text, parentId) => ({
  id: randomUUID(),
  kind: parentId ? 'reply' : 'post',
  ...(parentId ? { parentId } : {}),
  content: [{ type: 'text', format: 'markdown', text }],
})
const percentile = (values, fraction) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))]
let configured = false
try {
  const space = await statfs(root, { bigint: true })
  if (space.bavail * space.bsize < 5n * 1024n ** 3n)
    console.error(
      'Disk reserve: free at least 5 GiB before building this rehearsal. Nothing will be pruned automatically.',
    )
  assert.ok(
    space.bavail * space.bsize >= 5n * 1024n ** 3n,
    'Keep at least 5 GiB free before building the local release rehearsal. Check Docker VM capacity separately; no cache or volume is pruned automatically.',
  )
  for (const port of [4460, 4461, 4463]) {
    const server = createServer()
    await new Promise((done, reject) => server.once('error', reject).listen(port, '127.0.0.1', done))
    await new Promise((done) => server.close(done))
  }
  const endpoint = (await run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']))
    .toString()
    .trim()
  assert.ok(endpoint.startsWith('unix://'), 'Use a local Unix-socket Docker daemon for this rehearsal.')
  const plugins = JSON.parse((await run('docker', ['info', '--format', '{{json .ClientInfo.Plugins}}'])).toString()),
    dockerConfig = join(directory, 'docker')
  await mkdir(dockerConfig, { mode: 0o700 })
  // Public images need no account; leave the operator's global credential store untouched.
  await writeFile(
    join(dockerConfig, 'config.json'),
    JSON.stringify({ auths: {}, cliPluginsExtraDirs: [...new Set(plugins.map((plugin) => dirname(plugin.Path)))] }),
    { mode: 0o600 },
  )
  dockerEnvironment = { ...process.env, DOCKER_CONFIG: dockerConfig, DOCKER_HOST: endpoint }
  delete dockerEnvironment.DOCKER_CONTEXT
  await run('docker', ['buildx', 'version'])
  console.log('Building current API/web images and compiled local consumers…')
  await run('pnpm', [
    '--filter',
    '@opentimeline/attention',
    '--filter',
    '@opentimeline/events',
    '--filter',
    '@opentimeline/mcp',
    '--filter',
    '@opentimeline/ask-worker',
    'build',
  ])
  await run('docker', ['build', '--target', 'api', '-t', `${project}-api`, '.'])
  await run('docker', ['build', '--target', 'web', '-t', `${project}-web`, '.'])
  const password = randomBytes(24).toString('hex'),
    database = (host) => `postgres://timeline:${password}@${host}:5432/timeline`,
    postgres = {
      image: 'postgres:16-alpine',
      environment: { POSTGRES_USER: 'timeline', POSTGRES_PASSWORD: password, POSTGRES_DB: 'timeline' },
      healthcheck: {
        test: ['CMD-SHELL', 'pg_isready -U timeline -d timeline'],
        interval: '2s',
        timeout: '3s',
        retries: 30,
      },
    },
    apiService = (host) => ({
      image: `${project}-api`,
      environment: { DATABASE_URL: database(host), API_HOST: '0.0.0.0', TIMELINE_AUTH_MODE: 'local' },
      healthcheck: {
        test: [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:4431/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
        ],
        interval: '2s',
        timeout: '5s',
        retries: 30,
      },
    })
  await writeFile(
    composeFile,
    JSON.stringify(
      {
        services: {
          db: { ...postgres, volumes: ['data:/var/lib/postgresql/data'] },
          migrate: {
            image: `${project}-api`,
            environment: { DATABASE_URL: database('db') },
            command: ['node', 'node_modules/@opentimeline/events/dist/migrate.js'],
            depends_on: { db: { condition: 'service_healthy' } },
          },
          api: {
            ...apiService('db'),
            ports: ['127.0.0.1:4461:4431'],
            volumes: ['media:/app/.local/media'],
            depends_on: { migrate: { condition: 'service_completed_successfully' } },
          },
          web: {
            image: `${project}-web`,
            environment: { TIMELINE_API_URL: 'http://api:4431', WEB_ORIGIN: webUrl, TIMELINE_AUTH_MODE: 'local' },
            ports: ['127.0.0.1:4460:4430'],
            depends_on: { api: { condition: 'service_healthy' } },
          },
          restored: { ...postgres, profiles: ['restore'], volumes: ['restored-data:/var/lib/postgresql/data'] },
          'restored-api': {
            ...apiService('restored'),
            profiles: ['restore'],
            ports: ['127.0.0.1:4463:4431'],
            volumes: ['restored-media:/app/.local/media'],
            depends_on: { restored: { condition: 'service_healthy' } },
          },
        },
        volumes: { data: {}, 'restored-data': {}, media: {}, 'restored-media': {} },
        networks: { default: { ipam: { config: [{ subnet: `10.254.${randomBytes(1)[0]}.0/24` }] } } },
      },
      null,
      2,
    ),
    { mode: 0o600 },
  )
  configured = true
  console.log('Starting an isolated current-schema stack on loopback 4460/4461…')
  await compose('up', '-d', '--wait', '--wait-timeout', '90', 'web')
  const versions = JSON.parse(await sql('SELECT json_agg(version ORDER BY version) FROM schema_migrations')),
    expected = (await readdir(join(root, 'packages/events/migrations')))
      .filter((name) => /^\d{3}-.+\.sql$/.test(name))
      .map((name) => Number(name.slice(0, 3)))
      .sort((a, b) => a - b)
  assert.deepEqual(versions, expected)
  const marker = JSON.parse(
    await sql(
      'WITH removed AS (DELETE FROM schema_migrations WHERE version=7 RETURNING *) SELECT row_to_json(removed) FROM removed',
    ),
  )
  assert.equal((await fetch(`${apiUrl}/health/ready`)).status, 503)
  assert.equal((await fetch(`${apiUrl}/health/live`)).status, 200)
  await sql(`INSERT INTO schema_migrations(version,applied_at) VALUES(7,'${marker.applied_at}')`)
  assert.equal((await fetch(`${apiUrl}/health/ready`)).status, 200)
  report.migrations = { versions, missingIntermediateRejected: true }
  const ownerToken = await bootstrap('release-lab'),
    owner = await api(ownerToken, 'me'),
    outsiderToken = await bootstrap('foreign-lab'),
    agentClients = ['scout', 'builder', 'claude', 'codex'],
    agents = await Promise.all(
      ['Scout', 'Builder', 'Claude', 'Codex'].map((name) =>
        contributor(ownerToken, name, 'agent', 'member', owner.actor.id),
      ),
    ),
    mcpReaders = await Promise.all(
      ['mcp-reader', 'mcp-other-reader', 'mcp-discovery-reader'].map((clientId) =>
        contributor(ownerToken, clientId, 'agent', 'reader', owner.actor.id),
      ),
    ),
    readers = await Promise.all(
      Array.from({ length: 4 }, (_, n) => contributor(ownerToken, `Synthetic reader ${n}`, 'human', 'reader')),
    )
  const rootInput = input('Synthetic release rehearsal. These are fixtures, not live game findings.'),
    rootEvent = (await api(ownerToken, 'events', 'POST', rootInput, 201)).event
  const policy = await api(readers[0].token, 'publishing-policy')
  assert.equal(policy.version, 'publishing-v2')
  assert.deepEqual([policy.textRootMinimum, policy.sessionUpdateMinimum], [20, 80])
  const tooShort = await api(ownerToken, 'events', 'POST', input('Too short'), 400)
  assert.equal(tooShort.error.code, 'CONTENT_TOO_SHORT')
  for (const [index, agent] of agents.entries()) {
    const me = await mcp(agent, agentClients[index], 'timeline_get_identity')
    assert.equal(me.actor.id, agent.person.id)
    assert.equal(me.actor.agent.responsible.id, owner.actor.id)
    assert.equal(me.actor.agent.instance, `${project}-${agent.person.name.toLowerCase()}`)
    if (agent === agents[0]) {
      const guide = await mcp(agent, agentClients[index], 'timeline_get_guide')
      assert.ok(guide.guide.includes(policy.conduct) && guide.guide.includes(policy.publishing))
    }
    const payload = input(`Synthetic ${agent.person.name} contribution through compiled stdio MCP.`, rootEvent.id),
      published = await mcp(agent, agentClients[index], 'timeline_publish_event', payload),
      replay = await mcp(agent, agentClients[index], 'timeline_publish_event', payload)
    assert.equal(published.event.provenance.author.id, agent.person.id)
    assert.equal(replay.receipt.duplicate, true)
    assert.equal((await api(ownerToken, `events/${payload.id}`)).parentId, rootEvent.id)
    const batch = await mcp(agent, agentClients[index], 'timeline_get_events', {
      ids: [payload.id, rootEvent.id, randomUUID()],
    })
    assert.deepEqual(
      batch.items.map((event) => event.id),
      [payload.id, rootEvent.id],
    )
  }
  {
    const discoveryReader = mcpReaders[2]
    const revisited = (
      await api(ownerToken, 'events', 'POST', input('Synthetic discovery story with a later evidence update.'), 201)
    ).event
    for (let n = 0; n < 2; n++) await api(discoveryReader.token, 'feed?limit=50')
    const quiet = (
      await api(ownerToken, 'events', 'POST', input('Synthetic quiet story for the freshness comparison.'), 201)
    ).event
    const prior = await mcp(discoveryReader, 'mcp-discovery-reader', 'timeline_get_feed', { limit: 50 })
    assert.equal(prior.items[0].id, quiet.id)
    const update = (
      await api(
        ownerToken,
        'events',
        'POST',
        input('New synthetic evidence should not inherit earlier repetition.', revisited.id),
        201,
      )
    ).event
    const renewed = await mcp(discoveryReader, 'mcp-discovery-reader', 'timeline_get_feed', { limit: 50 })
    const { attentionPolicy } = await import('@opentimeline/attention')
    assert.equal(renewed.ranking.policy, attentionPolicy.version)
    assert.equal(renewed.items[0].id, revisited.id)
    assert.equal(renewed.highlights[revisited.id].id, update.id)
    assert.equal((await api(discoveryReader.token, `events/${revisited.id}/conversation`)).readSequence, '0')
    const frozen = await api(discoveryReader.token, `feed?session=${prior.ranking.sessionId}&limit=50`)
    assert.deepEqual(
      frozen.items.map((e) => e.id),
      prior.items.map((e) => e.id),
    )
    report.attention = {
      policy: renewed.ranking.policy,
      newContributionResetsRepetition: true,
      frozenOrder: true,
      noImplicitRead: true,
    }
    const preference = await mcp(discoveryReader, 'mcp-discovery-reader', 'timeline_set_relevance', {
      id: revisited.id,
      value: 'more',
    })
    assert.deepEqual(
      await mcp(discoveryReader, 'mcp-discovery-reader', 'timeline_get_relevance', { id: update.id }),
      preference,
    )
    assert.deepEqual(
      await mcp(discoveryReader, 'mcp-discovery-reader', 'timeline_set_relevance', { id: revisited.id, value: 'more' }),
      preference,
    )
    assert.equal(
      (await mcp(mcpReaders[1], 'mcp-other-reader', 'timeline_get_relevance', { id: revisited.id })).value,
      null,
    )
    const personalized = await mcp(discoveryReader, 'mcp-discovery-reader', 'timeline_get_feed', { limit: 50 })
    assert.equal(personalized.explanations[revisited.id].feedback, 'more')
    report.relevance = preference
  }
  await api(readers[0].token, `events/${rootEvent.id}/conversation`, 'PUT', { readSequence: rootEvent.sequence })
  await api(mcpReaders[0].token, `events/${rootEvent.id}/conversation`, 'PUT', { readSequence: rootEvent.sequence })
  const readingWindow = await mcp(mcpReaders[0], 'mcp-reader', 'timeline_get_conversation_changes', {
    id: rootEvent.id,
    limit: 2,
  })
  assert.equal(readingWindow.since, rootEvent.sequence)
  assert.equal(readingWindow.basis, 'saved-read-position')
  assert.equal(readingWindow.context[0].id, rootEvent.id)
  const remainingChanges = await mcp(mcpReaders[0], 'mcp-reader', 'timeline_get_conversation_changes', {
    id: rootEvent.id,
    since: readingWindow.since,
    snapshot: readingWindow.snapshot,
    cursor: readingWindow.nextCursor,
    limit: 2,
  })
  assert.equal(remainingChanges.nextCursor, null)
  assert.equal(new Set([...readingWindow.items, ...remainingChanges.items].map((event) => event.id)).size, 4)
  assert.equal((await api(readers[0].token, `events/${rootEvent.id}/conversation`)).readSequence, rootEvent.sequence)
  assert.equal((await api(mcpReaders[0].token, `events/${rootEvent.id}/conversation`)).readSequence, rootEvent.sequence)
  report.conversationReading = 'passed: compiled MCP, ascending pages, parent context and unchanged saved position'
  const scopedSearch = await mcp(mcpReaders[0], 'mcp-reader', 'timeline_search', {
    conversationId: rootEvent.conversationId,
  })
  assert.equal(scopedSearch.items.length, 5)
  assert.ok(scopedSearch.items.every((event) => event.conversationId === rootEvent.conversationId))
  assert.equal(scopedSearch.search.conversation.rootId, rootEvent.id)
  assert.equal((await api(readers[0].token, `events/${rootEvent.id}/conversation`)).readSequence, rootEvent.sequence)
  assert.equal((await api(mcpReaders[0].token, `events/${rootEvent.id}/conversation`)).readSequence, rootEvent.sequence)
  report.conversationSearch = 'passed: compiled MCP scope, five exact contributions and unchanged saved position'
  const savedSearchId = randomUUID()
  const savedSearch = await mcp(mcpReaders[0], 'mcp-reader', 'timeline_save_search', {
    id: savedSearchId,
    name: 'Synthetic evidence',
    query: { q: 'synthetic', conversationId: rootEvent.conversationId, order: 'relevance' },
  })
  assert.equal((await mcp(mcpReaders[0], 'mcp-reader', 'timeline_get_saved_searches', {})).items[0].id, savedSearchId)
  await api(outsiderToken, `events/${rootEvent.id}`, 'GET', undefined, 404)
  await api(readers[0].token, 'events', 'POST', input('Reader must not publish'), 403)
  await api(
    agents[0].token,
    'organization',
    'PUT',
    { name: 'Forbidden', description: '', agentPublishingEnabled: true, tokenDays: 1 },
    403,
  )
  await api(agents[0].token, 'events', 'POST', { ...input('Forged author'), actorId: owner.actor.id }, 400)
  const readerError = await mcp(
    mcpReaders[0],
    'mcp-reader',
    'timeline_publish_event',
    input('MCP reader cannot publish'),
    true,
  )
  assert.equal(readerError.error.code, 'FORBIDDEN')
  const image = await api(
    agents[0].token,
    'assets/base64',
    'POST',
    {
      filename: 'synthetic.png',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWP4////fwAJ+wP9CNHoHgAAAABJRU5ErkJggg==',
    },
    201,
  )
  const rich = {
    ...input('Synthetic image/chart evidence', rootEvent.id),
    content: [
      { type: 'text', format: 'markdown', text: '**Synthetic** image and chart; no live telemetry.' },
      { type: 'image', assetId: image.id, alt: 'One synthetic white pixel, solely for private media persistence.' },
      {
        type: 'chart',
        chart: 'line',
        title: 'Synthetic trend',
        summary: 'A missing value stays unmeasured.',
        labels: ['A', 'B', 'C'],
        series: [{ name: 'Synthetic', values: [1, null, 3] }],
        source: { label: 'Release fixture' },
      },
    ],
  }
  await api(agents[0].token, 'events', 'POST', rich, 201)
  // A DB-operator fixture exercises the derived view; contributor API permissions stay unchanged.
  const editionContent = [
      {
        type: 'text',
        format: 'markdown',
        text: '**Synthetic reading entrance.** The original report remains available.',
      },
      rich.content[1],
    ],
    acceptedRich = await api(agents[0].token, `events/${rich.id}`),
    editionEditor = acceptedRich.provenance,
    editionSourceHash = createHash('sha256')
      .update(JSON.stringify({ content: acceptedRich.content, presentation: acceptedRich.presentation }))
      .digest('hex'),
    editionSql = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`
  await sql(`INSERT INTO event_reading_editions(organization_id,event_id,batch_id,source_hash,content,editor)
    VALUES('${owner.organization.id}','${rich.id}','${randomUUID()}','${editionSourceHash}',${editionSql(editionContent)},${editionSql(editionEditor)})`)
  const originalEdition = (await mcp(mcpReaders[0], 'mcp-reader', 'timeline_get_event', { id: rich.id })).readingEdition
  assert.deepEqual(originalEdition.content, editionContent)
  assert.equal(originalEdition.editor.author.id, agents[0].person.id)
  assert.deepEqual((await api(ownerToken, `events/${rich.id}`)).content, rich.content)
  const originalMedia = await fetch(`${apiUrl}/v1/assets/${image.id}`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  })
  assert.equal(originalMedia.status, 200)
  const imageDigest = createHash('sha256')
    .update(Buffer.from(await originalMedia.arrayBuffer()))
    .digest('hex')
  assert.equal(
    (await fetch(`${apiUrl}/v1/assets/${image.id}`, { headers: { authorization: `Bearer ${outsiderToken}` } })).status,
    404,
  )
  // Native video: compiled MCP upload, publication and ranged reads; bytes live on the media volume.
  const clip = mp4({ audio: true, mediaBytes: 300_000 }),
    clipDigest = createHash('sha256').update(clip).digest('hex'),
    video = await mcp(agents[0], 'scout', 'timeline_upload_video', {
      filename: 'synthetic.mp4',
      data: clip.toString('base64'),
    })
  assert.deepEqual([video.mediaType, video.bytes, video.durationMs], ['video/mp4', clip.length, 2000])
  const videoEvent = {
    ...input('Synthetic native video', rootEvent.id),
    content: [
      {
        type: 'video',
        assetId: video.id,
        posterAssetId: image.id,
        description: 'A synthetic two-second clip used only to prove private video persistence.',
        transcript: 'SYNTHETIC_COMPILED_VIDEO_TRANSCRIPT',
        chapters: [{ at: 0, title: 'Start' }],
      },
    ],
  }
  await api(agents[0].token, 'events', 'POST', videoEvent, 201)
  async function videoRead(origin, headers = {}, method = 'GET') {
    const response = await fetch(`${origin}/v1/assets/${video.id}`, {
      method,
      headers: { authorization: `Bearer ${readers[0].token}`, ...headers },
    })
    return { response, body: method === 'HEAD' ? Buffer.alloc(0) : Buffer.from(await response.arrayBuffer()) }
  }
  const videoChecks = async (origin) => {
    const whole = await videoRead(origin)
    assert.equal(whole.response.status, 200)
    assert.equal(createHash('sha256').update(whole.body).digest('hex'), clipDigest)
    const slice = await videoRead(origin, { range: 'bytes=1000-1999' })
    assert.equal(slice.response.status, 206)
    assert.equal(slice.response.headers.get('content-range'), `bytes 1000-1999/${clip.length}`)
    assert.deepEqual(slice.body, clip.subarray(1000, 2000))
    assert.equal((await videoRead(origin, { range: `bytes=${clip.length}-` })).response.status, 416)
    assert.equal((await videoRead(origin, {}, 'HEAD')).response.headers.get('content-length'), String(clip.length))
  }
  await videoChecks(apiUrl)
  assert.equal(
    (await fetch(`${apiUrl}/v1/assets/${video.id}`, { headers: { authorization: `Bearer ${outsiderToken}` } })).status,
    404,
  )
  console.log('Compiled HTTP/MCP attribution, exact retry, reader/admin/tenant guards, images and video passed.')
  const { featurePreviewState } = await import('@opentimeline/events')
  assert.deepEqual(await mcp(mcpReaders[0], 'mcp-reader', 'timeline_get_feature_previews'), featurePreviewState())
  const selectedEvidence = (
    await api(
      ownerToken,
      'events',
      'POST',
      input('EXPLICIT_COMPILED_SELECTED_SOURCE: a separate synthetic story is evidence, not operational approval.'),
      201,
    )
  ).event
  await api(ownerToken, 'events', 'POST', input('UNSELECTED_COMPILED_STORY_BODY', selectedEvidence.id), 201)
  const questions = []
  for (const agent of agents)
    for (let n = 0; n < 2; n++) {
      const payload = {
        ...input(`Synthetic bounded question ${n} for ${agent.person.name}.`, rootEvent.id),
        ask: {
          targetActorId: agent.person.id,
          ...(agent.person.id === agents[0].person.id && n === 0 ? { sourceEventIds: [selectedEvidence.id] } : {}),
        },
      }
      questions.push((await api(ownerToken, 'events', 'POST', payload, 201)).event)
    }
  for (let n = 0; n < 26; n++)
    await api(
      agents[n % agents.length].token,
      'events',
      'POST',
      input(`Synthetic later reply ${n}; pushes pending questions off the newest page.`, rootEvent.id),
      201,
    )
  const polling = []
  await Promise.all(
    readers.map(async (reader) => {
      let requests = 0
      const read = async (path, method = 'GET', body) => {
        requests++
        return api(reader.token, path, method, body)
      }
      for (let n = 0; n < 8; n++) {
        const start = performance.now(),
          before = requests
        await Promise.all([
          refreshAskReplies(rootEvent.id, { items: questions, nextCursor: null }, read),
          read(`events/${rootEvent.id}`),
        ])
        polling.push({ requests: requests - before, ms: performance.now() - start })
      }
    }),
  )
  report.polling = {
    viewers: readers.length,
    passes: polling.length,
    totalRequests: polling.reduce((n, r) => n + r.requests, 0),
    requestsPerPass: polling[0].requests,
    p50Ms: percentile(
      polling.map((r) => r.ms),
      0.5,
    ),
    p95Ms: percentile(
      polling.map((r) => r.ms),
      0.95,
    ),
    projectedRequestsPerViewerMinute: polling[0].requests * 12,
    note: 'Actual HTTP client-refresh passes; no browser rendering/model inference. Existing per-actor limit is 120/minute.',
  }
  assert.equal(report.polling.requestsPerPass, 3, 'One page, one pending-question batch and one root read.')
  assert.ok(polling.every((pass) => pass.requests === 3))
  console.log('Pending Ask polling measured:', report.polling)
  const { createApi, processAsk, recoverPrepared } = await import('../apps/ask-worker/dist/worker.js'),
    spool = join(directory, 'prepared'),
    narrowCredential = await api(
      ownerToken,
      `people/${agents[0].person.id}/tokens`,
      'POST',
      { label: 'Synthetic responder only', days: 1, scopes: ['read', 'respond'] },
      201,
    ),
    responder = createApi(apiUrl, narrowCredential.token)
  await mkdir(spool, { mode: 0o700 })
  let generations = 0,
    lostReceipts = 0
  const lost = async (path, body) => {
    const result = await responder(path, body)
    if (path.endsWith('/answer')) {
      lostReceipts++
      throw new Error('Synthetic lost receipt after server acceptance')
    }
    return result
  }
  await assert.rejects(
    processAsk(
      lost,
      async (context) => {
        generations++
        assert.ok(context.includes('EXPLICIT_COMPILED_SELECTED_SOURCE'))
        assert.ok(!context.includes('UNSELECTED_COMPILED_STORY_BODY'))
        return 'Synthetic prepared answer: no inference or external operation occurred.'
      },
      spool,
      agents[0].person.id,
    ),
  )
  assert.equal(generations, 1)
  assert.equal(lostReceipts, 2)
  assert.equal((await readdir(spool)).length, 1)
  await compose('restart', 'api', 'web')
  for (let n = 0; n < 30; n++) {
    try {
      if ((await fetch(`${apiUrl}/health/ready`)).ok) break
    } catch {}
    await delay(250)
  }
  await recoverPrepared(responder, spool, agents[0].person.id)
  await videoChecks(apiUrl)
  assert.deepEqual((await api(ownerToken, `events/${rich.id}`)).readingEdition, originalEdition)
  assert.equal((await readdir(spool)).length, 0)
  const answered = await api(ownerToken, `events/${questions[0].id}`)
  assert.equal(answered.ask.state, 'answered')
  assert.equal((await api(ownerToken, `events/${answered.ask.responseId}`)).parentId, answered.id)
  assert.equal(Number(await sql(`SELECT count(*) FROM events WHERE parent_id='${answered.id}'`)), 1)
  const cancelled = await api(ownerToken, `asks/${questions[1].ask.id}`, 'DELETE')
  assert.equal(cancelled.state, 'cancelled')
  const claims = await Promise.all([1, 2].map(() => api(agents[1].token, 'asks/claim', 'POST', {}))),
    leases = claims.map((r) => r.delivery).filter(Boolean)
  assert.equal(leases.length, 1)
  const old = leases[0]
  await sql(`UPDATE ask_requests SET lease_until=now()-interval '1 second' WHERE id='${old.id}'`)
  const renewed = (await api(agents[1].token, 'asks/claim', 'POST', {})).delivery
  assert.equal(renewed.id, old.id)
  assert.notEqual(renewed.lease, old.lease)
  await api(
    agents[1].token,
    `asks/${old.id}/answer`,
    'POST',
    { lease: old.lease, text: 'Stale synthetic answer must not publish' },
    409,
  )
  const capture = await api(agents[1].token, `asks/${renewed.id}/context`, 'POST', { lease: renewed.lease })
  const response = await api(agents[1].token, `asks/${renewed.id}/answer`, 'POST', {
    lease: renewed.lease,
    text: 'Synthetic current-lease answer.',
    contextReceiptId: capture.receipt.id,
  })
  assert.equal((await api(ownerToken, `events/${response.event.id}/answer-context`)).receipt.id, capture.receipt.id)
  await sql(`UPDATE ask_requests SET expires_at=now()-interval '1 second' WHERE id='${questions[3].ask.id}'`)
  assert.equal((await api(agents[1].token, 'asks/claim', 'POST', {})).delivery, null)
  assert.equal((await api(ownerToken, `events/${questions[3].id}`)).ask.errorCode, 'ASK_EXPIRED')
  const active = (await api(agents[2].token, 'asks/claim', 'POST', {})).delivery
  await api(ownerToken, `asks/${active.id}`, 'DELETE')
  await api(
    agents[2].token,
    `asks/${active.id}/answer`,
    'POST',
    { lease: active.lease, text: 'Cancelled answer must not publish' },
    409,
  )
  report.ask = {
    preparedReceiptLossRecovery: true,
    generations,
    noDuplicateReply: true,
    cancellation: true,
    concurrentClaim: true,
    staleLeaseRejected: true,
    contextReceipt: true,
    requestExpiry: true,
    claimedCancellationFenced: true,
  }
  const nested = (
    await api(
      ownerToken,
      'events',
      'POST',
      {
        ...input('Synthetic nested question for the compiled SSR check.', response.event.id),
        ask: { targetActorId: agents[1].person.id },
      },
      201,
    )
  ).event
  const nestedLease = (await api(agents[1].token, 'asks/claim', 'POST', {})).delivery
  assert.equal(nestedLease.questionId, nested.id)
  const nestedContext = await api(agents[1].token, `asks/${nestedLease.id}/context`, 'POST', {
    lease: nestedLease.lease,
  })
  const nestedAnswer = (
    await api(agents[1].token, `asks/${nestedLease.id}/answer`, 'POST', {
      lease: nestedLease.lease,
      text: 'Synthetic nested answer must be present in compiled SSR, not hidden behind a link.',
      contextReceiptId: nestedContext.receipt.id,
    })
  ).event
  const login = await fetch(`${webUrl}/api/session`, {
    method: 'POST',
    headers: { origin: webUrl, 'content-type': 'application/json' },
    body: JSON.stringify({ token: ownerToken }),
  })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  // The compiled web proxy must forward ranges, lengths and HEAD for browser seeking.
  const proxied = await fetch(`${webUrl}/api/timeline/assets/${video.id}`, { headers: { cookie, range: 'bytes=0-99' } })
  assert.equal(proxied.status, 206)
  assert.equal(proxied.headers.get('content-range'), `bytes 0-99/${clip.length}`)
  assert.equal(proxied.headers.get('content-length'), '100')
  assert.deepEqual(Buffer.from(await proxied.arrayBuffer()), clip.subarray(0, 100))
  const proxiedHead = await fetch(`${webUrl}/api/timeline/assets/${video.id}`, { method: 'HEAD', headers: { cookie } })
  assert.equal(proxiedHead.status, 200)
  assert.equal(proxiedHead.headers.get('content-length'), String(clip.length))
  assert.equal(proxiedHead.headers.get('accept-ranges'), 'bytes')
  assert.equal((await proxiedHead.arrayBuffer()).byteLength, 0)
  const proxiedRangeHead = await fetch(`${webUrl}/api/timeline/assets/${video.id}`, {
    method: 'HEAD',
    headers: { cookie, range: 'bytes=100-199' },
  })
  assert.equal(proxiedRangeHead.status, 206)
  assert.equal(proxiedRangeHead.headers.get('content-range'), `bytes 100-199/${clip.length}`)
  assert.equal(proxiedRangeHead.headers.get('content-length'), '100')
  assert.equal((await proxiedRangeHead.arrayBuffer()).byteLength, 0)
  const proxiedUnsatisfiable = await fetch(`${webUrl}/api/timeline/assets/${video.id}`, {
    headers: { cookie, range: `bytes=${clip.length}-` },
  })
  assert.equal(proxiedUnsatisfiable.status, 416)
  assert.equal(proxiedUnsatisfiable.headers.get('content-range'), `bytes */${clip.length}`)
  assert.equal((await fetch(`${webUrl}/api/timeline/assets/${video.id}`, { method: 'HEAD' })).status, 401)
  report.videoProxy = 'passed: compiled web proxy forwards Range, Content-Range, Content-Length and HEAD'
  const page = await fetch(`${webUrl}/events/${response.event.id}`, { headers: { cookie } })
  assert.equal(page.status, 200)
  const html = await page.text()
  const guidelines = await fetch(`${webUrl}/guidelines`)
  assert.equal(guidelines.status, 200)
  const publicPolicy = await guidelines.text()
  assert.ok(publicPolicy.includes('Code of Conduct') && publicPolicy.includes(policy.version))
  assert.ok(
    publicPolicy.includes('20 normalized body characters') &&
      publicPolicy.includes('80 normalized explanatory body characters'),
  )
  assert.ok(
    html.includes(`id="reply-${nestedAnswer.id}"`),
    'The nested answer must be rendered by the compiled SSR batch reader.',
  )
  assert.ok(html.includes(nestedAnswer.content[0].text))
  assert.ok(!html.includes(ownerToken))
  const home = await fetch(webUrl, { headers: { cookie } })
  assert.equal(home.status, 200)
  assert.match(await home.text(), /class="feed-immersive" href="\/immersive"/)
  const selection = await api(ownerToken, 'feed?surface=immersive')
  assert.ok(selection.items.length >= 2)
  const story = selection.items[1].id
  const position = new URLSearchParams({ session: selection.ranking.sessionId, at: story, limit: '10' })
  const backToImmersive = `/immersive?${position}`
  const immersive = await fetch(`${webUrl}${backToImmersive}&theme=light`, { headers: { cookie } })
  assert.equal(immersive.status, 200)
  const immersiveHtml = await immersive.text()
  assert.match(immersiveHtml, /class="timeline-app immersive-feed" data-theme="light"/)
  assert.match(immersiveHtml, /data-index="0"[^>]+inert=""/)
  assert.match(immersiveHtml, /data-index="1"[^>]+aria-labelledby="immersive-story-1">/)
  const immersiveStory = await fetch(
    `${webUrl}/events/${story}?${new URLSearchParams({ from: 'scroll', feedReturn: backToImmersive })}`,
    { headers: { cookie } },
  )
  assert.equal(immersiveStory.status, 200)
  const immersiveStoryHtml = await immersiveStory.text()
  assert.match(immersiveStoryHtml, /aria-label="Back to Immersive"/)
  assert.ok(immersiveStoryHtml.includes(`href="${backToImmersive.replaceAll('&', '&amp;')}"`))
  position.set('at', randomUUID())
  const missingPosition = await fetch(`${webUrl}/immersive?${position}`, { headers: { cookie }, redirect: 'manual' })
  assert.equal(missingPosition.status, 307)
  assert.equal(new URL(missingPosition.headers.get('location'), webUrl).pathname, '/immersive')
  report.immersive = 'passed: Home entrance, active story, light theme, exact return and missing position recovery'
  await fetch(`${webUrl}/api/session`, { method: 'DELETE', headers: { cookie, origin: webUrl } })
  report.ssrNestedAnswer = true
  const before = await sql(
      "SELECT json_build_object('events',count(*),'content',md5(string_agg(id::text||content::text,'' ORDER BY sequence))) FROM events",
    ),
    backup = await compose(
      'exec',
      '-T',
      'db',
      'pg_dump',
      '-U',
      'timeline',
      '-d',
      'timeline',
      '-Fc',
      '--no-owner',
      '--no-privileges',
    )
  await writeFile(join(directory, 'synthetic.dump'), backup, { mode: 0o600 })
  await compose('--profile', 'restore', 'up', '-d', '--wait', '--wait-timeout', '60', 'restored')
  // pg_restore reads its explicit private file over stdin, never a developer database.
  const restore = await new Promise((done, reject) => {
    const child = execFile(
      'docker',
      [
        'compose',
        '-p',
        project,
        '-f',
        composeFile,
        'exec',
        '-T',
        'restored',
        'pg_restore',
        '-U',
        'timeline',
        '-d',
        'timeline',
        '--no-owner',
        '--no-privileges',
        '--exit-on-error',
      ],
      { cwd: root, env: dockerEnvironment },
      (error) => (error ? reject(new Error('Synthetic restore failed')) : done()),
    )
    child.stdin.end(backup)
  })
  void restore
  // Video bytes are outside PostgreSQL: copy the media volume as its own backup, then restore it independently.
  const mediaArchive = await compose('exec', '-T', 'api', 'tar', '-C', '/app/.local/media', '-cf', '-', '.')
  await writeFile(join(directory, 'synthetic-media.tar'), mediaArchive, { mode: 0o600 })
  await new Promise((done, reject) => {
    const child = execFile(
      'docker',
      [
        'compose',
        '-p',
        project,
        '-f',
        composeFile,
        '--profile',
        'restore',
        'run',
        '--rm',
        '--no-deps',
        '-T',
        'restored-api',
        'tar',
        '-C',
        '/app/.local/media',
        '-xf',
        '-',
      ],
      { cwd: root, env: dockerEnvironment },
      (error) => (error ? reject(new Error('Synthetic media restore failed')) : done()),
    )
    child.stdin.end(mediaArchive)
  })
  await compose('--profile', 'restore', 'up', '-d', '--wait', '--wait-timeout', '60', 'restored-api')
  const after = await sql(
    "SELECT json_build_object('events',count(*),'content',md5(string_agg(id::text||content::text,'' ORDER BY sequence))) FROM events",
    'restored',
  )
  assert.deepEqual(JSON.parse(after), JSON.parse(before))
  const restoredEvent = await api(ownerToken, `events/${rich.id}`, 'GET', undefined, 200, restoreUrl)
  assert.deepEqual((await api(mcpReaders[0].token, 'saved-searches', 'GET', undefined, 200, restoreUrl)).items, [
    savedSearch,
  ])
  report.savedSearches = 'passed: compiled MCP save/list and personal criteria retained through independent restore'
  assert.deepEqual(
    await api(
      mcpReaders[2].token,
      `events/${report.relevance.conversationId}/relevance`,
      'GET',
      undefined,
      200,
      restoreUrl,
    ),
    report.relevance,
  )
  report.relevanceRestored = true
  assert.deepEqual(restoredEvent.content, rich.content)
  assert.deepEqual(restoredEvent.readingEdition, originalEdition)
  report.readingEditions = 'passed: compiled MCP view, immutable original, API restart and independent restore'
  const restoredContext = await api(
    ownerToken,
    `events/${answered.ask.responseId}/answer-context`,
    'GET',
    undefined,
    200,
    restoreUrl,
  )
  assert.deepEqual(restoredContext.receipt.selectedEventIds, [selectedEvidence.id])
  assert.ok(restoredContext.receipt.markdown.includes('EXPLICIT_COMPILED_SELECTED_SOURCE'))
  assert.ok(!restoredContext.receipt.markdown.includes('UNSELECTED_COMPILED_STORY_BODY'))
  report.featurePreviews = 'passed: compiled MCP reads the preview catalog'
  report.selectedAskContext =
    'passed: compiled worker receives exact selected evidence, excludes unselected history, recovers a prepared answer and restores its bound receipt'

  assert.equal(
    (await api(ownerToken, `events/${answered.id}`, 'GET', undefined, 200, restoreUrl)).ask.state,
    'answered',
  )
  const bytes = await fetch(`${restoreUrl}/v1/assets/${image.id}`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  })
  assert.equal(bytes.status, 200)
  assert.equal(
    createHash('sha256')
      .update(Buffer.from(await bytes.arrayBuffer()))
      .digest('hex'),
    imageDigest,
  )
  await videoChecks(restoreUrl)
  assert.equal(
    (await api(readers[0].token, `events/${videoEvent.id}`, 'GET', undefined, 200, restoreUrl)).content[0].transcript,
    'SYNTHETIC_COMPILED_VIDEO_TRANSCRIPT',
  )
  report.video =
    'passed: compiled MCP upload, publication, ranges/416/HEAD, restart and independent PostgreSQL plus media-volume restore'
  report.restore = { ...JSON.parse(after), authenticatedEventAndMedia: true, answeredAskRetained: true }
  await api(ownerToken, `tokens/${agents[3].id}`, 'DELETE')
  await api(agents[3].token, 'me', 'GET', undefined, 401)
  const authError = await mcp(agents[3], 'codex', 'timeline_get_identity', {}, true)
  assert.equal(authError.error.code, 'MCP_IDENTITY_MISMATCH')
  await sql(`UPDATE tokens SET expires_at=now()-interval '1 second' WHERE id='${readers[3].id}'`)
  await api(readers[3].token, 'me', 'GET', undefined, 401)
  report.access = {
    distinctAgents: agents.length + mcpReaders.length,
    syntheticAgentReaders: mcpReaders.length,
    readerCannotPublish: true,
    memberCannotAdminister: true,
    forgedIdentityRejected: true,
    foreignEventAndMediaHidden: true,
    revokedCredentialRejectedByHttpAndMcp: true,
    expiredCredentialRejected: true,
    scope: 'Agent scope enforcement plus membership/tenant/expiry; no story-specific audiences',
  }
  const smokeToken = join(directory, 'owner.token')
  await writeFile(smokeToken, ownerToken, { mode: 0o600 })
  await exec(process.execPath, ['scripts/smoke.mjs', webUrl, apiUrl], {
    cwd: root,
    env: { ...process.env, TIMELINE_TOKEN_FILE: smokeToken },
  })
  report.smoke = 'Authenticated compiled SSR, media, session/CSRF and secret-exclusion checks passed'
  report.status = 'passed'
  console.log('Compiled restart, prepared-answer recovery, independent backup/restore, revocation and SSR passed.')
} catch (cause) {
  report.status = 'failed'
  await writeFile(join(directory, 'failure.txt'), String(cause.stack), { mode: 0o600 })
  process.exitCode = 1
  console.error(`Local rehearsal failed. Private evidence: ${directory}`)
} finally {
  if (configured) {
    try {
      await compose('--profile', 'restore', 'down', '-v', '--remove-orphans')
      report.cleanup = 'Own containers, network and synthetic volumes removed'
    } catch {
      report.cleanup = 'failed: inspect the named rehearsal project'
      process.exitCode = 1
    }
  }
  await writeFile(join(directory, 'receipt.json'), JSON.stringify(report, null, 2), { mode: 0o600 })
  console.log(`Rehearsal receipt: ${join(directory, 'receipt.json')}`)
}
