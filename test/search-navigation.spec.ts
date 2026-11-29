import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeSearchCriteria } from '@opentimeline/events'
import { contributionReturnHref, readSearchPosition, searchReturnPath } from '../apps/web/lib/search-navigation.ts'

const id = '7c1e5b2a-4f3d-4a8e-9b6c-2d1f0e3a5c71'
test('search return paths accept only bounded internal search criteria and preserve scope and filters', () => {
  assert.equal(
    searchReturnPath(`/search?q=composer&conversationId=${id}&kind=reply&order=relevance&theme=dark`),
    `/search?order=relevance&q=composer&conversationId=${id}&kind=reply`,
  )
  for (const input of [
    'https://evil.test/search?q=test',
    '//evil.test/search?q=test',
    '/\\evil.test/search?q=test',
    `/events/${id}`,
    '/?q=test',
    '/search/../?q=test',
    '/search?q=',
    '/search?q=a&q=b',
    '/search?q=x#fragment',
    `/search?q=${'a'.repeat(121)}`,
    '/search?q=x&conversationId=invalid',
    `/search?conversationId=${id}&relatedTo=${id}`,
  ])
    assert.equal(searchReturnPath(input), null, input)
  assert.equal(
    searchReturnPath('/search?q=test&returnTo=https://evil.test&cursor=123'),
    '/search?order=relevance&q=test',
  )
  assert.equal(
    contributionReturnHref(`/events/${id}#replies-title`, '/search?q=test', id),
    `/events/${id}?returnTo=%2Fsearch%3Fq%3Dtest&resume=${id}#replies-title`,
  )
})
test('search positions are tab-scoped navigation metadata with expiry and bounded replay, never content', () => {
  const position = {
    id,
    path: '/search?order=relevance&q=test',
    at: 100,
    count: 50,
    y: 250,
    anchor: id,
    top: -40,
    eventId: id,
  }
  assert.deepEqual(readSearchPosition(JSON.stringify(position), id, position.path, 200), position)
  for (const change of [
    { at: 201 },
    { at: -2_000_000 },
    { count: 501 },
    { y: -1 },
    { anchor: 'invalid' },
    { eventId: 'invalid' },
    { path: '/search?q=other' },
  ])
    assert.equal(readSearchPosition(JSON.stringify({ ...position, ...change }), id, position.path, 200), null)
  assert.equal(readSearchPosition('{', id, position.path), null)
  assert.equal(
    normalizeSearchCriteria({ q: '  evidence  ', order: 'relevance', conversationId: id.toUpperCase() })
      ?.conversationId,
    id,
  )
  assert.equal(normalizeSearchCriteria({ q: ' ' }), null)
  assert.equal(normalizeSearchCriteria({ q: '\ud800' }), null)
  assert.equal(normalizeSearchCriteria({ q: '\u0000' }), null)
  assert.deepEqual(normalizeSearchCriteria({ q: 'Evidence 👀' }), { order: 'newest', q: 'Evidence 👀' })
  assert.deepEqual(normalizeSearchCriteria({ q: 'evidence', topic: ' ' }), { order: 'newest', q: 'evidence' })
})
