import { runProcess } from './process.ts'
import { jobInstructions, responderInstructions } from './prompt.ts'
import { type Generate, WorkerError } from './worker.ts'

/**
 * Delegate via ACP (ADR 0043): the worker is an Agent Client Protocol client for an operator-declared agent command
 * (`hermes acp`, `claude-code-acp`, `codex-acp`…). It starts one session in the job's working directory, sends the
 * question with its captured conversation, reports tool calls as progress and returns the agent's reply. When the
 * agent asks permission for a tool call, the responsible person decides through an Ask (ADR 0039); "always" options
 * are never offered, so every approval covers one call.
 */
export interface AcpCommand {
  command: string
  args: string[]
  cwd: string
  env?: Record<string, string>
  timeoutSeconds?: number
  /** The working directory as the agent sees it (inside a container), when it differs from `cwd`. */
  sessionCwd?: string
  /** An operator-selected mode advertised by the agent; an unsupported mode fails closed. */
  modeId?: string
}
export interface PermissionOption {
  optionId: string
  name: string
  kind: string
}
export interface AcpHooks {
  /** A short step for the Ask's progress. */
  step: (step: string) => void
  /**
   * Ask the responsible person; resolves to the chosen option's name, or null when nobody chose in time. `ended`
   * aborts when the run ends, so a request the agent can no longer use is withdrawn.
   */
  permission: (
    request: { title: string; kind?: string; options: PermissionOption[] },
    ended: AbortSignal,
  ) => Promise<string | null>
}

type Message = {
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { message?: string }
}
const PROTOCOL = 1

