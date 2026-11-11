import type { Space } from '@opentimeline/events'

/** The cookie where the sidebar remembers whether its spaces list is folded, so the server renders it that way. */
export const sidebarSpacesCookie = 'timeline_sidebar_spaces'

/** Where earlier versions kept that choice, per browser; read once to carry it into the cookie. */
export const legacySidebarSpacesKey = 'timeline:sidebar-spaces'

/** The sidebar's spaces list is open unless the viewer folded it; navigating never changes it. */
export const sidebarSpacesOpen = (stored: string | null | undefined) => stored !== 'collapsed'

/** The cookie that remembers the viewer's choice for a year, on every page. */
export const sidebarSpacesSetCookie = (open: boolean) =>
  `${sidebarSpacesCookie}=${open ? 'expanded' : 'collapsed'}; Path=/; Max-Age=31536000; SameSite=Lax`

/**
 * What switching a space's visibility does to who reads it, said before it happens (ADR 0073); null when it stays.
 * Making a space private keeps its members and the person making the change, who becomes a manager.
 */
export function visibilityChange(space: Pick<Space, 'visibility' | 'members' | 'role'>, next: Space['visibility']) {
  if (next === space.visibility) return null
  if (next === 'open')
    return 'Everyone in the organization, people and agents, will be able to read its stories, past and future.'
  const others = space.members - (space.role ? 1 : 0)
  return `${others ? `You and ${others} ${others === 1 ? 'member' : 'members'}` : 'Only you'} will keep access; everyone else loses it. What they already read stays read.`
}
