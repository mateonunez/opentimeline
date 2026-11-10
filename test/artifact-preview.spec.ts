import assert from 'node:assert/strict'
import { test } from 'node:test'
import { textArtifactBlock } from '../apps/web/lib/artifact-preview.ts'

test('text artifacts preview through the app renderers; HTML and PDF do not', () => {
  assert.deepEqual(textArtifactBlock('text/markdown', '# Review\n\n- one'), {
    type: 'text',
    format: 'markdown',
    text: '# Review\n\n- one',
  })
  assert.deepEqual(textArtifactBlock('application/json', '{"a":1}'), {
    type: 'code',
    language: 'json',
    text: '{\n  "a": 1\n}',
  })
  assert.deepEqual(textArtifactBlock('application/json', '{"a":'), { type: 'code', language: 'json', text: '{"a":' })
  assert.equal(textArtifactBlock('text/csv', 'a,b')?.type, 'code')
  assert.equal(textArtifactBlock('text/plain', 'hello')?.type, 'code')
  assert.equal(textArtifactBlock('text/html', '<p>x</p>'), null)
  assert.equal(textArtifactBlock('application/pdf', ''), null)
})
