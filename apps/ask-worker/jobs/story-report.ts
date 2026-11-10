// Ask job "story-report" (ADR 0035): writes validated report data as one standalone HTML document, an artifact that
// Timeline opens only on its sandboxed origin (ADR 0032). Every value is escaped text; the page carries no script.
//   node apps/ask-worker/jobs/story-report.ts --schema
//   node apps/ask-worker/jobs/story-report.ts [--base <web origin>] --input <data.json> --output-dir <dir> [--thread <id>] [--run <id>]
// --base turns /events/<id> sources into links back to Timeline; without it they are dropped (the sandbox has no Timeline origin).
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

export interface ReportSection {
  heading: string
  paragraphs: string[]
  bullets: string[]
}
export interface Report {
  title: string
  summary: string
  sections: ReportSection[]
  sources: { label: string; url: string }[]
}

const LIMITS = {
  title: 120,
  summary: 600,
  heading: 120,
  sections: 12,
  paragraphs: 6,
  paragraph: 1200,
  bullets: 12,
  bullet: 300,
  sources: 20,
  label: 160,
}

export const reportSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'sections'],
  properties: {
    title: {
      type: 'string',
      maxLength: LIMITS.title,
      description: 'The report title, naming the story and its covered period.',
    },
    summary: {
      type: 'string',
      maxLength: LIMITS.summary,
      description: 'Two or three sentences: what the conversation found, decided or still needs.',
    },
    sections: {
      type: 'array',
      minItems: 1,
      maxItems: LIMITS.sections,
      description: 'One section per topic of the conversation, in reading order; end with open questions if any.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['heading'],
        properties: {
          heading: { type: 'string', maxLength: LIMITS.heading },
          paragraphs: {
            type: 'array',
            maxItems: LIMITS.paragraphs,
            items: { type: 'string', maxLength: LIMITS.paragraph },
          },
          bullets: { type: 'array', maxItems: LIMITS.bullets, items: { type: 'string', maxLength: LIMITS.bullet } },
        },
      },
    },
    sources: {
      type: 'array',
      maxItems: LIMITS.sources,
      description: 'The supplied links the report relies on: Timeline /events/<id> paths or https URLs.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label', 'url'],
        properties: { label: { type: 'string', maxLength: LIMITS.label }, url: { type: 'string', maxLength: 2048 } },
      },
    },
  },
}

/** One line of plain text, cut with "…" when too long. */
function line(value: unknown, max: number, name: string): string {
  if (typeof value !== 'string') throw new Error(`${name} must be text.`)
  const v = value
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!v) throw new Error(`${name} must not be empty.`)
  return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v
}
const list = (value: unknown, max: number, each: number, name: string) =>
  value === undefined
    ? []
    : Array.isArray(value)
      ? value.slice(0, max).map((v, i) => line(v, each, `${name} ${i + 1}`))
      : []
