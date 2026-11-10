import { readFileSync } from 'node:fs'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { renewTokenFile } from '@opentimeline/events/credential'
import { createMcp, type McpProfile } from './server.ts'

const apiUrl = process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431'
// A file-based agent credential renews itself near expiry; any failure keeps the current token.
const renewal = process.env.TIMELINE_TOKEN_FILE
  ? await renewTokenFile({ apiUrl, tokenFile: process.env.TIMELINE_TOKEN_FILE })
  : undefined
if (renewal?.renewed) console.error(JSON.stringify({ event: 'credential.renewed', expiresAt: renewal.expiresAt }))
let token = renewal?.token ?? process.env.TIMELINE_TOKEN
if (!token) throw new Error('Set TIMELINE_TOKEN or TIMELINE_TOKEN_FILE. Use a dedicated agent credential.')
const tokenFile = process.env.TIMELINE_TOKEN_FILE
// Sessions of one client share the file; another session's renewal replaces this token within minutes.
const current = () => {
  if (tokenFile)
    try {
      token = readFileSync(tokenFile, 'utf8').trim() || token
    } catch {}
  return token as string
}
const allowedTools =
  process.env.TIMELINE_MCP_TOOLS === undefined ? undefined : JSON.parse(process.env.TIMELINE_MCP_TOOLS)
if (allowedTools !== undefined && (!Array.isArray(allowedTools) || allowedTools.some((t) => typeof t !== 'string')))
  throw new Error('TIMELINE_MCP_TOOLS must be a JSON array of tool names.')
const server = createMcp({
  apiUrl,
  token: current,
  allowedTools,
  profile: process.env.TIMELINE_MCP_PROFILE as McpProfile | undefined,
})
await server.connect(new StdioServerTransport())
