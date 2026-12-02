import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ContentBlock, TableBlock, TimelineEvent } from '@opentimeline/events'
import { previewOf } from '../apps/web/lib/event-preview.ts'

const post = (content: ContentBlock[], extra: Partial<TimelineEvent> = {}) =>
  ({ content, ...extra }) as unknown as TimelineEvent
const image = { type: 'image', assetId: 'a', alt: 'A chart' } as unknown as ContentBlock

test('a card offers Continue reading only when opening the post shows more than the card', () => {
  // A title and its paragraph: the card shows both, so only a cut on screen would hide anything.
  const whole = previewOf(post([{ type: 'text', text: 'Title\n\nThe whole body.' }]))
  assert.equal(whole.title, 'Title')
  assert.equal(whole.hidesMore, false)
  // The visual is on the card already.
  assert.equal(previewOf(post([{ type: 'text', text: 'Title\n\nBody.' }, image])).hidesMore, false)
  // A second block waits in the post.
  assert.equal(previewOf(post([{ type: 'text', text: 'Title\n\nBody.' }, image, { ...image }])).hidesMore, true)
  // The presentation summary stands in for the body.
  assert.equal(
    previewOf(post([{ type: 'text', text: 'Body.' }], { presentation: { title: 'T', summary: 'Deck.' } })).hidesMore,
    true,
  )
  // A long summary is shortened, and a search excerpt is a fragment.
  assert.equal(previewOf(post([{ type: 'text', text: `Title\n\n${'word '.repeat(200)}` }])).hidesMore, true)
  assert.equal(previewOf(post([{ type: 'text', text: 'Title\n\nBody.' }]), 'Body').hidesMore, true)
})

test('a selected table adds Continue reading only when rows remain outside the preview', () => {
  const table: TableBlock = {
    type: 'table',
    title: 'Usage',
    columns: ['Day', 'Opens'],
    rows: [
      ['Mon', 5],
      ['Tue', 0],
      ['Wed', null],
    ],
    source: { label: 'Local telemetry' },
  }
  const text: ContentBlock = { type: 'text', text: 'Title\n\nThe whole body.' }
  const presentation = { previewBlock: 1 }
  const short = previewOf(post([text, table], { presentation }))
  assert.equal(short.visual, table)
  assert.equal(short.hidesMore, false)
  assert.equal(
    previewOf(post([text, { ...table, rows: [...table.rows, ['Thu', 2]] }], { presentation })).hidesMore,
    true,
  )
  assert.equal(previewOf(post([text, table])).hidesMore, true)
  assert.equal(previewOf(post([text, table]), undefined, { evidenceCards: true }).visual, table)
  assert.equal(previewOf(post([text, image, table]), undefined, { evidenceCards: true }).visual, table)
  assert.equal(previewOf(post([text, image, table])).visual, image)
  const fiveRows = { ...table, rows: [...table.rows, ['Thu', 2], ['Fri', 4]] }
  const home = previewOf(post([text, fiveRows]), undefined, { home: true })
  assert.equal(home.visual, fiveRows)
  assert.equal(home.hidesMore, false)
})

test('search names the matching contribution and exposes its original files even with a reading edition', () => {
  const event = post(
    [
      {
        type: 'text',
        format: 'markdown',
        text: '**All ten Adventure atlases are done**: 50 places in the app.\n\nDetails.',
      },
      image,
    ],
    {
      readingEdition: {
        content: [{ type: 'text', text: 'A shorter reading layout.' }],
      } as TimelineEvent['readingEdition'],
    },
  )
  const preview = previewOf(event, 'atlas match', { searching: true })
  assert.equal(preview.title, 'All ten Adventure atlases are done')
  assert.equal(preview.attachments[0], image)
  assert.ok(
    previewOf(post([{ type: 'text', format: 'markdown', text: `**${'long '.repeat(100)}**` }]), 'long').title!.length <=
      160,
  )
  assert.equal(
    previewOf(event, undefined, { searching: true }).attachments[0],
    image,
    'file-only browsing also uses indexed original content',
  )
})
