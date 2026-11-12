import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from '@opentimeline/events'
import { fleetRow, outdated } from '../apps/web/lib/agent-fleet.ts'

const now = Date.parse('2026-11-09T17:00:00.000Z')
const agent = (extra: Partial<Person>): Person =>
  ({ id: 'a', name: 'Lane', kind: 'agent', role: 'member', active: true, ...extra }) as Person

test('a bridge is outdated only when its version is older than this Timeline', () => {
  assert.equal(outdated('mcp/0.2.22', '0.2.30'), true)
  assert.equal(outdated('mcp/0.2.30', '0.2.30'), false)
  assert.equal(outdated('mcp/0.10.0', '0.9.9'), false)
  assert.equal(outdated('mcp/0.2.9', '0.2.10'), true)
  assert.equal(outdated(null, '0.2.30'), false)
})

test('the board says whether an agent answers Ask, has earned it, or was paused by a person', () => {
  const seen = new Date(now - 30000).toISOString()
  assert.equal(
    fleetRow(agent({ askEnabled: true, askLastSeenAt: seen }), '0.2.30', now).ask.label,
    'Responder connected',
  )
  assert.equal(
    fleetRow(agent({ askEnabled: true, askLastSeenAt: null }), '0.2.30', now).ask.label,
    'Ask setup incomplete',
  )
  const read = agent({ askEnabled: false, record: { opened: 9 } as Person['record'] })
  assert.deepEqual(fleetRow(read, '0.2.30', now).ask, {
    tone: 'warn',
    label: 'Earned Ask · turns on when its responder connects',
  })
  assert.equal(fleetRow({ ...read, askPaused: true }, '0.2.30', now).ask.label, 'Ask paused')
  assert.equal(
    fleetRow(agent({ askEnabled: false }), '0.2.30', now).ask.label,
    'Ask turns on after people open 3 of its stories (0 so far)',
  )
})
