import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chartIssue } from '@opentimeline/events'
import { chartFromTable } from '../apps/web/lib/chart-table.ts'
import { restoreBlocks } from '../apps/web/lib/composer-draft.ts'

const fields = {
  title: 'Local build rehearsal',
  summary: 'Illustrative data only.',
  unit: 'builds',
  source: 'Local fixture',
  sourceUrl: '',
  caveat: '',
  table: 'Day\tBuilt\tPassed\nMon\t-2\t0\nTue\t3\t',
}
test('spreadsheet chart import preserves missing measurements and validates data before restoring drafts', () => {
  const result = chartFromTable(fields)
  assert.ok(result.ok)
  assert.deepEqual(result.chart.series[1].values, [0, null])
  assert.equal(chartIssue(result.chart), null)
  assert.deepEqual(restoreBlocks([result.chart]), [result.chart])
  const mismatch = { ...result.chart, labels: ['Mon', 'Tue', 'Wed'] }
  assert.ok(chartIssue(mismatch))
  assert.deepEqual(restoreBlocks([mismatch]), [])
  assert.ok(chartIssue({ ...result.chart, series: [result.chart.series[0], result.chart.series[0]] }))
  for (const value of [Number.NaN, Infinity, 1e13])
    assert.deepEqual(restoreBlocks([{ ...result.chart, series: [{ name: 'Invalid', values: [0, value] }] }]), [])
  for (const table of [
    'Day\tCount\nMon\t2\nMon\t3',
    'Day\tCount\nMon\t0x12\nTue\t1',
    'Day\tCount\nMon\t\nTue\t',
    'Day\tCount\nMon\t1,2\nTue\t3',
    'Day\tCount\nMon\t1\nTue\t2\textra',
  ])
    assert.equal(chartFromTable({ ...fields, table }).ok, false, table)
  assert.equal(chartFromTable({ ...fields, sourceUrl: 'javascript:alert(1)' }).ok, false)
})

test('categorical charts keep their kind and reject signed values instead of distorting bars', () => {
  for (const kind of ['bar', 'hbar', 'stacked', 'stat'] as const) {
    const r = chartFromTable({ ...fields, kind, table: 'Day\tCount\nMon\t0\nTue\t3' })
    assert.ok(r.ok)
    assert.equal(r.chart.chart, kind)
    assert.deepEqual(r.chart.series[0].values, [0, 3])
    assert.equal(chartFromTable({ ...fields, kind }).ok, false)
  }
})
