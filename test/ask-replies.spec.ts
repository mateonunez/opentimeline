import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Feed, TimelineEvent } from '@opentimeline/events'
import { includeAskAnswers, refreshAskReplies } from '../apps/web/lib/ask-replies.ts'

const event = (id: string, sequence: number, pending = false): TimelineEvent =>
  ({
    id,
    sequence: String(sequence),
    ...(pending ? { ask: { state: 'queued', responseId: null } } : {}),
  }) as TimelineEvent

test('eight off-page pending questions need one bounded lookup rather than eight reads', async () => {
  const questions = Array.from({ length: 8 }, (_, i) => event(`pending-${i}`, i + 1, true))
  let calls = 0
  await refreshAskReplies('root', { items: questions, nextCursor: null }, async <T>(path: string): Promise<T> => {
    calls++
    return (path.endsWith('/replies') ? { items: [event('new', 40)], nextCursor: '40' } : { items: questions }) as T
  })
  assert.equal(calls, 2, 'One newest page plus one bounded pending-question lookup.')
})

test('Ask refresh retains a page cursor for a burst that does not overlap already loaded replies', async () => {
  const older = event('older', 1),
    current: Feed = { items: [older], nextCursor: null }
  const latest: Feed = { items: [event('latest', 30), event('page-end', 6)], nextCursor: '6' }
  const result = await refreshAskReplies('root', current, async <T>() => latest as T)
  assert.equal(result.nextCursor, '6')
  assert.deepEqual(
    result.items.map((e) => e.id),
    ['latest', 'page-end', 'older'],
  )
})

test('a queued off-page question cannot starve a second off-page question that has been answered', async () => {
  const queued = event('queued', 2, true),
    answered = event('answered', 1, true)
  const result = await refreshAskReplies(
    'root',
    { items: [queued, answered], nextCursor: null },
    async <T>(path: string) => {
      if (path.endsWith('/replies')) return { items: [event('new', 40)], nextCursor: '40' } as T
      assert.equal(path, 'events/read')
      return { items: [queued, { ...answered, ask: { ...answered.ask, state: 'answered' } }] } as T
    },
  )
  assert.equal(result.items.find((e) => e.id === answered.id)?.ask?.state, 'answered')
})

test('overlapping Ask refresh preserves the loaded tail cursor and replaces each question only once', async () => {
  const old = event('old', 1),
    question = event('question', 2, true)
  const result = await refreshAskReplies(
    'root',
    { items: [question, old], nextCursor: '1' },
    async <T>() => ({ items: [{ ...question, ask: { ...question.ask, state: 'claimed' } }], nextCursor: '2' }) as T,
  )
  assert.equal(result.nextCursor, '1')
  assert.equal(result.items.length, 2)
  assert.equal(result.items[0].ask?.state, 'claimed')
})

test('off-page Ask refresh uses one lookup and refuses oversized or unavailable pending sets', async () => {
  const items = Array.from({ length: 9 }, (_, i) => event(`question-${i}`, i + 1, true))
  let lookups = 0
  const read = async <T>(path: string, method?: string, body?: unknown): Promise<T> => {
    if (path.endsWith('/replies')) return { items: [event('new', 100)], nextCursor: '100' } as T
    lookups++
    assert.equal(path, 'events/read')
    assert.equal(method, 'POST')
    assert.deepEqual(body, { ids: items.map((e) => e.id) })
    return { items: items.map((e) => ({ ...e, ask: { ...e.ask, state: 'answered' } })) } as T
  }
  assert.equal(
    (await refreshAskReplies('root', { items, nextCursor: null }, read)).items.filter(
      (e) => e.ask?.state === 'answered',
    ).length,
    9,
  )
  assert.equal(lookups, 1)
  const tooMany = Array.from({ length: 65 }, (_, i) => event(`pending-${i}`, i + 1, true))
  await assert.rejects(refreshAskReplies('root', { items: tooMany, nextCursor: null }, read), /Too many pending/)
  await assert.rejects(
    refreshAskReplies('root', { items, nextCursor: null }, async <T>() => ({ items: [], nextCursor: null }) as T),
    /Could not refresh/,
  )
})

test('direct-reply pages hydrate an exact Ask answer, preserving cursor and failure/link fallbacks', async () => {
  const question = {
    ...event('question', 2),
    conversationId: 'root',
    ask: { state: 'answered', responseId: 'answer', targetActorId: 'scout' },
  } as TimelineEvent
  const answer = {
    ...event('answer', 3),
    parentId: question.id,
    conversationId: 'root',
    actor: { id: 'scout' },
  } as TimelineEvent
  let reads = 0
  const read = async <T>(path: string, method?: string, body?: unknown): Promise<T> => {
    reads++
    assert.equal(path, 'events/read')
    assert.equal(method, 'POST')
    assert.deepEqual(body, { ids: ['answer'] })
    return { items: [answer] } as T
  }
  const result = await includeAskAnswers({ items: [question], nextCursor: '2' }, read)
  assert.deepEqual(
    result.items.map((e) => e.id),
    ['question', 'answer'],
  )
  assert.equal(result.nextCursor, '2')
  await includeAskAnswers(result, read)
  assert.equal(reads, 1)
  for (const wrong of [{ parentId: 'other' }, { conversationId: 'other' }, { actor: { id: 'builder' } }]) {
    const fenced = await includeAskAnswers(
      { items: [question], nextCursor: null },
      async <T>() => ({ items: [{ ...answer, ...wrong }] }) as T,
    )
    assert.equal(fenced.items.length, 1)
  }
  for (const fallback of [
    async <T>() => ({ items: [] }) as T,
    async () => {
      throw Error('Unavailable')
    },
  ]) {
    const failed = await includeAskAnswers({ items: [question], nextCursor: '2' }, fallback)
    assert.equal(failed.items[0], question)
    assert.equal(failed.nextCursor, '2')
  }
})

test('answer hydration is capped at one authorized batch of 64 with links for omitted answers', async () => {
  const items = Array.from({ length: 70 }, (_, i) => ({
    ...event(`q-${i}`, i + 1),
    conversationId: 'root',
    ask: { state: 'answered', responseId: `a-${i}`, targetActorId: 'scout' },
  })) as TimelineEvent[]
  let reads = 0
  const result = await includeAskAnswers(
    { items, nextCursor: '1' },
    async <T>(path: string, method?: string, body?: unknown): Promise<T> => {
      reads++
      assert.equal(path, 'events/read')
      assert.equal(method, 'POST')
      const ids = (body as { ids: string[] }).ids
      assert.equal(ids.length, 64)
      return {
        items: ids.map((id) => ({
          ...event(id, 100),
          parentId: id.replace('a-', 'q-'),
          conversationId: 'root',
          actor: { id: 'scout' },
        })),
      } as T
    },
  )
  assert.equal(reads, 1)
  assert.equal(result.items.length, 134)
})
