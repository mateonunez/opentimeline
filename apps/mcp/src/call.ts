import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { clientConfig } from './client-config.ts'

// A transport probe and manual client, not an autonomous agent or a publisher daemon.
const [configFile, tool, payloadFile] = process.argv.slice(2)
if (!configFile || !tool) throw new Error('Usage: call.ts <mcp.json> <tool> [arguments.json]')
const config = await clientConfig(configFile)
const transport = new StdioClientTransport({ ...config, stderr: 'inherit' })
const client = new Client({ name: 'timeline-local-client', version: '0.1.0' })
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
