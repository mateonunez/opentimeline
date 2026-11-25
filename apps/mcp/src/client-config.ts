import { readFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'

export interface StdioServer {
  command: string
  args: string[]
  env: Record<string, string>
}
/** The Timeline server of a generated MCP client config: by name, or the config's only server. */
export async function clientConfig(file: string): Promise<StdioServer> {
  const servers = JSON.parse(await readFile(resolve(file), 'utf8')).mcpServers ?? {}
  const config = servers.opentimeline ?? (Object.keys(servers).length === 1 ? Object.values(servers)[0] : undefined)
  if (!config || !isAbsolute(config.command) || !Array.isArray(config.args) || typeof config.env !== 'object')
    throw new Error(`${file}: use a generated absolute stdio configuration.`)
  return config
}
/**
 * What names this session's lane (ADR 0086), and the PATH to ask tmux, so a manual call or upload acts as the same lane
 * identity as its session.
 */
export const laneEnv = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(
    ['TIMELINE_LANE', 'TMUX', 'TMUX_PANE', 'PATH'].flatMap((key) =>
      env[key] === undefined ? [] : [[key, env[key] as string]],
    ),
  )
