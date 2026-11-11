import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sidebarSpacesOpen, sidebarSpacesSetCookie, visibilityChange } from '../apps/web/lib/spaces.ts'

test('the sidebar spaces list stays as the viewer left it, open by default', () => {
  assert.equal(sidebarSpacesOpen(undefined), true)
  assert.equal(sidebarSpacesOpen(null), true)
  assert.equal(sidebarSpacesOpen('expanded'), true)
  assert.equal(sidebarSpacesOpen('collapsed'), false)
  assert.equal(sidebarSpacesOpen('anything'), true)
})

test('the sidebar remembers its spaces list in a site-wide cookie the server reads', () => {
  assert.equal(
    sidebarSpacesSetCookie(false),
    'timeline_sidebar_spaces=collapsed; Path=/; Max-Age=31536000; SameSite=Lax',
  )
  assert.match(sidebarSpacesSetCookie(true), /^timeline_sidebar_spaces=expanded;/)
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
