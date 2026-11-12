import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeSearchCriteria } from '@opentimeline/events'
import {
  legacyTimelinePath,
  mediaSearchFilter,
  parseTimelinePath,
  routes,
  spaceSearchFilter,
} from '../apps/web/lib/routes.ts'

test('an absent or repeated space query never becomes a workspace search filter', () => {
  for (const value of [undefined, null, [], ['checkout'], ['checkout', 'another'], '', '-invalid'])
    assert.equal(spaceSearchFilter(value), '', String(value))
  assert.equal(spaceSearchFilter('checkout'), 'checkout')
  assert.equal(spaceSearchFilter('undefined'), 'undefined')
})

const id = '7c1e5b2a-4f3d-4a8e-9b6c-2d1f0e3a5c71'
test('file searches preserve their type and ignore invalid or repeated filter values', () => {
  for (const type of ['files', 'image', 'video', 'artifact']) assert.equal(mediaSearchFilter(type), type)
  for (const value of [undefined, ['image'], 'html', '']) assert.equal(mediaSearchFilter(value), '')
  assert.equal(routes.search({ q: 'atlas', media: 'image' }), '/search?q=atlas&media=image')
  assert.deepEqual(normalizeSearchCriteria({ media: 'image' }), { order: 'newest', media: 'image' })
})
test('every page is a path and the parser reads back what the builders write', () => {
  for (const [view, path] of [
    ['home', '/'],
    ['latest', '/latest'],
    ['following', '/latest/following'],
    ['inbox', '/following'],
    ['saved', '/saved'],
    ['people', '/folks'],
    ['spaces', '/spaces'],
  ]) {
    assert.equal(routes.view(view), path)
    assert.deepEqual(parseTimelinePath(path.split('/').filter(Boolean)), { view })
  }
  assert.equal(routes.settings(), '/settings')
  assert.equal(routes.settings('access'), '/settings/access')
  assert.deepEqual(parseTimelinePath(['settings']), { view: 'settings', section: 'personal' })
  assert.deepEqual(parseTimelinePath(['settings', 'access']), { view: 'settings', section: 'access' })
  // Profile keeps the old Personal address; the account sections each have their own.
  for (const section of ['personal', 'notifications', 'reading', 'keyboard'])
    assert.deepEqual(parseTimelinePath(['settings', section]), { view: 'settings', section })
  assert.equal(routes.settings('keyboard'), '/settings/keyboard')
  assert.equal(routes.profile(id.toUpperCase()), `/folks/${id}`)
  assert.equal(routes.profile('me', 'question'), '/folks/me/questions')
  assert.deepEqual(parseTimelinePath(['folks', 'me']), { view: 'profile', profile: 'me', kind: '' })
  assert.deepEqual(parseTimelinePath(['folks', id.toUpperCase(), 'replies']), {
    view: 'profile',
    profile: id,
    kind: 'reply',
  })
  assert.equal(routes.event(id), `/events/${id}`)
  assert.equal(routes.topic('ota'), '/search?q=ota&topic=ota')
  assert.equal(routes.people('agent'), '/folks?filter=agent')
  assert.deepEqual(parseTimelinePath(['search']), { view: 'search' })
  assert.equal(routes.leaderboard(), '/folks/leaderboard')
  assert.deepEqual(parseTimelinePath(['folks', 'leaderboard']), { view: 'leaderboard' })
  assert.deepEqual(parseTimelinePath(['folks']), { view: 'people' })
  assert.equal(routes.space('checkout'), '/spaces/checkout')
  assert.deepEqual(parseTimelinePath(['spaces', 'Checkout']), { view: 'space', space: 'checkout' })
  for (const path of [
    ['spaces', '-checkout'],
    ['spaces', 'checkout', 'x'],
    ['profile'],
    ['folks', 'someone'],
    ['folks', id, 'likes'],
    ['folks', id, 'posts', 'x'],
    ['folks', 'leaderboard', 'x'],
    // Old paths answer through the 308 redirects in next.config, not as pages.
    ['people'],
    ['people', 'me'],
    ['settings', 'unknown'],
    ['latest', 'saved'],
    ['saved', 'x'],
    ['event', id],
  ])
    assert.equal(parseTimelinePath(path), null, path.join('/'))
})
test('old query links redirect to their path, keeping filters and a one-time theme', () => {
  const cases: [Record<string, string>, string | null][] = [
    [{}, null],
    [{ theme: 'light' }, null],
    [{ view: 'latest', theme: 'light' }, '/latest?theme=light'],
    [{ view: 'following' }, '/latest/following'],
    [{ view: 'inbox' }, '/following'],
    [{ view: 'catch-up' }, '/'],
    [{ view: 'manage', theme: 'dark' }, '/settings/access?theme=dark'],
    [{ view: 'settings', section: 'workspace' }, '/settings/workspace'],
    [{ view: 'settings', section: 'nope' }, '/settings'],
    [{ view: 'people', filter: 'agent', q: 'cl' }, '/folks?filter=agent&q=cl'],
    [{ view: 'people', person: id }, `/folks/${id}`],
    [{ view: 'profile', id, kind: 'question' }, `/folks/${id}/questions`],
    [{ view: 'profile', id: 'bad' }, '/folks'],
    [{ q: 'ota', topic: 'ota', theme: 'evil' }, '/search?q=ota&topic=ota'],
    [{ view: 'latest', relatedTo: id }, `/search?relatedTo=${id}`],
  ]
  for (const [query, expected] of cases) assert.equal(legacyTimelinePath(query), expected, JSON.stringify(query))
})
