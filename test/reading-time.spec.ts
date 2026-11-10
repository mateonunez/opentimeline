import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readingMinutes } from '../apps/web/lib/reading-time.ts'

test('reading time counts words at 230 a minute plus a few seconds per visual, never below a minute', () => {
  const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ')
  assert.equal(readingMinutes([{ type: 'text', text: words(10) }]), 1)
  assert.equal(readingMinutes([{ type: 'text', text: words(920) }]), 4)
  const table = {
    type: 'table' as const,
    title: 'Synthetic',
    columns: ['a'],
    rows: Array.from({ length: 50 }, () => [words(5)]),
    source: { label: 'fixture' },
  }
  // 250 words in the table and 20 seconds to scan it.
  assert.equal(readingMinutes([table]), 1)
  assert.equal(readingMinutes([{ type: 'text', text: words(460) }, table, table]), 5)
})
