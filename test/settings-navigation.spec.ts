import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person, Principal } from '@opentimeline/events'
import { settingsNavigation } from '../apps/web/lib/settings-navigation.ts'

const principal = (
  role: Person['role'],
  kind: Person['kind'] = 'human',
  scopes: Principal['credential'] = undefined,
): Principal => ({
  organization: { id: 'org', slug: 'org', name: 'Organization' },
  actor: { id: 'person', name: 'Person', role, kind },
  tokenId: null,
  credential: scopes,
})
const managed = [{ id: 'agent', agent: { responsible: { id: 'person' } } }] as Person[]
test('one settings entrance exposes only the appropriate personal, entrusted-agent or administrative sections', () => {
  for (const role of ['owner', 'admin'] as const) {
    const navigation = settingsNavigation(principal(role), managed, 'workspace')
    assert.deepEqual(
      navigation.sections.map((s) => s.id),
      ['personal', 'capture', 'previews', 'access', 'workspace'],
    )
    assert.equal(navigation.active, 'workspace')
  }
  assert.deepEqual(settingsNavigation(principal('member'), managed, 'agents'), {
    sections: [
      { id: 'personal', label: 'Personal' },
      { id: 'capture', label: 'Quick capture' },
      { id: 'previews', label: 'Feature previews' },
      { id: 'agents', label: 'Your agents' },
    ],
    active: 'agents',
  })
  for (const person of [
    principal('reader'),
    principal('member', 'agent'),
    principal('owner', 'human', { scopes: ['read'], expiresAt: '2026-11-28T00:00:00.000Z' }),
  ]) {
    assert.deepEqual(settingsNavigation(person, managed, 'access'), {
      sections: [
        { id: 'personal', label: 'Personal' },
        { id: 'previews', label: 'Feature previews' },
      ],
      active: 'personal',
    })
  }
  assert.equal(settingsNavigation(principal('member'), [], 'agents').active, 'personal')
  assert.equal(settingsNavigation(principal('owner'), [], 'unknown').active, 'personal')
})
