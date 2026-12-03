import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeSearchCriteria } from '@opentimeline/events'
import { readHomeFeed } from '../apps/web/lib/home-branch.ts'
import {
  immersivePosition,
  immersivePositionHref,
  immersiveReturnPath,
  immersiveStoryHref,
} from '../apps/web/lib/immersive-navigation.ts'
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
test('Immersive returns to an exact card in a bounded ranked session', () => {
  const session = 'a53ec3ba-efe3-4698-8171-4b4da19cb72a'
  const position = { session, at: id, after: '49', limit: '10' }
  const back = immersivePositionHref(position)
  assert.deepEqual(immersivePosition(position), position)
  assert.equal(immersiveReturnPath(back), back)
  assert.equal(new URL(immersiveStoryHref(id, back), 'https://local.invalid').searchParams.get('feedReturn'), back)
  for (const href of [`//elsewhere.test${back}`, `${back}&at=${id}`, `${back}#external`, `${back}&extra=1`])
    assert.equal(immersiveReturnPath(href), null)
  for (const after of ['-1', '500', '01', ['49']]) {
    assert.equal(immersivePosition({ ...position, after }), null)
  }
  for (const limit of ['0', '51', '010', ['10']]) {
    assert.equal(immersivePosition({ ...position, limit }), null)
  }
  assert.equal(immersivePosition({ ...position, session: [session] }), null)
})
test('file searches preserve their type and ignore invalid or repeated filter values', () => {
  for (const type of ['files', 'image', 'video', 'artifact']) assert.equal(mediaSearchFilter(type), type)
  for (const value of [undefined, ['image'], 'html', '']) assert.equal(mediaSearchFilter(value), '')
  assert.equal(routes.search({ q: 'atlas', media: 'image' }), '/search?q=atlas&media=image')
  assert.deepEqual(normalizeSearchCriteria({ media: 'image' }), { order: 'newest', media: 'image' })
})
test('every page is a path and the parser reads back what the builders write', () => {
  for (const [view, path] of [
    ['home', '/'],
    ['immersive', '/immersive'],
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
test('returning to a Home branch resumes the ranked session through the selected story', async () => {
  const session = '9ed085e4-57d6-45ef-8882-bdddacab864a'
  const story = '8c2f0a42-acae-48ff-b919-20514440f2ea'
  const calls: string[] = []
  const read = async (path: string) => {
    calls.push(path)
    return Response.json({
      ranking: { sessionId: session, policy: 'attention-v16' },
      items: path.includes('after=49') ? [{ id: 'target-revision', conversationId: story }] : [{ id: 'first' }],
      nextCursor: path.includes('after=49') ? '99' : '49',
    })
  }
  const restored = await (await readHomeFeed(read, session, story)).json()
  assert.deepEqual(
    restored.items.map((item: { id: string }) => item.id),
    ['first', 'target-revision'],
  )
  assert.deepEqual(calls, [`feed?session=${session}&limit=50`, `feed?session=${session}&limit=50&after=49`])
  assert.equal(restored.nextCursor, '99')
  assert.equal(routes.homeBranchReturn(story, session), `/?branch=${story}&session=${session}#branch-${story}`)

  const expired = await readHomeFeed(
    async (path) => (path === 'feed' ? Response.json({ items: ['fresh'] }) : new Response(null, { status: 410 })),
    session,
    story,
  )
  assert.deepEqual(await expired.json(), { items: ['fresh'] })
})