const record = (value: unknown, name: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object.`)
  return value as Record<string, unknown>
}

/** Checks untrusted job input; types must be right, lengths and counts are cut, unknown fields ignored. */
export function validateReport(input: unknown, base?: string): Report {
  const o = record(input, 'The report')
  if (!Array.isArray(o.sections) || !o.sections.length) throw new Error('sections must hold at least one section.')
  return {
    title: line(o.title, LIMITS.title, 'title'),
    summary: line(o.summary, LIMITS.summary, 'summary'),
    sections: o.sections.slice(0, LIMITS.sections).map((s, i) => {
      const r = record(s, `Section ${i + 1}`)
      return {
        heading: line(r.heading, LIMITS.heading, `Section ${i + 1} heading`),
        paragraphs: list(r.paragraphs, LIMITS.paragraphs, LIMITS.paragraph, `Section ${i + 1} paragraph`),
        bullets: list(r.bullets, LIMITS.bullets, LIMITS.bullet, `Section ${i + 1} bullet`),
      }
    }),
    // Only https links and Timeline event paths survive; anything else (javascript:, data:, file:) is dropped.
    sources: (Array.isArray(o.sources) ? o.sources : []).slice(0, LIMITS.sources).flatMap((s) => {
      const r = s && typeof s === 'object' ? (s as Record<string, unknown>) : {}
      const url = typeof r.url === 'string' ? r.url.trim() : ''
      const href = /^\/events?\/[0-9a-f-]{36}$/i.test(url) && base ? `${base}${url}` : url
      if (!/^https?:\/\/[^\s"<>]+$/.test(href) || (href.startsWith('http:') && !href.startsWith(`${base}/`))) return []
      try {
        return [{ label: line(r.label, LIMITS.label, 'source label'), url: href }]
      } catch {
        return []
      }
    }),
  }
}

const html = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function renderReport(report: Report, generatedAt = new Date().toISOString()): string {
  const sections = report.sections
    .map(
      (s) => `<section>
<h2>${html(s.heading)}</h2>
${s.paragraphs.map((p) => `<p>${html(p)}</p>`).join('\n')}
${s.bullets.length ? `<ul>\n${s.bullets.map((b) => `<li>${html(b)}</li>`).join('\n')}\n</ul>` : ''}
</section>`,
    )
    .join('\n')
  const sources = report.sources.length
    ? `<section class="sources">
<h2>Sources</h2>
<ol>
${report.sources.map((s) => `<li><a href="${html(s.url)}" rel="noopener noreferrer" target="_blank">${html(s.label)}</a></li>`).join('\n')}
</ol>
</section>`
    : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${html(report.title)}</title>
<style>
:root { color-scheme: light dark; --bg: #fafaf9; --fg: #171717; --muted: #57534e; --line: #e7e5e4; --accent: #b45309; }
@media (prefers-color-scheme: dark) { :root { --bg: #0e0e0e; --fg: #f5f5f5; --muted: #a3a3a3; --line: #2e2e2e; --accent: #f59e0b; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 68ch; margin: 0 auto; padding: 32px max(16px, env(safe-area-inset-left, 0px)) 48px; }
header { border-bottom: 2px solid var(--accent); padding-bottom: 16px; margin-bottom: 24px; }
h1 { font-size: 1.75rem; line-height: 1.2; margin: 0 0 8px; text-wrap: balance; }
.summary { font-size: 1.1rem; color: var(--fg); margin: 0; }
.meta { color: var(--muted); font-size: 0.85rem; margin: 12px 0 0; }
h2 { font-size: 1.2rem; margin: 28px 0 8px; }
section { border-top: 1px solid var(--line); }
section:first-of-type { border-top: 0; }
li { margin: 4px 0; }
a { color: var(--accent); }
</style>
</head>
<body>
<main>
<header>
<h1>${html(report.title)}</h1>
<p class="summary">${html(report.summary)}</p>
<p class="meta">Written from a Timeline conversation by an Ask job on ${html(generatedAt.slice(0, 10))}. It summarizes what the conversation reports; it is not a new check.</p>
</header>
${sections}
${sources}
</main>
</body>
</html>
`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      'output-dir': { type: 'string' },
      thread: { type: 'string' },
      run: { type: 'string' },
      base: { type: 'string' },
      schema: { type: 'boolean' },
    },
  })
  if (values.schema) {
    process.stdout.write(`${JSON.stringify(reportSchema)}\n`)
    process.exit(0)
  }
  const threadId = values.thread ?? 'report',
    runId = values.run ?? randomUUID()
  const emit = (event: Record<string, unknown>) =>
    process.stdout.write(`${JSON.stringify({ ...event, timestamp: Date.now() })}\n`)
  emit({ type: 'RUN_STARTED', threadId, runId })
  try {
    if (!values.input || !values['output-dir'])
      throw Object.assign(new Error('Pass --input and --output-dir.'), { code: 'USAGE' })
    let report: Report
    try {
      const base = values.base ? new URL(values.base).origin : undefined
      report = validateReport(JSON.parse(await readFile(values.input, 'utf8')), base)
    } catch (error) {
      throw Object.assign(new Error((error as Error).message), { code: 'INVALID_INPUT' })
    }
    emit({ type: 'STEP_STARTED', stepName: 'write' })
    await writeFile(join(resolve(values['output-dir']), 'report.html'), renderReport(report), { mode: 0o600 })
    emit({ type: 'STEP_FINISHED', stepName: 'write' })
    emit({
      type: 'RUN_FINISHED',
      threadId,
      runId,
      result: {
        text: `HTML report: **${report.title}**, ${report.sections.length} sections. Open it with Preview; it summarizes the conversation and is not a new check.`,
        files: [
          { path: 'report.html', type: 'artifact', title: report.title, description: report.summary.slice(0, 1000) },
        ],
      },
    })
  } catch (error) {
    emit({
      type: 'RUN_ERROR',
      message: (error as Error).message.slice(0, 300),
      code: (error as { code?: string }).code ?? 'REPORT_FAILED',
    })
    process.exitCode = 1
  }
}
