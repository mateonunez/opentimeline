import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, isAbsolute, join } from 'node:path'
import type { AskAttachment } from '@opentimeline/events'
import { runProcess } from './process.ts'
import { WorkerError } from './worker.ts'

/**
 * Ask jobs (ADR 0035). The operator declares each job in the local worker configuration; Timeline only enables
 * declared jobs. The model never runs anything: it returns data, and this trusted command turns the data into files.
 *
 * Command contract:
 *   <command> <args> --schema                       prints the input JSON Schema and exits 0
 *   <command> <args> --input <file> --output-dir <dir> --thread <conversation> --run <ask>
 * stdout is AG-UI events, one JSON object per line: RUN_STARTED, STEP_STARTED/STEP_FINISHED {stepName},
 * optional ACTIVITY_SNAPSHOT {activityType: "progress", content: {step, percent}},
 * then RUN_FINISHED {result: {text?, files: [{path, type, ...}]}} or RUN_ERROR {message, code?}.
 */
export interface AskJobConfig {
  title: string
  description: string
  command: string
  args: string[]
  cwd: string
  timeoutSeconds?: number
  env?: Record<string, string>
  /** `acp`: the command is an Agent Client Protocol agent the worker delegates the question to (ADR 0043). */
  protocol?: 'acp'
  /** The agent's working directory as the agent sees it, when that differs from `cwd`, as inside a container. */
  sessionCwd?: string
  modeId?: string
}
export interface LoadedJob extends AskJobConfig {
  name: string
  schema: Record<string, unknown>
}
export interface JobFile {
  path: string
  type: 'video' | 'image' | 'artifact'
  bytes: number
  description?: string
  title?: string
  alt?: string
  chapters?: { at: number; title: string }[]
  transcript?: string
  /** An image that is the named video's poster rather than an attachment of its own. */
  posterFor?: string
}
export interface JobResult {
  text?: string
  files: JobFile[]
}
export type Upload = (type: JobFile['type'], filename: string, bytes: Buffer) => Promise<{ id: string }>

const NAME = /^[a-z][a-z0-9-]{0,47}$/
// Ask requests expire 10 minutes after the question, and the answer still needs the model call and uploads.
const MAX_SECONDS = 420
// A delegated agent does real work; its Ask stays open for the declared run (ADR 0043).
const MAX_ACP_SECONDS = 1800
// The API's own upload limits: a larger file would fail only after the whole render.
const FILE_LIMITS = { video: 50 * 1024 * 1024, image: 8 * 1024 * 1024, artifact: 10 * 1024 * 1024 }

export function validateJobs(value: unknown): asserts value is Record<string, AskJobConfig> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkerError('INVALID_JOB_CONFIG')
  const entries = Object.entries(value as Record<string, AskJobConfig>)
  if (entries.length > 8) throw new WorkerError('INVALID_JOB_CONFIG')
  for (const [name, job] of entries)
    if (
      !NAME.test(name) ||
      !job ||
      typeof job.title !== 'string' ||
      !job.title.trim() ||
      job.title.length > 60 ||
      typeof job.description !== 'string' ||
      !job.description.trim() ||
      job.description.length > 240 ||
      typeof job.command !== 'string' ||
      !isAbsolute(job.command) ||
      typeof job.cwd !== 'string' ||
      !isAbsolute(job.cwd) ||
      !Array.isArray(job.args) ||
      job.args.length > 40 ||
      job.args.some((a) => typeof a !== 'string' || a.length > 4000) ||
      (job.protocol !== undefined && job.protocol !== 'acp') ||
      (job.sessionCwd !== undefined &&
        (job.protocol !== 'acp' || typeof job.sessionCwd !== 'string' || !isAbsolute(job.sessionCwd))) ||
      (job.modeId !== undefined &&
        (job.protocol !== 'acp' || typeof job.modeId !== 'string' || !job.modeId.trim() || job.modeId.length > 64)) ||
      (job.timeoutSeconds !== undefined &&
        (!Number.isInteger(job.timeoutSeconds) ||
          job.timeoutSeconds < 10 ||
          job.timeoutSeconds > (job.protocol === 'acp' ? MAX_ACP_SECONDS : MAX_SECONDS))) ||
      (job.env !== undefined &&
        (!job.env ||
          typeof job.env !== 'object' ||
          Array.isArray(job.env) ||
          Object.entries(job.env).some(([k, v]) => !/^[A-Z_][A-Z0-9_]*$/.test(k) || typeof v !== 'string')))
    )
      throw new WorkerError('INVALID_JOB_CONFIG')
}

