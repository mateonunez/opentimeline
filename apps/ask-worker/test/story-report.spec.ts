import assert from 'node:assert/strict'
import { readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { renderReport, validateReport } from '../jobs/story-report.ts'
import { loadJobs, runJob } from '../src/job.ts'

const event = '/events/4b3207f0-c1b2-4ea4-89cf-72460933a5b5'
const input = {
  title: 'Standup <script>alert(1)</script>',
  summary: 'Three items "shipped" & one blocker.',
  sections: [{ heading: 'Done', paragraphs: ['<img src=x onerror=alert(1)>'], bullets: ['x'.repeat(400)], extra: 1 }],
  sources: [
    { label: 'The story', url: event },
    { label: 'A PR', url: 'https://github.com/acme/app/pull/1' },
    { label: 'Script', url: 'javascript:alert(1)' },
    { label: 'Data', url: 'data:text/html,hi' },
    { label: 'Plain http', url: 'http://example.com/' },
  ],
}

test('a report is escaped text with no script, and only safe links survive', () => {
  const report = validateReport(input, 'http://127.0.0.1:4430')
  assert.deepEqual(
    report.sources.map((s) => s.url),
    [`http://127.0.0.1:4430${event}`, 'https://github.com/acme/app/pull/1'],
  )
  assert.equal(report.sections[0].bullets[0].length, 300)
  assert.deepEqual(
    validateReport(input).sources.map((s) => s.url),
    ['https://github.com/acme/app/pull/1'],
    'without a base, Timeline paths have nowhere to point',
  )
  const html = renderReport(report, '2026-11-04T10:00:00.000Z')
  assert.ok(!/<script|<img|onerror=/i.test(html.replace(/&lt;[^&]*&gt;/g, '')), 'no live markup from the data')
  assert.ok(html.includes('Standup &lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(html.includes('&quot;shipped&quot; &amp; one blocker'))
  assert.ok(!html.includes('javascript:') && !html.includes('data:text'))
  assert.throws(() => validateReport({ title: 'x', summary: 'y', sections: [] }), /at least one section/)
  assert.throws(() => validateReport({ title: 3, summary: 'y', sections: [{ heading: 'h' }] }), /title must be text/)
})

test('the worker runs the report job end to end through its AG-UI contract', async () => {
  const [job] = await loadJobs({
    'story-report': {
      title: 'HTML report',
      description: 'Writes the conversation up as a standalone HTML report.',
      command: process.execPath,
      args: [resolve(import.meta.dirname, '../jobs/story-report.ts'), '--base', 'http://127.0.0.1:4430'],
      cwd: resolve(import.meta.dirname, '..'),
    },
  })
  assert.equal((job.schema as { required: string[] }).required.join(), 'title,summary,sections')
  const steps: string[] = []
  const run = await runJob(job, input, { thread: 't', run: 'r' }, (s) => steps.push(s))
  try {
    assert.deepEqual(steps, ['write'])
    assert.equal(run.result.files[0].path, 'report.html')
    assert.equal(run.result.files[0].type, 'artifact')
    const html = await readFile(join(run.directory, 'report.html'), 'utf8')
    assert.ok(html.startsWith('<!doctype html>') && html.includes(`http://127.0.0.1:4430${event}`))
  } finally {
    await rm(run.directory, { recursive: true, force: true })
  }
  await assert.rejects(
    runJob(job, { title: 'x' }, { thread: 't', run: 'r' }, () => {}),
    { message: 'JOB_FAILED' },
  )
})
