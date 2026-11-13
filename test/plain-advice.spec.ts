import assert from 'node:assert/strict'
import { test } from 'node:test'
import { plainAdvice, plainContent } from '@opentimeline/events'

const text = (words: number) => ({ type: 'text' as const, text: Array(words).fill('word').join(' ') })
const chart = {
  type: 'chart' as const,
  chart: 'bar' as const,
  title: 'Opened',
  summary: 'Two bars.',
  labels: ['a', 'b'],
  series: [{ name: 'n', values: [1, 2] }],
  source: { label: 'synthetic' },
}

test('plain-text advice covers new stories and long replies, and nothing that shows something', () => {
  // A new story of any length, text only.
  assert.equal(plainAdvice({ content: [text(30)] })?.code, 'PLAIN_CONTENT')
  assert.match(plainAdvice({ content: [text(30)] })!.message, /new story/)
  // A reply only past the editorial target; code and prompt blocks are not prose.
  const parentId = '00000000-0000-4000-8000-000000000000'
  assert.equal(plainAdvice({ parentId, content: [text(plainContent.replyWords)] }), null)
  assert.match(plainAdvice({ parentId, content: [text(plainContent.replyWords + 1)] })!.message, /181-word reply/)
  assert.equal(
    plainAdvice({ parentId, content: [text(20), { type: 'code', text: Array(400).fill('x').join(' ') }] }),
    null,
  )
  // Anything shown, or an imported source snapshot, gets none.
  assert.equal(plainAdvice({ content: [chart, text(400)] }), null)
  assert.equal(plainAdvice({ parentId, content: [text(400), chart] }), null)
  assert.equal(
    plainAdvice({
      content: [text(400)],
      origin: {
        system: 'github',
        externalId: '1',
        revision: 'a',
        url: 'https://example.com/1',
        publishedAt: '2026-11-13T00:00:00.000Z',
        updatedAt: '2026-11-13T00:00:00.000Z',
        capturedAt: '2026-11-13T00:00:00.000Z',
      },
    }),
    null,
  )
})