/** Runs the trusted command (see runProcess) and returns stdout within the limits. */
function execute(
  job: AskJobConfig,
  extra: string[],
  seconds: number,
  onLine?: (line: string) => void,
  signal?: AbortSignal,
) {
  return runProcess({
    command: job.command,
    args: [...job.args, ...extra],
    cwd: job.cwd,
    env: job.env,
    seconds,
    codes: { timeout: 'JOB_TIMEOUT', failed: 'JOB_FAILED', unavailable: 'JOB_UNAVAILABLE', tooLarge: 'JOB_FAILED' },
    onLine,
    signal,
  })
}

/** Asks each declared command for its input schema once, at start. */
export async function loadJobs(config: Record<string, AskJobConfig>): Promise<LoadedJob[]> {
  validateJobs(config)
  const jobs: LoadedJob[] = []
  for (const [name, job] of Object.entries(config)) {
    // A delegated agent takes the question itself; there is no input for the model to write.
    if (job.protocol === 'acp') {
      jobs.push({ ...job, name, schema: {} })
      continue
    }
    const out = await execute(job, ['--schema'], 30)
    let schema: unknown
    try {
      schema = JSON.parse(out)
    } catch {
      throw new WorkerError('INVALID_JOB_SCHEMA')
    }
    if (!schema || typeof schema !== 'object' || Array.isArray(schema) || out.length > 16000)
      throw new WorkerError('INVALID_JOB_SCHEMA')
    jobs.push({ ...job, name, schema: schema as Record<string, unknown> })
  }
  return jobs
}

