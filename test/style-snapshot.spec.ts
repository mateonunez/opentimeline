import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compare } from '../scripts/style-snapshot.ts'

const snapshot = (values: string[], elements: Record<string, number[]>) => ({
  values,
  captures: { '/ @1440 light': { props: ['color', 'width'], elements } },
})

test('style snapshots compare values by property, not by interned index', () => {
  const before = snapshot(['red', '10px'], { html: [0, 1] })
  const after = snapshot(['10px', 'red'], { html: [1, 0] })
  const { counts, lines } = compare(before, after)
  assert.equal(counts.elements, 1)
  assert.equal(counts.differentValues, 0)
  assert.deepEqual(lines, [])
})

test('style snapshots report changed values and elements present on one side only', () => {
  const before = snapshot(['red', '10px', 'blue'], { html: [0, 1], 'html>body:1': [0, 1] })
  const after = snapshot(['red', '10px', 'blue'], { html: [2, 1], 'html>main:1': [0, 1] })
  const { counts, lines, byCapture } = compare(before, after)
  assert.deepEqual(
    { values: counts.differentValues, before: counts.onlyBefore, after: counts.onlyAfter },
    { values: 1, before: 1, after: 1 },
  )
  assert.ok(lines.includes('/ @1440 light html color: red → blue'))
  assert.equal(byCapture['/ @1440 light'], 3)
})
