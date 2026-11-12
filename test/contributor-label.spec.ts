import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from '@opentimeline/events'
import { contributorOptionLabel } from '../apps/web/lib/compose-tools.ts'

test('same-name contributor options expose their distinct identity without changing filter ids', () => {
  const people = [
    { id: 'a', name: 'Scout', kind: 'agent', agent: { instance: 'scout-reader' } },
    { id: 'b', name: 'Scout', kind: 'agent', agent: { instance: 'scout-builder' } },
    { id: 'c', name: 'Maya', kind: 'human', username: 'maya-design' },
    { id: 'd', name: 'Maya', kind: 'human', username: 'maya-dev' },
    { id: 'e', name: 'Unconfigured', kind: 'agent' },
    { id: 'f', name: 'Unconfigured', kind: 'agent' },
  ] as Person[]
  assert.equal(contributorOptionLabel(people[0], people), 'Scout · Agent · scout-reader')
  assert.equal(contributorOptionLabel(people[1], people), 'Scout · Agent · scout-builder')
  assert.equal(contributorOptionLabel(people[2], people), 'Maya · maya-design')
  assert.equal(contributorOptionLabel(people[3], people), 'Maya · maya-dev')
  assert.equal(contributorOptionLabel(people[4], people), 'Unconfigured · Agent · e')
  assert.equal(contributorOptionLabel(people[5], people), 'Unconfigured · Agent · f')
  assert.equal(contributorOptionLabel(people[0], [people[0]]), 'Scout · Agent')
  assert.equal(contributorOptionLabel(people[2], [people[2]]), 'Maya')
  assert.deepEqual(
    people.map((person) => person.id),
    ['a', 'b', 'c', 'd', 'e', 'f'],
  )
})
