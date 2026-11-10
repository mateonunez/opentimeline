// Ask job "video-recap" (ADR 0035): renders validated recap data with the Recap composition.
// stdout carries AG-UI lifecycle events, one JSON object per line; everything else goes to stderr.
//   node scripts/recap-job.ts --schema                     prints the input JSON Schema
//   node scripts/recap-job.ts --input <data.json> --output-dir <dir> [--thread <id>] [--run <id>]
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { FPS, recapChapters, recapSchema, recapTimeline, recapTranscript, validateRecap } from '../src/recap-data.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { values } = parseArgs({
  options: {
    input: { type: 'string' },
    'output-dir': { type: 'string' },
    thread: { type: 'string' },
    run: { type: 'string' },
    schema: { type: 'boolean' },
  },
})
if (values.schema) {
  process.stdout.write(`${JSON.stringify(recapSchema)}\n`)
  process.exit(0)
}
const threadId = values.thread ?? 'recap'
const runId = values.run ?? randomUUID()
const emit = (event: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify({ ...event, timestamp: Date.now() })}\n`)

// Remotion prints "Rendered 120/3469"; every tenth becomes an AG-UI activity the worker shows as "render 40%".
function remotion(args: string[], step?: string) {
  return new Promise<void>((done, fail) => {
    const child = spawn(join(root, 'node_modules/.bin/remotion'), args, {
      cwd: root,
      stdio: ['ignore', 'pipe', 'inherit'],
      shell: false,
    })
    let reported = 0
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      process.stderr.write(chunk)
      if (!step) return
      for (const [, done, total] of chunk.matchAll(/Rendered (\d+)\/(\d+)/g)) {
        const percent = Math.floor((Number(done) / Number(total)) * 10) * 10
        if (percent > reported && percent < 100) {
          reported = percent
          emit({ type: 'ACTIVITY_SNAPSHOT', messageId: runId, activityType: 'progress', content: { step, percent } })
        }
      }
    })
    child.on('error', fail)
    child.on('close', (code) => (code === 0 ? done() : fail(new Error(`Remotion exited with ${code}.`))))
  })
}

emit({ type: 'RUN_STARTED', threadId, runId })
try {
  if (!values.input || !values['output-dir'])
    throw Object.assign(new Error('Pass --input and --output-dir.'), { code: 'USAGE' })
  let props: ReturnType<typeof validateRecap>
  try {
    props = validateRecap(JSON.parse(await readFile(values.input, 'utf8')))
  } catch (error) {
    throw Object.assign(new Error((error as Error).message), { code: 'INVALID_INPUT' })
  }
  const dir = resolve(values['output-dir'])
  const propsFile = join(dir, 'props.json')
  await writeFile(propsFile, JSON.stringify(props), { mode: 0o600 })
  emit({ type: 'STEP_STARTED', stepName: 'render' })
  // prettier-ignore
  await remotion(
    [
      'render',
      'src/index.ts',
      'Recap',
      join(dir, 'recap.mp4'),
      `--props=${propsFile}`,
      '--codec=h264',
      '--pixel-format=yuv420p',
      '--color-space=bt709',
      '--crf=23',
      '--log=warn',
    ],
    'render',
  )
  emit({ type: 'STEP_FINISHED', stepName: 'render' })
  // The opening fades in from black, so the player shows a frame of the finished title instead.
  emit({ type: 'STEP_STARTED', stepName: 'poster' })
  await remotion([
    'still',
    'src/index.ts',
    'Recap',
    join(dir, 'poster.png'),
    `--props=${propsFile}`,
    '--frame=60',
    '--log=warn',
  ])
  emit({ type: 'STEP_FINISHED', stepName: 'poster' })
  const seconds = Math.round(recapTimeline(props).total / FPS)
  const length = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  emit({
    type: 'RUN_FINISHED',
    threadId,
    runId,
    result: {
      text: `Video recap of **${props.title}**: ${props.scenes.length} scenes, ${length}. The scenes summarize the captured conversation; they are not a new check.`,
      files: [
        {
          path: 'recap.mp4',
          type: 'video',
          bytes: (await stat(join(dir, 'recap.mp4'))).size,
          description: `Video recap: ${props.title}. ${props.scenes.map((s) => s.title).join(' · ')}`.slice(0, 1000),
          chapters: recapChapters(props),
          transcript: recapTranscript(props),
        },
        { path: 'poster.png', type: 'image', posterFor: 'recap.mp4', alt: `Title card: ${props.title}` },
      ],
    },
  })
} catch (error) {
  emit({
    type: 'RUN_ERROR',
    message: (error as Error).message.slice(0, 300),
    code: (error as { code?: string }).code ?? 'RENDER_FAILED',
  })
  process.exitCode = 1
}
