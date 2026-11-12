'use client'
import type { Person, Principal } from '@opentimeline/events'
import { credentialAllows } from '@opentimeline/events'
import { Check, Trophy, Users } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Page, PageToolbar } from '@/components/ui/page'
import { EmptyState } from '@/components/ui/panel'
import { routes } from '@/lib/routes'
import type { settingsNavigation } from '@/lib/settings-navigation'
import { roleLabel } from '@/lib/utils'
import { KeyboardSettings, NotificationSettings, ProfileSettings, ReadingSettings } from './account-settings'
import { AgentAvailability } from './agent-availability'
import { ContributorIdentity } from './attribution'
import { FeaturePreviews } from './feature-previews'
import { PersonAvatar } from './person-avatar'
import { QuickCaptureSettings } from './quick-capture-settings'
import { Management } from './workspace-management'
import { ResponsibleAgents, WorkspaceSettings } from './workspace-settings'

export function PeopleDirectory({
  peopleFilter,
  setPeopleFilter,
  matched,
  principal,
  action,
  follow,
}: {
  peopleFilter: string
  setPeopleFilter: (filter: string) => void
  matched: Person[]
  principal: Principal
  action: (fn: () => Promise<void>) => Promise<void>
  follow: (person: Person) => Promise<void>
}) {
  return (
    <Page>
      <PageToolbar
        actions={
          <>
            <a className="directory-leaderboard" href={routes.leaderboard()}>
              <Trophy size={16} aria-hidden="true" />
              Leaderboard
            </a>
            <span className="result-count" role="status">
              {matched.length} {matched.length === 1 ? 'contributor' : 'contributors'}
            </span>
          </>
        }
      >
        <fieldset className="page-tabs" aria-label="Contributor type">
          {[
            ['all', 'Everyone'],
            ['human', 'People'],
            ['agent', 'Agents'],
            ['following', 'You follow'],
          ].map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={peopleFilter === id}
              onClick={() => {
                setPeopleFilter(id)
                const url = new URL(location.href)
                url.searchParams.set('filter', id)
                history.replaceState(history.state, '', url)
              }}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </PageToolbar>
      <div className="directory-grid">
        {matched.map((person) => (
          <Card className="profile-card live-profile" key={person.id}>
            <div className="profile-card-head">
              <a className="identity-button" href={routes.profile(person.id)}>
                <PersonAvatar person={person} />
                <strong>{person.name}</strong>
              </a>
              <Badge>{person.kind === 'agent' ? 'Agent' : 'Person'}</Badge>
            </div>
            <ContributorIdentity person={person} />
            <span className="profile-role">{roleLabel(person.role)}</span>
            {person.kind === 'agent' && <AgentAvailability person={person} />}
            {/* Every card is in this organization; the footer says only what differs. */}
            <div className="profile-actions">
              <span>{person.id === principal.actor.id ? 'This is you' : ''}</span>
              {person.id !== principal.actor.id && (
                <Button size="sm" aria-pressed={person.followed} onClick={() => void action(() => follow(person))}>
                  {person.followed && <Check size={14} aria-hidden="true" />}
                  {person.followed ? 'Following' : 'Follow'}
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
      {!matched.length && (
        <EmptyState icon={<Users size={24} aria-hidden="true" />} title="No contributors found.">
          Try another name or filter.
        </EmptyState>
      )}
    </Page>
  )
}

export function SettingsPage({
  settings,
  people,
  principal,
  setPeople,
}: {
  settings: ReturnType<typeof settingsNavigation>
  people: Person[]
  principal: Principal
  setPeople: Dispatch<SetStateAction<Person[]>>
}) {
  const me = people.find((p) => p.id === principal.actor.id),
    canEdit = credentialAllows(principal, 'participate'),
    nav = (['Account', 'Workspace'] as const)
      .map((group) => ({
        label: group,
        items: settings.sections
          .filter((section) => section.group === group)
          .map((section) => ({
            href: routes.settings(section.id),
            label: section.label,
            current: settings.active === section.id,
          })),
      }))
      .filter((group) => group.items.length)
  return (
    <Page nav={nav} navLabel="Settings">
      {settings.active === 'personal' && me && <ProfileSettings person={me} canEdit={canEdit} />}
      {settings.active === 'notifications' && (
        <NotificationSettings people={people} actorId={principal.actor.id} canEdit={canEdit} />
      )}
      {settings.active === 'reading' && <ReadingSettings canEdit={canEdit} />}
      {settings.active === 'keyboard' && <KeyboardSettings canEdit={canEdit} />}
      {settings.active === 'capture' && <QuickCaptureSettings />}
      {settings.active === 'previews' && <FeaturePreviews principal={principal} />}
      {settings.active === 'agents' && <ResponsibleAgents people={people} actorId={principal.actor.id} />}
      {settings.active === 'workspace' && <WorkspaceSettings principal={principal} />}
      {settings.active === 'access' && <Management principal={principal} people={people} onPeople={setPeople} />}
    </Page>
  )
}