/** The model's reply for a job: one JSON object, optionally inside a code fence, at most 64 KB. */
export function jobInput(text: string): Record<string, unknown> {
  const body = text
    .trim()
    .replace(/^```(?:json)?\s*\n/, '')
    .replace(/\n```$/, '')
  if (Buffer.byteLength(body) > 64000) throw new WorkerError('INVALID_ANSWER')
  try {
    const value = JSON.parse(body)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  throw new WorkerError('INVALID_ANSWER')
}

function jobResult(event: Record<string, unknown>): JobResult {
  const result = event.result as JobResult | undefined
  if (
    !result ||
    typeof result !== 'object' ||
    (result.text !== undefined && (typeof result.text !== 'string' || result.text.length > 6000)) ||
    !Array.isArray(result.files) ||
    result.files.length > 4 ||
    result.files.some(
      (f) =>
        !f ||
        typeof f.path !== 'string' ||
        // A bare file name inside the output directory; never a path the job could point elsewhere.
        !/^[A-Za-z0-9][\w.-]{0,99}$/.test(f.path) ||
        !['video', 'image', 'artifact'].includes(f.type) ||
        (f.posterFor !== undefined &&
          (f.type !== 'image' || !result.files.some((v) => v.type === 'video' && v.path === f.posterFor))),
    )
  )
    throw new WorkerError('JOB_FAILED')
  return result
}

/** Runs one job on validated-by-the-job input; the caller removes `directory` once the files are uploaded. */
export async function runJob(
  job: LoadedJob,
  input: Record<string, unknown>,
  ids: { thread: string; run: string },
  onStep: (step: string) => void,
  signal?: AbortSignal,
): Promise<{ result: JobResult; directory: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-job-'))
  try {
    const file = join(directory, 'input.json')
    await writeFile(file, JSON.stringify(input), { mode: 0o600 })
    let finished: JobResult | undefined, error: string | undefined
    await execute(
      job,
      ['--input', file, '--output-dir', directory, '--thread', ids.thread, '--run', ids.run],
      job.timeoutSeconds ?? 300,
      (line) => {
        let event: Record<string, unknown>
        try {
          event = JSON.parse(line)
        } catch {
          return
        }
        if (event.type === 'STEP_STARTED' && typeof event.stepName === 'string') onStep(event.stepName.slice(0, 60))
        else if (event.type === 'ACTIVITY_SNAPSHOT' && event.activityType === 'progress') {
          const { step, percent } = (event.content ?? {}) as { step?: unknown; percent?: unknown }
          if (
            typeof step === 'string' &&
            Number.isInteger(percent) &&
            (percent as number) >= 0 &&
            (percent as number) <= 100
          )
            onStep(`${step.slice(0, 50)} ${percent}%`)
        }
        // Only the code: a message may quote the data the job received.
        else if (event.type === 'RUN_ERROR')
          error = typeof event.code === 'string' && /^[A-Z_]{1,40}$/.test(event.code) ? event.code : 'RUN_ERROR'
        else if (event.type === 'RUN_FINISHED')
          // Never throw from a stream handler: an invalid result fails the run once the command exits.
          try {
            finished = jobResult(event)
          } catch {
            error = 'INVALID_RESULT'
          }
      },
      signal,
    ).catch((cause) => {
      // A job that reported RUN_ERROR usually exits non-zero too; keep its own code for the log.
      throw error && cause instanceof WorkerError && cause.code === 'JOB_FAILED'
        ? new WorkerError('JOB_FAILED', error)
        : cause
    })
    if (error || !finished) throw new WorkerError('JOB_FAILED', error ?? 'NO_RESULT')
    for (const f of finished.files) {
      const stat = await lstat(join(directory, f.path)).catch(() => null)
      if (!stat?.isFile() || stat.size > FILE_LIMITS[f.type]) throw new WorkerError('JOB_FAILED')
    }
    return { result: finished, directory }
  } catch (cause) {
    await rm(directory, { recursive: true, force: true })
    throw cause
  }
}

/** Uploads each produced file through the responder's own credential and returns the answer's attachments. */
export async function attach(result: JobResult, directory: string, upload: Upload): Promise<AskAttachment[]> {
  const attachments: AskAttachment[] = [],
    posters = new Map<string, string>()
  for (const f of result.files.filter((f) => f.posterFor)) {
    const { id } = await upload('image', f.path, await readFile(join(directory, f.path)))
    posters.set(f.posterFor!, id)
  }
  for (const f of result.files.filter((f) => !f.posterFor)) {
    const bytes = await readFile(join(directory, f.path))
    const { id } = await upload(f.type, f.path, bytes)
    const describe = (f.description ?? f.title ?? f.alt ?? f.path).slice(0, 1000)
    attachments.push(
      f.type === 'video'
        ? {
            type: 'video',
            assetId: id,
            description: describe,
            ...(posters.has(f.path) ? { posterAssetId: posters.get(f.path) } : {}),
            ...(f.chapters?.length ? { chapters: f.chapters } : {}),
            ...(f.transcript ? { transcript: f.transcript.slice(0, 8000) } : {}),
          }
        : f.type === 'image'
          ? { type: 'image', assetId: id, alt: (f.alt ?? describe).slice(0, 500) }
          : { type: 'artifact', assetId: id, title: (f.title ?? f.path).slice(0, 160), description: describe },
    )
  }
  return attachments
}

/** Media types the upload routes accept, by the produced file's extension. */
export const uploadType = (path: string) =>
  ({ '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' })[
    extname(path).toLowerCase()
  ] ?? 'application/octet-stream'