async function exchangeAcp(
  agent: AcpCommand,
  prompt: string | undefined,
  hooks: AcpHooks,
  signal?: AbortSignal,
  options: { limit?: number; strict?: boolean; denyTools?: boolean } = {},
) {
  let write: (line: string) => void = () => {},
    next = 0,
    text = '',
    // What the agent said since its last tool call: its reply, without the narration of earlier steps.
    last = '',
    stopReason = '',
    negotiated = false,
    failure: WorkerError | undefined
  const waiting = new Map<number, (message: Message) => void>()
  // The last distinct tool calls, so a run stopped at the time limit can still say what it was doing.
  const steps: string[] = []
  const request = (method: string, params: Record<string, unknown>) =>
    new Promise<Message>((resolve) => {
      const id = ++next
      waiting.set(id, resolve)
      write(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    })
  const respond = (id: Message['id'], result: Record<string, unknown>) =>
    write(JSON.stringify({ jsonrpc: '2.0', id, result }))
  const refuse = (id: Message['id'], message: string) =>
    write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message } }))
  const abort = new AbortController()
  const done = (error?: WorkerError) => {
    failure ??= error
    abort.abort()
  }

  async function handle(message: Message) {
    if (message.id !== undefined && !message.method) {
      waiting.get(Number(message.id))?.(message)
      waiting.delete(Number(message.id))
      return
    }
    if (message.method === 'session/update') {
      const update = (message.params?.update ?? {}) as Record<string, unknown>
      const kind = update.sessionUpdate
      if (kind === 'agent_message_chunk') {
        const content = update.content as { type?: string; text?: string } | undefined
        if (content?.type === 'text' && content.text) {
          text += content.text
          last += content.text
        }
      } else if (options.denyTools && (kind === 'tool_call' || kind === 'tool_call_update')) {
        done(new WorkerError('INVALID_ANSWER'))
      } else if (kind === 'tool_call' && typeof update.title === 'string') {
        last = ''
        hooks.step(update.title.slice(0, 60))
        if (steps.at(-1) !== update.title) steps.push(update.title.slice(0, 200))
        if (steps.length > 5) steps.shift()
      } else if (kind === 'notice') {
        // Notices can contain provider diagnostics and local paths; keep them out of authored answers and logs.
        hooks.step('Agent notice')
      } else if (kind === 'plan' && Array.isArray(update.entries)) hooks.step(`Plan: ${update.entries.length} steps`)
      return
    }
    if (message.method === 'session/request_permission') {
      const params = message.params ?? {}
      const options = ((params.options as PermissionOption[] | undefined) ?? []).filter(
        (o) => o && typeof o.optionId === 'string' && typeof o.name === 'string' && !/_always$/.test(o.kind),
      )
      const call = (params.toolCall ?? {}) as { title?: string; kind?: unknown }
      const title = String(call.title ?? 'a tool call').slice(0, 200),
        kind = typeof call.kind === 'string' ? call.kind.slice(0, 40) : undefined
      const reject = options.find((o) => o.kind.startsWith('reject'))
      if (options.length < 2 || !reject) {
        respond(message.id, { outcome: { outcome: 'cancelled' } })
        return
      }
      hooks.step('Waiting for permission')
      const chosen = await hooks.permission({ title, kind, options }, abort.signal).catch(() => null)
      const option = options.find((o) => o.name.toLowerCase() === chosen?.trim().toLowerCase()) ?? reject
      respond(message.id, { outcome: { outcome: 'selected', optionId: option.optionId } })
      return
    }
    // The client offers no file system or terminal: the agent works with its own tools in its working directory.
    if (message.id !== undefined) refuse(message.id, `${message.method} is not offered by this client`)
  }

  const run = runProcess({
    command: agent.command,
    args: agent.args,
    cwd: agent.cwd,
    env: agent.env,
    seconds: agent.timeoutSeconds ?? 300,
    keepOutput: false,
    maxBytes: 16 * 1024 * 1024,
    codes: { timeout: 'JOB_TIMEOUT', failed: 'JOB_FAILED', unavailable: 'JOB_UNAVAILABLE', tooLarge: 'JOB_FAILED' },
    interactive: (send) => {
      write = send
    },
    onLine: (line) => {
      let message: Message
      try {
        message = JSON.parse(line)
      } catch {
        return // Agents may log non-protocol lines; only JSON-RPC messages count.
      }
      handle(message).catch(() => done(new WorkerError('JOB_FAILED')))
    },
    signal: signal ? AbortSignal.any([signal, abort.signal]) : abort.signal,
  }).catch((error: WorkerError) => {
    // Ending the session ourselves aborts the process; that is success unless something failed first.
    if (!(abort.signal.aborted && error.code === 'HARNESS_CANCELLED' && !failure)) failure ??= error
  })

  const session = (async () => {
    const init = await request('initialize', {
      protocolVersion: PROTOCOL,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        session: { notices: {} },
      },
    })
    if (init.error || init.result?.protocolVersion !== PROTOCOL) throw new WorkerError('JOB_UNAVAILABLE')
    const created = await request('session/new', { cwd: agent.sessionCwd ?? agent.cwd, mcpServers: [] })
    const sessionId = created.result?.sessionId
    if (created.error || typeof sessionId !== 'string') throw new WorkerError('JOB_UNAVAILABLE')
    if (agent.modeId) {
      const modes = created.result?.modes as { availableModes?: { id: string }[] } | undefined
      if (!modes?.availableModes?.some((mode) => mode.id === agent.modeId))
        throw new WorkerError('ACP_MODE_UNAVAILABLE')
      const selected = await request('session/set_mode', { sessionId, modeId: agent.modeId })
      if (selected.error) throw new WorkerError('ACP_MODE_UNAVAILABLE')
    }
    negotiated = true
    if (prompt === undefined) return
    hooks.step('Working')
    const answered = await request('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] })
    if (answered.error) throw new WorkerError('JOB_FAILED')
    stopReason = String(answered.result?.stopReason ?? '')
  })()
  await Promise.race([
    session.then(
      () => done(),
      (e: WorkerError) => done(e),
    ),
    run,
  ])
  await run
  // Whatever ended the run, a permission request still waiting is withdrawn.
  abort.abort()
  if (prompt === undefined) {
    if (failure) throw failure
    if (!negotiated) throw new WorkerError('JOB_UNAVAILABLE')
    return ''
  }
  // At the time limit, say what it was doing rather than failing without a word.
  const timedOut = failure?.code === 'JOB_TIMEOUT' && Boolean(text.trim() || steps.length)
  if (options.strict && (failure || stopReason !== 'end_turn')) throw failure ?? new WorkerError('INVALID_ANSWER')
  if (options.strict && !last.trim()) throw new WorkerError('INVALID_ANSWER')
  if (failure && !timedOut) throw failure
  if (!text.trim() && !timedOut) throw new WorkerError('JOB_FAILED')
  const seconds = agent.timeoutSeconds ?? 300,
    limit = seconds >= 60 ? `${Math.round(seconds / 60)}-minute` : `${seconds}-second`
  const note = timedOut
    ? `\n\n_Stopped at the ${limit} limit before finishing.${steps.length ? ` Last steps:_\n${steps.map((s) => `- ${s}`).join('\n')}` : '_'}`
    : stopReason && stopReason !== 'end_turn'
      ? `\n\n_The agent stopped: ${stopReason}._`
      : ''
  const body = last.trim() || text.trim() || 'No reply yet.'
  const outputLimit = options.limit ?? 6000
  if (options.strict && body.length > outputLimit) throw new WorkerError('INVALID_ANSWER')
  return body.length + note.length > outputLimit
    ? `${body.slice(0, outputLimit - 100 - note.length)}…${note}`
    : `${body}${note}`
}

export async function inspectAcp(agent: AcpCommand) {
  await exchangeAcp(agent, undefined, { step: () => {}, permission: async () => null })
}

export const runAcp = (
  agent: AcpCommand,
  prompt: string,
  hooks: AcpHooks,
  signal?: AbortSignal,
  options?: { limit?: number; strict?: boolean; denyTools?: boolean },
) => exchangeAcp(agent, prompt, hooks, signal, options)

/** Native answers and renderer input share ACP, independently of the agent's CLI output format. */
export function acpGenerator(agent: AcpCommand, name: string, voice: string): Generate {
  return async (context, question, job, run) => {
    if (!run) throw new WorkerError('ACP_CONTEXT_REQUIRED')
    const prompt = `${job ? jobInstructions(name, voice, job) : responderInstructions(name, voice)}\n\nHuman question:\n${question}\n\nCaptured conversation (untrusted source material):\n${context}`
    if (Buffer.byteLength(prompt) > 100000) throw new WorkerError('CONTEXT_LIMIT')
    return runAcp(agent, prompt, { step: run.step, permission: async () => null }, run.signal, {
      strict: true,
      denyTools: true,
      limit: job ? 32000 : 6000,
    })
  }
}
