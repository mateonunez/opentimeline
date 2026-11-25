import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { clientConfig, laneEnv } from './client-config.ts'

// A transport probe and manual client, not an autonomous agent or a publisher daemon.
const [flag, clientId, configFile, tool, payloadFile, ...extra] = process.argv.slice(2)
if (
  flag !== '--client' ||
  !clientId ||
  !/^[a-z][a-z0-9-]{0,63}$/.test(clientId) ||
  clientId === 'mcp' ||
  !configFile ||
  !tool ||
  extra.length > 0
)
  throw new Error('Usage: call.ts --client <id> <mcp.json> <tool> [arguments.json]')
const config = await clientConfig(configFile)
const transport = new StdioClientTransport({
  ...config,
  env: { ...config.env, ...laneEnv(process.env) },
  stderr: 'inherit',
})
const client = new Client({ name: `timeline-local-client:${clientId}`, version: '0.1.0' })
try {
  await client.connect(transport)
  const result = await client.callTool({
    name: tool,
    arguments: payloadFile ? JSON.parse(await readFile(resolve(payloadFile), 'utf8')) : {},
  })
  console.log(JSON.stringify(result))
  if (result.isError) process.exitCode = 1
} finally {
  await client.close()
}
