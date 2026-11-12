import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RankedFeed, TimelineEvent } from '@opentimeline/events'
import {
  appendFeedPage,
  applyFeedEvent,
  highlightPreview,
  muteFeedActor,
  prependOwnPost,
  timelineFeed,
} from '../apps/web/lib/feed-state.ts'

const event = (id: string): TimelineEvent =>
  ({
    id,
    conversationId: id,
    sequence: '1',
    kind: 'post',
    actor: { id: `author-${id}` },
    deleted: false,
    content: [{ type: 'text', text: 'A finding' }],
  }) as TimelineEvent
const feed = (session = 'a'): RankedFeed => ({
  items: [event('root')],
  nextCursor: '0',
  ranking: {
    policy: 'attention-v1',
    sessionId: session,
    cutoff: '3',
    expiresAt: '2026-10-30T23:00:00.000Z',
    windowDays: 14,
    diagnostics: {},
  },
  explanations: {
    root: {
      conversationId: 'root',
      rootId: 'root',
      reasons: [{ code: 'ask_answer', eventId: 'answer', sequence: '3' }],
    },
  },
  highlights: { root: { ...event('answer'), kind: 'reply', parentId: 'question' } },
})
test('human highlight previews use the attributed reading edition while canonical evidence stays intact', () => {
  const original = event('reading')
  const edited = {
    ...original,
    readingEdition: {
      content: [{ type: 'text' as const, text: '**A concise finding**', format: 'markdown' as const }],
      editor: {
        author: { id: 'editor', name: 'Codex', kind: 'agent' as const },
        authentication: 'timeline_token' as const,
      },
      time: '2026-11-02T00:00:00.000Z',
    },
  }
  assert.deepEqual(highlightPreview(edited), { text: '**A concise finding**', markdown: true })
  assert.equal(edited.content, original.content)
})
test('a late continuation cannot merge into a refreshed session or replay a consumed cursor', () => {
  const a = feed(),
    b = feed('b'),
    page = { ...feed(), items: [event('second')], nextCursor: null }
  assert.equal(appendFeedPage(b, page, { session: 'a', cursor: '0' }), b)
  const appended = appendFeedPage(a, page, { session: 'a', cursor: '0' })
  assert.deepEqual(
    appended.items.map((i) => i.id),
    ['root', 'second'],
  )
  assert.equal(appendFeedPage(appended, page, { session: 'a', cursor: '0' }), appended)
  assert.equal(appendFeedPage(a, { ...page, ranking: b.ranking }, { session: 'a', cursor: '0' }), a)
})
test('reply continuations retain local updates and deduplicate overlap introduced by Ask refresh', () => {
  const existing = { ...event('known'), saved: true },
    current = { items: [existing], nextCursor: '2' },
    next = { items: [{ ...existing, saved: false }, event('older')], nextCursor: '1' }
  const merged = appendFeedPage(current, next, { cursor: '2' })
  assert.deepEqual(
    merged.items.map((e) => e.id),
    ['known', 'older'],
  )
  assert.equal(merged.items[0].saved, true)
  assert.equal(appendFeedPage(merged, next, { cursor: '2' }), merged)
})
test('local deletion removes a ranked root or answer preview while chronological tombstones remain', () => {
  const original = feed()
  assert.deepEqual(applyFeedEvent(original, { ...event('answer'), deleted: true, content: [] }).items, [])
  const deleted = applyFeedEvent(original, { ...event('root'), deleted: true, content: [] }) as RankedFeed
  assert.deepEqual(deleted.highlights, {})
  assert.deepEqual(deleted.explanations, {})
  assert.equal(
    applyFeedEvent({ items: original.items, nextCursor: null }, { ...event('root'), deleted: true, content: [] })
      .items[0].deleted,
    true,
  )
})
test('change previews respect explicit Markdown and never truncate a link or reinterpret a plain summary', () => {
  const long = `An observation ${'a'.repeat(490)} [the source](https://example.com/the/complete/path)`
  assert.deepEqual(
    highlightPreview({ ...event('answer'), content: [{ type: 'text', text: long, format: 'markdown' }] }),
    { text: long, markdown: true },
  )
  assert.deepEqual(
    highlightPreview({ ...event('answer'), content: [{ type: 'text', text: '**literal** [brackets]' }] }),
    { text: '**literal** [brackets]', markdown: false },
  )
  assert.deepEqual(
    highlightPreview({ ...event('answer'), content: [], presentation: { summary: 'A **plain** deck' } }),
    { text: 'A **plain** deck', markdown: false },
  )
})

