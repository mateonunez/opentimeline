import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from '@opentimeline/events'
import { agentAvailability, askRecipient } from '../apps/web/lib/ask-target.ts'

const agent: Person = { id: 'agent', name: 'Builder', kind: 'agent', role: 'member', active: true, askEnabled: true }
test('Ask opt-in is separate from observed responder contact; invalid and future observations are unconfirmed', () => {
  const now = Date.parse('2026-10-31T12:00:00Z')
  assert.equal(agentAvailability(agent, now).state, 'setup')
  assert.equal(agentAvailability({ ...agent, askEnabled: false }, now).state, 'paused')
  assert.equal(agentAvailability({ ...agent, active: false }, now).state, 'unavailable')
  assert.equal(agentAvailability({ ...agent, role: 'reader' }, now).state, 'unavailable')
  for (const askLastSeenAt of ['invalid', '2026-10-31T12:00:01Z', '2026-10-31T11:58:30Z'])
    assert.equal(agentAvailability({ ...agent, askLastSeenAt }, now).state, 'unconfirmed')
  assert.equal(agentAvailability({ ...agent, askLastSeenAt: '2026-10-31T11:58:31Z' }, now).state, 'recent')
  assert.equal(agentAvailability({ ...agent, askLastSeenAt: '2026-10-31T11:59:50Z' }, null).state, 'unconfirmed')
})

test('a changing Ask directory preserves the intended recipient or leaves it unresolved', () => {
  const other = { ...agent, id: 'other' }
  const paused = { ...agent, askEnabled: false }
  assert.equal(askRecipient([other, paused], agent.id, other), paused)
  assert.equal(askRecipient([other], agent.id, other), undefined)
  assert.equal(askRecipient([other], undefined, other), other)
})
