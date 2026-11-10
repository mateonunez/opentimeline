import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error: the extension ships plain JavaScript with no declarations (ADR 0061).
import { quoted, sharedFrom, shareUrl } from '../apps/extension/share-url.js'

test('the extension opens /share on the configured Timeline with what was chosen', () => {
  assert.equal(
    shareUrl('http://127.0.0.1:4430/', { title: ' Release ', text: 'Picked text', url: 'https://example.com/a?b=1' }),
    'http://127.0.0.1:4430/share?title=Release&text=Picked+text&url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1',
  )
  assert.equal(
    shareUrl('https://timeline.example.com/any/path', { url: 'chrome://settings' }),
    'https://timeline.example.com/share?',
  )
  for (const origin of ['javascript:alert(1)', 'not a url', 'https://user:pass@example.com', 'file:///etc'])
    assert.equal(shareUrl(origin, {}), null, origin)
})

test('each context menu entry shares the page, the selection, the link or the image address', () => {
  const tab = { title: 'Rockets 1.4', url: 'https://example.com/notes' }
  const page = { pageUrl: 'https://example.com/notes' }
  assert.deepEqual(sharedFrom({ ...page, menuItemId: 'share-page' }, tab), {
    title: 'Rockets 1.4',
    url: 'https://example.com/notes',
    text: '',
  })
  assert.deepEqual(sharedFrom({ ...page, menuItemId: 'share-selection', selectionText: 'Lobby fixed' }, tab), {
    title: 'Rockets 1.4',
    url: 'https://example.com/notes#:~:text=Lobby%20fixed',
    text: '> Lobby fixed',
  })
  assert.deepEqual(
    sharedFrom({ ...page, menuItemId: 'share-link', linkUrl: 'https://example.com/pr/1', linkText: 'PR 1' }, tab),
    { title: 'PR 1', url: 'https://example.com/pr/1', text: '' },
  )
  assert.deepEqual(sharedFrom({ ...page, menuItemId: 'share-image', srcUrl: 'https://example.com/a.png' }, tab), {
    title: 'Rockets 1.4',
    url: 'https://example.com/a.png',
    text: '',
  })
})

test('a page description travels with the share; only an extension id asks Timeline to collect a screenshot', () => {
  const url = new URL(
    shareUrl('http://127.0.0.1:4430', {
      url: 'https://example.com',
      description: ' What the page says ',
      capture: 'abcdefghijklmnopabcdefghijklmnop',
    }),
  )
  assert.equal(url.searchParams.get('description'), 'What the page says')
  assert.equal(url.searchParams.get('capture'), 'abcdefghijklmnopabcdefghijklmnop')
  assert.equal(new URL(shareUrl('http://127.0.0.1:4430', { capture: '../x' })).searchParams.has('capture'), false)
})

test('a selection becomes a quote and the address jumps to that passage', () => {
  assert.deepEqual(quoted({ title: 'Spec', url: 'https://example.com/a#top', text: 'Lobby  fixed-up\nfor 1.4' }), {
    title: 'Spec',
    text: '> Lobby  fixed-up\n> for 1.4',
    url: 'https://example.com/a#:~:text=Lobby%20fixed%2Dup%20for%201.4',
  })
  assert.equal(
    quoted({ url: 'https://example.com', text: 'one two three four five six seven eight nine ten' }).url,
    'https://example.com#:~:text=one%20two%20three%20four,seven%20eight%20nine%20ten',
  )
  assert.deepEqual(quoted({ url: 'https://example.com', text: '  ' }), { text: '', url: 'https://example.com' })
  assert.deepEqual(quoted({ url: 'chrome://settings', text: 'x' }), { text: '> x', url: 'chrome://settings' })
})
