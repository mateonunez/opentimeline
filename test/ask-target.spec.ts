import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person, TimelineEvent } from '@opentimeline/events'
import { askTarget, canAnswerAsk } from '../apps/web/lib/ask-target.ts'

const scout: Person = { id: 'scout-a', name: 'Scout', kind: 'agent', role: 'member', askEnabled: true }
const other: Person = { ...scout, id: 'scout-b' }
const person: Person = { id: 'human', name: 'Maya', kind: 'human', role: 'member' }
const event = (actor = scout, extra: Partial<TimelineEvent> = {}): TimelineEvent =>
  ({ id: 'answer', actor, parentId: null, deleted: false, ...extra }) as TimelineEvent

test('agent continuation selects the exact opted-in instance, never another instance with the same name', () => {
  assert.equal(askTarget(event(), [other, scout])?.id, scout.id)
  assert.equal(askTarget(event(), [other]), undefined)
  for (const unavailable of [{ askEnabled: false }, { active: false }, { role: 'reader' as const }])
    assert.equal(askTarget(event(), [other, { ...scout, ...unavailable }]), undefined)
  assert.equal(askTarget(event(scout, { deleted: true }), [scout]), undefined)
})

test('a human follow-up inherits only its exact agent parent or its explicit Ask target', () => {
  const answer = event()
  assert.equal(askTarget(event(person, { parentId: answer.id }), [scout, other], answer)?.id, scout.id)
  assert.equal(askTarget(event(person, { parentId: 'different' }), [scout], answer), undefined)
  assert.equal(askTarget(event(person), [scout], event(person)), undefined)
  assert.equal(
    askTarget(event(person, { ask: { targetActorId: other.id } as TimelineEvent['ask'] }), [scout, other], answer)?.id,
    other.id,
  )
})

test('only active, opted-in agents with write access are offered as Ask targets', () => {
  assert.equal(canAnswerAsk(scout), true)
  assert.equal(canAnswerAsk(person), false)
  for (const unavailable of [{ askEnabled: false }, { active: false }, { role: 'reader' as const }])
    assert.equal(canAnswerAsk({ ...scout, ...unavailable }), false)
})
