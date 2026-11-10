import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bookmarklet, pastedBlock, sharedDraft } from '../apps/web/lib/quick-capture.ts'

test('a pasted lone address is a link card, spreadsheet rows open the table tool, prose stays text', () => {
  assert.deepEqual(pastedBlock(' https://github.com/acme/skills/pull/155 \n'), {
    kind: 'link',
    url: 'https://github.com/acme/skills/pull/155',
  })
  assert.deepEqual(pastedBlock('Variant\tD1\nRockets\t41%\nComets\t38%'), {
    kind: 'table',
    data: 'Variant\tD1\nRockets\t41%\nComets\t38%',
  })
  assert.equal(pastedBlock('see https://example.com for details'), null)
  assert.equal(pastedBlock('javascript:alert(1)'), null)
  assert.equal(pastedBlock('https://user:pass@example.com'), null)
  assert.equal(pastedBlock('a\tb'), null, 'one row is not a table')
  assert.equal(pastedBlock('a\tb\nc'), null, 'ragged rows are not a table')
  assert.equal(pastedBlock('   '), null)
})

test('a share becomes a draft: the address leaves the text for a link card named by the shared title', () => {
  assert.deepEqual(
    sharedDraft({ title: 'Release notes 2.17', text: 'Look at this https://example.com/r?id=1', url: '' }),
    {
      text: 'Look at this',
      blocks: [{ type: 'link', url: 'https://example.com/r?id=1', title: 'Release notes 2.17' }],
    },
  )
  assert.deepEqual(sharedDraft({ title: 'Release', text: '', url: 'https://example.com' }), {
    text: '',
    blocks: [{ type: 'link', url: 'https://example.com', title: 'Release' }],
  })
  assert.deepEqual(sharedDraft({ title: 'Idea', text: 'just a thought' }), {
    text: 'Idea\n\njust a thought',
    blocks: [],
  })
  assert.deepEqual(sharedDraft({ title: 'Idea', text: 'Idea: ship it' }), { text: 'Idea: ship it', blocks: [] })
  assert.deepEqual(sharedDraft({ url: 'ftp://example.com' }), { text: '', blocks: [] })
  assert.deepEqual(sharedDraft({ title: 'Spec', url: 'https://example.com', description: ' The  page\nsays this. ' }), {
    text: '',
    blocks: [{ type: 'link', url: 'https://example.com', title: 'Spec', description: 'The page says this.' }],
  })
})

test('the bookmarklet opens this Timeline with the page title, address and selection', () => {
  const code = bookmarklet('http://127.0.0.1:4430')
  assert.ok(code.startsWith('javascript:'))
  assert.ok(code.includes('"http://127.0.0.1:4430/share?"'))
  assert.match(code, /title:document\.title,text:String\(getSelection\(\)\),url:location\.href,description:/)
  assert.ok(bookmarklet('x"+alert(1)+"').includes('"x\\"+alert(1)+\\"/share?"'), 'the origin is a JSON string')
})
