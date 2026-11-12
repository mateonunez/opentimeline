import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from '@opentimeline/events'
import { mentionProfileUrl } from '../apps/web/components/markdown.ts'
import { mentionAt, mentionMatches, mentionText, peopleOnly } from '../apps/web/lib/mentions.ts'

const id = '12345678-1234-1234-1234-123456789abc'
test('mention input distinguishes email/code/selection from an explicit recipient query', () => {
  assert.deepEqual(mentionAt('Ask @ze', 7), { start: 4, end: 7, query: 'ze' })
  for (const value of ['a@scout', '`@scout', '```ts\n@scout', '[a](https://x/@scout'])
    assert.equal(mentionAt(value, value.length), null)
  assert.equal(mentionAt('@scout', 2, 3), null)
  const closed = '```ts\nx\n```\n@scout'
  assert.equal(mentionAt(closed, closed.length)?.query, 'scout')
})
test('recipient matches preserve exact identity, exclude suspended/self and limit suggestions', () => {
  const people = Array.from(
    { length: 9 },
    (_, i) =>
      ({
        id: `${i}`,
        name: 'Builder',
        kind: 'agent',
        active: true,
        agent: { instance: `scout-${i}`, responsible: { name: 'Maya' } },
      }) as Person,
  )
  assert.equal(mentionMatches(people, '0', 'scout').length, 6)
  assert.equal(mentionMatches(people, '0', 'scout-8')[0].id, '8')
  assert.equal(mentionMatches([{ ...people[0], active: false }], 'other', 'scout').length, 0)
  const person = { id, name: 'Unusual [name]', kind: 'human' } as Person
  assert.equal(mentionText(person), '@Unusual [name]')
  assert.equal(mentionProfileUrl(`timeline://people/${id}`), `/folks/${id}`)
  for (const value of [`timeline://people/${id}?redirect=evil`, 'timeline://people/../admin', 'javascript:alert(1)'])
    assert.equal(mentionProfileUrl(value), null)
})

test('web mentions carry people only; an agent is asked instead', () => {
  const people = [
    { id: 'p1', kind: 'human' },
    { id: 'a1', kind: 'agent' },
  ] as Person[]
  assert.deepEqual(peopleOnly(['p1', 'a1', 'unknown'], people), ['p1', 'unknown'])
})