test('private entries in restored or optimistically updated feeds stay inside their explicit space', () => {
  const publicPost = event('public'),
    privatePost = {
      ...event('private'),
      space: { id: 'vault-id', slug: 'vault', name: 'Vault', visibility: 'private' as const },
    }
  const cached = { items: [privatePost, publicPost], nextCursor: '5' }
  assert.deepEqual(timelineFeed(cached).items, [publicPost])
  assert.equal(cached.items.length, 2, 'hiding a snapshot never destroys the saved data')
  assert.equal(timelineFeed(cached, 'vault'), cached)
  assert.equal(timelineFeed(cached, 'vault-id'), cached)
  assert.deepEqual(timelineFeed(cached, 'another').items, [publicPost])
  assert.equal(timelineFeed(cached, undefined, privatePost.conversationId), cached)
  const afterPublication = prependOwnPost({ items: [publicPost], nextCursor: null }, privatePost)
  assert.deepEqual(timelineFeed(afterPublication).items, [publicPost])
})

test('a local status change removes the whole story from a filtered space without losing the snapshot', () => {
  const blocked = {
      ...event('blocked'),
      status: { state: 'blocked' as const, setBy: { id: 'me', name: 'Me' }, at: '' },
    },
    reply = { ...event('reply'), parentId: blocked.id, conversationId: blocked.conversationId },
    cached = { items: [reply, blocked], nextCursor: '5' }
  assert.equal(timelineFeed(cached, 'triage', undefined, 'blocked'), cached)
  const resolved = applyFeedEvent(cached, { ...blocked, status: { ...blocked.status, state: 'resolved' } })
  assert.deepEqual(timelineFeed(resolved, 'triage', undefined, 'blocked').items, [])
  assert.equal(resolved.items.length, 2)
  assert.deepEqual(timelineFeed(cached, 'triage', undefined, 'open').items, [])
  const published = prependOwnPost(cached, event('new-open-story'))
  assert.deepEqual(timelineFeed(published, 'triage', undefined, 'blocked').items, cached.items)
})

test('muting hides affected entrances without changing the remaining ranking order', () => {
  const current = feed('s1')
  const hidden = muteFeedActor(current, current.highlights.root.actor.id)
  assert.deepEqual(hidden.items, [])
  assert.deepEqual('ranking' in hidden && hidden.highlights, {})
  const other = event('unrelated')
  assert.deepEqual(muteFeedActor({ items: [other], nextCursor: '5' }, 'absent'), { items: [other], nextCursor: '5' })
})

test('search continuation preserves excerpts for both existing and newly loaded exact matches', () => {
  const current = {
    items: [event('first')],
    nextCursor: 'r1:1:2:abc',
    search: { order: 'relevance' as const, excerpts: { first: 'First matching excerpt' } },
  }
  const next = {
    items: [event('second')],
    nextCursor: null,
    search: { order: 'relevance' as const, excerpts: { second: 'Second matching excerpt' } },
  }
  const appended = appendFeedPage(current, next, { cursor: current.nextCursor })
  assert.ok('search' in appended)
  assert.deepEqual(appended.search.excerpts, { first: 'First matching excerpt', second: 'Second matching excerpt' })
})

test('a post you just published leads For you at once with its own explanation', () => {
  const ranked = {
    items: [{ id: 'older' }],
    explanations: { older: { conversationId: 'older', rootId: 'older', reasons: [] } },
    highlights: {},
    ranking: { policy: 'attention-v9', sessionId: 's', cutoff: '1', expiresAt: '', windowDays: 14, diagnostics: {} },
    nextCursor: null,
  } as unknown as RankedFeed
  const event = { id: 'new', conversationId: 'new', sequence: '9' } as TimelineEvent
  const next = prependOwnPost(ranked, event) as RankedFeed
  assert.deepEqual(
    next.items.map((e) => e.id),
    ['new', 'older'],
  )
  assert.deepEqual(next.explanations.new.reasons, [{ code: 'authored', eventId: 'new', sequence: '9' }])
  assert.equal(next.ranking.sessionId, 's', 'the frozen selection is kept')
  const latest = prependOwnPost({ items: [event, { id: 'older' }] } as unknown as RankedFeed, event)
  assert.deepEqual(
    latest.items.map((e) => e.id),
    ['new', 'older'],
    'no duplicate in a chronological list',
  )
})
