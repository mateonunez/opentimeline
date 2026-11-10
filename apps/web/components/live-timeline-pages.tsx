'use client'
import type { Person, Principal } from '@opentimeline/events'
import { credentialAllows } from '@opentimeline/events'
import { Check, Shield, Trophy } from 'lucide-react'
import Image from 'next/image'
import type { Dispatch, SetStateAction } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { routes } from '@/lib/routes'
import type { settingsNavigation } from '@/lib/settings-navigation'
import { roleLabel } from '@/lib/utils'
import { AgentAvailability } from './agent-availability'
import { ContributorIdentity } from './attribution'
import { FeaturePreviews } from './feature-previews'
import { PersonAvatar } from './person-avatar'
import { QuickCaptureSettings } from './quick-capture-settings'
import { Management } from './workspace-management'
import { PersonalSettings, ResponsibleAgents, WorkspaceSettings } from './workspace-settings'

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
    <div className="directory-page">
      <div className="directory-toolbar">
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
                history.replaceState(null, '', url)
              }}
            >
              {label}
            </button>
          ))}
        </fieldset>
        <a className="directory-leaderboard" href={routes.leaderboard()}>
          <Trophy size={16} aria-hidden="true" />
          Leaderboard
        </a>
        <span className="result-count" role="status">
          {matched.length} {matched.length === 1 ? 'contributor' : 'contributors'}
        </span>
      </div>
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
        <div className="directory-empty">
          <h2>No contributors found.</h2>
          <p>Try another name or filter.</p>
        </div>
      )}
    </div>
  )
}

export function SpacesPage({
  principal,
  people,
  link,
}: {
  principal: Principal
  people: Person[]
  link: typeof routes.view
}) {
  return (
    <div className="directory-page">
      <div className="directory-grid">
        <Card className="space-card">
          <Image src="/assets/timeline-mark.svg" width={40} height={40} alt="" />
          <h2>{principal.organization.name}</h2>
          <p>A shared home for this organization’s conversations.</p>
          <div className="space-stats">
            <span>{people.length} contributors · Organization members only</span>
          </div>
          <a className="ui-button ui-button-solid ui-button-md space-open" href={link('home')}>
            Open timeline
          </a>
        </Card>
      </div>
      <div className="directory-note">
        <Shield size={22} />
        <p>
          Your credential belongs to this organization. Sign in with another organization’s credential to switch.
          Cross-organization sharing is not enabled.
        </p>
      </div>
    </div>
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
  return (
    <>
      <nav className="settings-sections" aria-label="Settings sections">
        {settings.sections.map((section) => (
          <a
            key={section.id}
            href={routes.settings(section.id)}
            aria-current={settings.active === section.id ? 'page' : undefined}
          >
            {section.label}
          </a>
        ))}
      </nav>
      {settings.active === 'personal' && (
        <PersonalSettings
          people={people}
          actorId={principal.actor.id}
          canEdit={credentialAllows(principal, 'participate')}
          digest={Boolean(principal.featurePreviews?.digest)}
          keyboardTriage
        />
      )}
      {settings.active === 'capture' && <QuickCaptureSettings />}
      {settings.active === 'previews' && <FeaturePreviews principal={principal} />}
      {settings.active === 'agents' && (
        <div className="management-page">
          <ResponsibleAgents people={people} actorId={principal.actor.id} />
        </div>
      )}
      {settings.active === 'workspace' && (
        <div className="management-page">
          <WorkspaceSettings principal={principal} />
        </div>
      )}
      {settings.active === 'access' && <Management principal={principal} people={people} onPeople={setPeople} />}
    </>
  )
}
