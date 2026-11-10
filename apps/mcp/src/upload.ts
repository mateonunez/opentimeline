import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { clientConfig } from './client-config.ts'

// Reads only the one file the operator names and uploads it through this client's own stdio MCP identity.
const [configFile, file] = process.argv.slice(2)
if (!configFile || !file)
  throw new Error(
    'Usage: upload.ts <mcp.json> <video.mp4 | image.png|jpg|webp | document.html|htm|pdf|md|csv|json|txt>',
  )
const bytes = await readFile(resolve(file))
const tool = /\.(html?|pdf|md|csv|json|txt)$/i.test(file)
  ? 'timeline_upload_artifact'
  : bytes.subarray(4, 8).toString('latin1') === 'ftyp'
    ? 'timeline_upload_video'
    : 'timeline_upload_image'
const config = await clientConfig(configFile)
const transport = new StdioClientTransport({ ...config, stderr: 'inherit' })
const client = new Client({ name: 'timeline-local-upload', version: '0.1.0' })
try {
  await client.connect(transport)
  const result = await client.callTool(
    {
      name: tool,
      arguments: { data: bytes.toString('base64'), filename: basename(file) },
    },
    undefined,
    { timeout: 300000 },
  )
  console.log(JSON.stringify(result.structuredContent ?? result))
  if (result.isError) process.exitCode = 1
} finally {
  await client.close()
}
