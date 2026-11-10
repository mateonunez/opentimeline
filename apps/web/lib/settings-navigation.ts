import type { Person, Principal } from '@opentimeline/events'

export function settingsNavigation(principal: Principal, people: Person[], requested = 'personal') {
  const sections = [
    { id: 'personal', label: 'Personal' },
    { id: 'previews', label: 'Feature previews' },
  ]
  // Quick capture (ADR 0059) is for people who can post: not readers, not restricted credentials.
  if (principal.actor.kind === 'human' && principal.actor.role !== 'reader' && !principal.credential?.scopes)
    sections.splice(1, 0, { id: 'capture', label: 'Quick capture' })
  if (principal.actor.kind === 'human' && !principal.credential?.scopes) {
    if (['owner', 'admin'].includes(principal.actor.role))
      sections.push({ id: 'access', label: 'Folks & access' }, { id: 'workspace', label: 'Workspace' })
    else if (principal.actor.role !== 'reader' && people.some((p) => p.agent?.responsible.id === principal.actor.id))
      sections.push({ id: 'agents', label: 'Your agents' })
  }
  return { sections, active: sections.find((section) => section.id === requested)?.id ?? 'personal' }
}
