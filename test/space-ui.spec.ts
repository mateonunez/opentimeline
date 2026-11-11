import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sidebarSpacesOpen, visibilityChange } from '../apps/web/lib/spaces.ts'

test('the sidebar spaces list is open on a space page, and elsewhere as last left', () => {
  assert.equal(sidebarSpacesOpen(null, false), true)
  assert.equal(sidebarSpacesOpen('expanded', false), true)
  assert.equal(sidebarSpacesOpen('collapsed', false), false)
  assert.equal(sidebarSpacesOpen('collapsed', true), true)
})

test('switching visibility says who keeps access before it happens', () => {
  const open = { visibility: 'open', members: 0, role: null } as const
  assert.equal(visibilityChange(open, 'open'), null)
  assert.match(visibilityChange(open, 'private') ?? '', /^Only you will keep access; everyone else loses it/)
  // The person making it private counts once, whether or not they were already a member.
  assert.match(visibilityChange({ ...open, members: 3, role: 'member' }, 'private') ?? '', /^You and 2 members /)
  assert.match(visibilityChange({ ...open, members: 1 }, 'private') ?? '', /^You and 1 member will/)
  assert.match(
    visibilityChange({ visibility: 'private', members: 4, role: 'manager' }, 'open') ?? '',
    /^Everyone in the organization/,
  )
})
