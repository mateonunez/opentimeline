import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { McpRequestError, timelineJson } from './request-error.ts'

/** Why a lane could not open, told to the agent as is: a closed lane is its responsible person's decision. */
export class LaneError extends Error {
  readonly code = 'LANE_UNAVAILABLE'
}

/**
 * The lane this bridge runs in (ADR 0086): `TIMELINE_LANE` when set (empty turns lanes off), otherwise the name of a
 * tmux window someone named on purpose, as Pitwall names its lanes. A window tmux names after its program is no lane.
 */
export function laneName(env: NodeJS.ProcessEnv, windowName = tmuxWindow): string | undefined {
  const raw = env.TIMELINE_LANE ?? (env.TMUX && env.TMUX_PANE ? windowName(env.TMUX_PANE) : undefined)
  const lane = raw
    ?.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '')
  return lane || undefined
}

function tmuxWindow(pane: string) {
  try {
    const [name, automatic] = execFileSync('tmux', ['display-message', '-p', '-t', pane, '#W\t#{automatic-rename}'], {
      encoding: 'utf8',
      timeout: 2000,
    })
      .trim()
      .split('\t')
    return automatic === '1' ? undefined : name
  } catch {
    return undefined
  }
}

/**
 * The token file of `lane`, beside the agent's own: `<client dir>/lanes/<lane>.token`. On first use the agent opens the
 * lane with its own credential and saves the lane's token (mode 0600); sessions of the same lane then share that file.
 */
export async function laneToken(options: {
  apiUrl: string
  tokenFile: string
  lane: string
  parentToken: () => string
  headers?: Record<string, string>
}) {
  const file = join(dirname(options.tokenFile), 'lanes', `${options.lane}.token`)
  const saved = read(file)
  if (saved) return { file, token: saved }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const lock = `${file}.lock`
  try {
    mkdirSync(lock)
  } catch {
    // Another session of this lane is opening it: wait for its token instead of opening it twice.
    for (let i = 0; i < 30; i++) {
      await sleep(500)
      const token = read(file)
      if (token) return { file, token }
    }
    throw new LaneError(`The lane ${options.lane} is still being opened; remove ${lock} if no session is starting.`)
  }
  try {
    const body = await timelineJson(
      new URL('/v1/me/lanes', options.apiUrl),
      {
        method: 'POST',
        headers: {
          ...options.headers,
          authorization: `Bearer ${options.parentToken()}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ lane: options.lane }),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      },
      'request',
    ).catch((error) => {
      if (!(error instanceof McpRequestError)) throw error
      const { publicationState, ...details } = error.details
      if (publicationState === 'refused' && details.httpStatus !== 429) throw new LaneError(details.message)
      throw new McpRequestError({ ...details, phase: 'identity' })
    })
    if (typeof body?.token !== 'string') throw new LaneError(`Could not open the lane ${options.lane}.`)
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, `${body.token}\n`, { mode: 0o600, flag: 'wx' })
    renameSync(temporary, file)
    return { file, token: body.token as string }
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

function read(file: string) {
  try {
    return readFileSync(file, 'utf8').trim() || undefined
  } catch {
    return undefined
  }
}
