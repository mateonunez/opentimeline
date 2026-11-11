import type { Person, Principal } from '@opentimeline/events'

export interface SettingsSection {
  id: string
  label: string
  group: 'Account' | 'Workspace'
}

export function settingsNavigation(principal: Principal, people: Person[], requested = 'personal') {
  const human = principal.actor.kind === 'human',
    unrestricted = human && !principal.credential?.scopes
  const account = (id: string, label: string): SettingsSection => ({ id, label, group: 'Account' }),
    workspace = (id: string, label: string): SettingsSection => ({ id, label, group: 'Workspace' })
  const sections: SettingsSection[] = [
    // `personal` keeps the `/settings` and `/settings/personal` addresses; only people have a profile to edit.
    ...(human ? [account('personal', 'Profile')] : []),
    account('notifications', 'Notifications'),
    account('reading', 'Reading'),
    account('keyboard', 'Keyboard'),
  ]
  // Quick capture (ADR 0059) is for people who can post: not readers, not restricted credentials.
  if (unrestricted && principal.actor.role !== 'reader') sections.push(account('capture', 'Quick capture'))
  sections.push(account('previews', 'Feature previews'))
  if (unrestricted) {
    if (['owner', 'admin'].includes(principal.actor.role))
      sections.push(workspace('access', 'Folks & access'), workspace('workspace', 'Workspace'))
    else if (principal.actor.role !== 'reader' && people.some((p) => p.agent?.responsible.id === principal.actor.id))
      sections.push(workspace('agents', 'Your agents'))
  }
  return { sections, active: sections.find((section) => section.id === requested)?.id ?? sections[0].id }
}
