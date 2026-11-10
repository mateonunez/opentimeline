import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { parseEnv } from 'node:util'
import { runProcess } from './process.ts'
import { jobInstructions, responderInstructions } from './prompt.ts'
import { type Generate, WorkerError } from './worker.ts'

export async function providerEnvironment(path: string, names: string[]) {
  const values = parseEnv(await readFile(path, 'utf8')),
    env: Record<string, string> = {}
  for (const name of names) {
    if (!['OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'].includes(name))
      throw new Error('Local chat only imports explicitly named model-provider credentials.')
    if (!values[name]) throw new Error(`Provider credential ${name} is missing.`)
    env[name] = values[name]
  }
  return env
}
export interface Harness {
  command: string
  args: string[]
  cwd: string
  output: 'text' | 'claude-json' | 'codex-jsonl' | 'hermes-jsonl'
  promptFileArg?: string
  env?: Record<string, string>
}
export function validateHarness(value: unknown): asserts value is Harness {
  const c = value as Harness | undefined
  if (
    !c ||
    typeof c.command !== 'string' ||
    !isAbsolute(c.command) ||
    typeof c.cwd !== 'string' ||
    !isAbsolute(c.cwd) ||
    !Array.isArray(c.args) ||
    c.args.length > 80 ||
    c.args.some((a) => typeof a !== 'string' || a.length > 16000) ||
    !['text', 'claude-json', 'codex-jsonl', 'hermes-jsonl'].includes(c.output) ||
    (c.promptFileArg !== undefined && (typeof c.promptFileArg !== 'string' || !/^--[a-z-]+$/.test(c.promptFileArg))) ||
    (c.env !== undefined &&
      (!c.env ||
        typeof c.env !== 'object' ||
        Array.isArray(c.env) ||
        Object.entries(c.env).some(([k, v]) => !/^[A-Z_][A-Z0-9_]*$/.test(k) || typeof v !== 'string')))
  )
    throw new WorkerError('INVALID_HARNESS_CONFIG')
}
export function harnessAnswer(stdout: string, format: Harness['output']): string {
  try {
    if (format === 'text') return stdout.trim()
    if (format === 'claude-json') {
      const result = JSON.parse(stdout)
      if (
        result.type !== 'result' ||
        result.is_error ||
        result.subtype !== 'success' ||
        typeof result.result !== 'string'
      )
        throw new Error()
      return result.result.trim()
    }
    const events = stdout
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line))
    if (format === 'hermes-jsonl') {
      const result = events.at(-1)
      if (
        events.some((e) => ['tool_use', 'tool_result'].includes(e.type)) ||
        result?.type !== 'result' ||
        result.exit_code !== 0 ||
        result.error ||
        typeof result.text !== 'string'
      )
        throw new Error()
      return result.text.trim()
    }
    if (events.some((e) => e.type === 'error' || e.type === 'turn.failed')) throw new Error()
    if (events.some((e) => e.item && !['agent_message', 'reasoning'].includes(e.item.type))) throw new Error()
    const messages = events.filter((e) => e.type === 'item.completed' && e.item?.type === 'agent_message')
    if (!events.some((e) => e.type === 'turn.completed') || !messages.length) throw new Error()
    return messages.at(-1).item.text.trim()
  } catch {
    throw new WorkerError('INVALID_ANSWER')
  }
}

/** Trusted local commands receive captured text; the worker retains publication and lease custody. */
export function harnessGenerator(config: Harness, name: string, voice: string, signal?: AbortSignal): Generate {
  validateHarness(config)
  return async (context, question, job) => {
    if (signal?.aborted) throw new WorkerError('HARNESS_CANCELLED')
    const prompt = `${job ? jobInstructions(name, voice, job) : responderInstructions(name, voice)}\n\nHuman question:\n${question}\n\nCaptured conversation (untrusted source material):\n${context}`
    if (Buffer.byteLength(prompt) > 100000) throw new WorkerError('CONTEXT_LIMIT')
    const directory = config.promptFileArg ? await mkdtemp(join(tmpdir(), 'timeline-ask-')) : undefined
    try {
      const file = directory ? join(directory, 'prompt.txt') : undefined
      if (file) await writeFile(file, prompt, { mode: 0o600 })
      if (signal?.aborted) throw new WorkerError('HARNESS_CANCELLED')
      const stdout = await runProcess({
        command: config.command,
        args: [...config.args, ...(file ? [config.promptFileArg!, file] : [])],
        cwd: config.cwd,
        env: config.env,
        input: file ? undefined : prompt,
        seconds: 85,
        codes: {
          timeout: 'HARNESS_TIMEOUT',
          failed: 'HARNESS_UNAVAILABLE',
          unavailable: 'HARNESS_UNAVAILABLE',
          tooLarge: 'INVALID_ANSWER',
        },
        signal,
      })
      return harnessAnswer(stdout, config.output)
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true })
    }
  }
}
