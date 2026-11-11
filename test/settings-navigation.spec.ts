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
const ids = (navigation: ReturnType<typeof settingsNavigation>) => navigation.sections.map((s) => s.id)
const account = ['personal', 'notifications', 'reading', 'keyboard']

test('one settings entrance exposes only the appropriate personal, entrusted-agent or administrative sections', () => {
  for (const role of ['owner', 'admin'] as const) {
    const navigation = settingsNavigation(principal(role), managed, 'workspace')
    assert.deepEqual(ids(navigation), [...account, 'capture', 'previews', 'access', 'workspace'])
    assert.equal(navigation.active, 'workspace')
  }
  const member = settingsNavigation(principal('member'), managed, 'agents')
  assert.deepEqual(ids(member), [...account, 'capture', 'previews', 'agents'])
  assert.equal(member.active, 'agents')
  for (const person of [
    principal('reader'),
    principal('owner', 'human', { scopes: ['read'], expiresAt: '2026-11-28T00:00:00.000Z' }),
  ]) {
    const navigation = settingsNavigation(person, managed, 'access')
    assert.deepEqual(ids(navigation), [...account, 'previews'])
    assert.equal(navigation.active, 'personal')
  }
  assert.equal(settingsNavigation(principal('member'), [], 'agents').active, 'personal')
  assert.equal(settingsNavigation(principal('owner'), [], 'unknown').active, 'personal')
})

test('sections are grouped into Account then Workspace, with labels the navigation shows', () => {
  const { sections } = settingsNavigation(principal('owner'), [])
  assert.deepEqual(
    sections.map((s) => `${s.group}/${s.label}`),
    [
      'Account/Profile',
      'Account/Notifications',
      'Account/Reading',
      'Account/Keyboard',
      'Account/Quick capture',
      'Account/Feature previews',
      'Workspace/Folks & access',
      'Workspace/Workspace',
    ],
  )
  // Groups never interleave, so the navigation can draw each one as a block.
  const groups = sections.map((s) => s.group)
  assert.deepEqual(groups, [...groups].sort())
})

test('an agent has no profile to edit: its settings open on Notifications, even from the old personal address', () => {
  for (const requested of ['personal', 'access', undefined]) {
    const navigation = settingsNavigation(principal('member', 'agent'), managed, requested)
    assert.deepEqual(ids(navigation), ['notifications', 'reading', 'keyboard', 'previews'])
    assert.equal(navigation.active, 'notifications')
  }
})
