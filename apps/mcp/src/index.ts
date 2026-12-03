import { readFileSync } from 'node:fs'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { renewTokenFile } from '@opentimeline/events/credential'
import { laneName, laneToken } from './lane.ts'
import { createMcp, type McpProfile } from './server.ts'

const apiUrl = process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431'
const agentTokenFile = process.env.TIMELINE_TOKEN_FILE
// A named lane publishes as its own identity, opened with the agent's credential on first use (ADR 0086).
const lane = agentTokenFile ? laneName(process.env) : undefined
let tokenFile = lane ? undefined : agentTokenFile
let unsaved: { previous: string; token: string } | undefined
const read = () => {
  const token = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env.TIMELINE_TOKEN
  if (!token) throw new Error('Set TIMELINE_TOKEN or TIMELINE_TOKEN_FILE. Use a dedicated agent credential.')
  if (unsaved?.previous === token) return unsaved.token
  unsaved = undefined
  return token
}
let opening: Promise<void> | undefined
const current = async () => {
  if (lane && agentTokenFile && !tokenFile) {
    opening ??= (async () => {
      const agentToken = () => readFileSync(agentTokenFile, 'utf8').trim()
      // The agent's own credential only opens lanes now; keep it renewed so a new lane can still open next month.
      await renewTokenFile({ apiUrl, tokenFile: agentTokenFile, expectedToken: agentToken() }).catch(() => undefined)
      tokenFile = (await laneToken({ apiUrl, tokenFile: agentTokenFile, lane, parentToken: agentToken })).file
    })().finally(() => {
      opening = undefined
    })
    await opening
  }
  return read()
}
const renewToken = agentTokenFile
  ? async (verifiedToken: string) => {
      if (!tokenFile) return verifiedToken
      const renewal = await renewTokenFile({ apiUrl, tokenFile, expectedToken: verifiedToken })
      if (renewal.code === 'TOKEN_FILE_NOT_SAVED') unsaved = { previous: verifiedToken, token: renewal.token }
      if (renewal.renewed) console.error(JSON.stringify({ event: 'credential.renewed', expiresAt: renewal.expiresAt }))
      return renewal.token
    }
  : undefined
const allowedTools =
  process.env.TIMELINE_MCP_TOOLS === undefined ? undefined : JSON.parse(process.env.TIMELINE_MCP_TOOLS)
if (allowedTools !== undefined && (!Array.isArray(allowedTools) || allowedTools.some((t) => typeof t !== 'string')))
  throw new Error('TIMELINE_MCP_TOOLS must be a JSON array of tool names.')
const server = createMcp({
  apiUrl,
  webOrigin: process.env.TIMELINE_WEB_ORIGIN,
  token: current,
  renewToken,
  allowedTools,
  profile: process.env.TIMELINE_MCP_PROFILE as McpProfile | undefined,
})
await server.connect(new StdioServerTransport())
