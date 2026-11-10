import assert from 'node:assert/strict'
import { test } from 'node:test'
import { textTitle } from '@opentimeline/events'

test('story titles read as plain text whatever Markdown the first block uses', () => {
  assert.equal(
    textTitle([{ type: 'text', text: '**Verified:** the [parser](https://x.test) accepts `v2`\n\nMore.' }]),
    'Verified: the parser accepts v2',
  )
  assert.equal(textTitle([{ type: 'text', text: '## Run5 outcome\nbody' }]), 'Run5 outcome')
  assert.equal(textTitle([{ type: 'image' }, { type: 'text', text: '- first item' }]), 'first item')
  assert.equal(textTitle([{ type: 'text', text: '   ' }]), undefined)
  assert.equal(textTitle([{ type: 'text', text: 'x'.repeat(200) }])?.length, 160)
})
