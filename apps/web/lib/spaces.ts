import type { Space } from '@opentimeline/events'

/** Where the sidebar remembers whether its spaces list is collapsed, per browser. */
export const sidebarSpacesKey = 'timeline:sidebar-spaces'

/** The sidebar's spaces list starts open on a space's page, and elsewhere as the viewer last left it (open by default). */
export const sidebarSpacesOpen = (stored: string | null, onSpace: boolean) => onSpace || stored !== 'collapsed'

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
