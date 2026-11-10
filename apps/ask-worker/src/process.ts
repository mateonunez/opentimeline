import { spawn } from 'node:child_process'
import { WorkerError } from './worker.ts'

/** The only variables a trusted local command inherits; credentials reach it only through its own declared `env`. */
export const inheritedEnv = () =>
  Object.fromEntries(
    ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'SHELL', 'TERM'].flatMap((k) =>
      process.env[k] ? [[k, process.env[k]!]] : [],
    ),
  )

export interface ProcessOptions {
  command: string
  args: string[]
  cwd?: string
  env?: Record<string, string>
  /** Written to stdin, which then closes. */
  input?: string
  /** Keeps stdin open for a line protocol (ACP); `write` sends one line. */
  interactive?: (write: (line: string) => void) => void
  seconds: number
  /** Error codes for a timeout, a non-zero exit, a command that cannot start and output beyond the limit. */
  codes: { timeout: string; failed: string; unavailable: string; tooLarge: string }
  onLine?: (line: string) => void
  /** Keep stdout to return it (default); a protocol that streams lines does not need it. */
  keepOutput?: boolean
  maxBytes?: number
  signal?: AbortSignal
}

/**
 * Runs a trusted command without a shell, in its own process group, within a time and output budget. A timeout,
 * an abort or too much output sends SIGTERM to the group first, so a renderer can close the browser it started,
 * then SIGKILL three seconds later.
 */
export function runProcess(options: ProcessOptions) {
  const { codes, signal } = options,
    maxBytes = options.maxBytes ?? 1024 * 1024
  return new Promise<string>((resolve, reject) => {
    if (signal?.aborted) return reject(new WorkerError('HARNESS_CANCELLED'))
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: { ...inheritedEnv(), ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
      shell: false,
    })
    let out = '',
      pending = '',
      bytes = 0,
      settled = false,
      failure: WorkerError | undefined,
      force: ReturnType<typeof setTimeout> | undefined
    const group = (sig: NodeJS.Signals) => {
      if (child.pid)
        try {
          process.kill(-child.pid, sig)
        } catch {}
    }
    const kill = (code: string) => {
      if (failure) return
      failure = new WorkerError(code)
      force = setTimeout(() => group('SIGKILL'), 3000)
      group('SIGTERM')
    }
    const timer = setTimeout(() => kill(codes.timeout), options.seconds * 1000)
    const abort = () => kill('HARNESS_CANCELLED')
    signal?.addEventListener('abort', abort, { once: true })
    const finish = (error?: WorkerError) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (force) clearTimeout(force)
      signal?.removeEventListener('abort', abort)
      if (pending.trim()) options.onLine?.(pending)
      if (error) reject(error)
      else resolve(out)
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      bytes += Buffer.byteLength(chunk)
      if (bytes > maxBytes) return kill(codes.tooLarge)
      if (options.keepOutput !== false) out += chunk
      if (!options.onLine) return
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) if (line.trim()) options.onLine(line)
    })
    // Commands can print prompts, provider errors or rendered data to stderr; keep them out of worker logs.
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', () => {
      failure ??= new WorkerError(codes.unavailable)
      finish(failure)
    })
    child.on('close', (code) => {
      if (failure) group('SIGKILL')
      finish(failure ?? (code === 0 ? undefined : new WorkerError(codes.failed)))
    })
    if (options.interactive) options.interactive((line) => child.stdin.write(`${line}\n`))
    else child.stdin.end(options.input)
  })
}
