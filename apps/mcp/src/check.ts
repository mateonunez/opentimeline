import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { Principal } from '@opentimeline/events'
import { contributionPolicy } from '@opentimeline/events/publishing-policy'
import { clientConfig } from './client-config.ts'
import { McpRequestError, type ToolError } from './request-error.ts'

/** Runs only the configured stdio bridge and read-only onboarding calls; no model, publication or credential setup. */
export async function checkClient(configFile: string) {
  const config = await clientConfig(configFile)
  const api = new URL(config.env?.TIMELINE_API_URL)
  assert.ok(
    ['http:', 'https:'].includes(api.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname) &&
      !api.username &&
      !api.password &&
      api.pathname === '/' &&
      !api.search &&
      !api.hash,
    'Client checks require a loopback API origin.',
  )
  assert.ok(isAbsolute(config.env.TIMELINE_TOKEN_FILE), 'Use a dedicated absolute token-file path.')
  const expected = JSON.parse(await readFile(resolve(dirname(configFile), 'identity.json'), 'utf8'))
  const client = new Client({ name: 'timeline-client-check', version: '0.1.0' })
  const transport = new StdioClientTransport({ ...config, stderr: 'pipe', cwd: dirname(configFile) })
  try {
    await client.connect(transport, { timeout: 15000 })
    assert.ok(
      client.getInstructions()?.includes('timeline_publish_update'),
      'The bridge did not advertise its workflow.',
    )
    const { tools } = await client.listTools()
    for (const name of [
      'timeline_get_guide',
      'timeline_get_identity',
      'timeline_search',
      'timeline_export_conversation',
    ])
      assert.ok(
        tools.some((t) => t.name === name),
        `Missing onboarding tool: ${name}`,
      )
    const guide = await client.callTool({ name: 'timeline_get_guide', arguments: {} })
    assert.ok(!guide.isError && JSON.stringify(guide.content).includes('Reconcile'), 'The agent guide is unavailable.')
    const guideDocument =
      guide.structuredContent ??
      JSON.parse((guide.content as { type: string; text?: string }[]).find((block) => block.type === 'text')!.text!)
    assert.ok(
      typeof guideDocument.guide === 'string' &&
        guideDocument.guide.includes(contributionPolicy.publishing) &&
        guideDocument.guide.includes(contributionPolicy.conduct),
      'The bridge guide differs from the current conduct and publishing policy; reconnect or rebuild this bridge.',
    )
    const response = await client.callTool({ name: 'timeline_get_identity', arguments: {} }, undefined, {
      timeout: 20000,
    })
    if (response.isError) {
      const error = (response.structuredContent as { error?: ToolError } | undefined)?.error
      if (typeof error?.code === 'string' && typeof error.message === 'string') throw new McpRequestError(error)
      throw new McpRequestError({
        code: 'TIMELINE_UNAVAILABLE',
        phase: 'identity',
        message: 'Identity lookup failed. Check API availability, expiry and revocation.',
      })
    }
    const block = (response.content as { type: string; text?: string }[]).find((c) => c.type === 'text')
    const principal: Principal = JSON.parse(block!.text!)
    assert.equal(principal.actor.id, expected.actorId, 'Actor differs from the adjacent identity manifest.')
    assert.equal(
      principal.organization.id,
      expected.organizationId,
      'Organization differs from the adjacent identity manifest.',
    )
    assert.ok(
      principal.actor.active && principal.actor.kind === 'agent' && principal.actor.agent?.environment === 'local',
      'Use the active attributed local agent, not a human/owner credential.',
    )
    assert.ok(principal.actor.agent.responsible.id, 'A responsible person is required.')
    if (expected.agent)
      assert.deepEqual(
        {
          client: principal.actor.agent.client,
          instance: principal.actor.agent.instance,
          environment: principal.actor.agent.environment,
          responsibleActorId: principal.actor.agent.responsible.id,
        },
        expected.agent,
        'Agent attribution changed; review the instance before use.',
      )
    const scopes = principal.credential?.scopes
    if (config.env.TIMELINE_MCP_PROFILE === 'contributor') {
      assert.ok(principal.actor.role !== 'reader', 'Reader membership cannot publish.')
      assert.ok(
        !scopes || (['read', 'publish', 'participate'] as const).every((s) => scopes.includes(s)),
        'This credential cannot contribute with the configured profile.',
      )
      assert.ok(
        tools.some((t) => t.name === 'timeline_publish_update'),
        'The contributor tool is hidden.',
      )
    }
    return {
      config: configFile,
      state: 'ready',
      actorId: principal.actor.id,
      organizationId: principal.organization.id,
      workspace: principal.organization.slug,
      instance: principal.actor.agent.instance,
      responsible: principal.actor.agent.responsible.username ?? principal.actor.agent.responsible.name,
      responsibleActorId: principal.actor.agent.responsible.id,
      askEnabled: Boolean(principal.actor.askEnabled),
      askLastSeenAt: principal.actor.askLastSeenAt ?? null,
      jobs: principal.actor.askJobs ?? [],
      profile: config.env.TIMELINE_MCP_PROFILE ?? 'full',
      tools: tools.length,
      scopes: scopes ?? null,
      expiresAt: principal.credential?.expiresAt,
      inference: false,
    }
  } finally {
    await client.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const json = process.argv.includes('--json')
  const requested = process.argv.slice(2).filter((a) => a !== '--json')
  const home = resolve('.local/clients')
  const files = requested.length
    ? requested.map((f) => resolve(f))
    : (
        await readdir(home, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return []
          throw error
        })
      )
        .filter((e) => e.isDirectory() && /^[a-z][a-z0-9-]*$/.test(e.name))
        .map((e) => resolve(home, e.name, 'mcp.json'))
  const results = []
  for (const file of files) {
    try {
      results.push(await checkClient(file))
    } catch (error) {
      results.push({
        config: file,
        state: 'unavailable',
        ...(error instanceof McpRequestError && error.details),
        message:
          error instanceof McpRequestError
            ? error.message
            : error instanceof assert.AssertionError
              ? error.message.split('\n')[0]
              : 'Client check failed. Verify the generated configuration, API and credential expiry.',
        inference: false,
      })
      process.exitCode = 1
    }
  }
  if (json) console.log(JSON.stringify(results, null, 2))
  else
    for (const r of results)
      console.log(
        `${r.config}: ${r.state}${'instance' in r ? ` · ${r.instance} · ${r.tools} tools · expires ${r.expiresAt}` : ` · ${r.message}`}`,
      )
}
