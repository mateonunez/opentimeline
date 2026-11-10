'use client'
import type { Person } from '@opentimeline/events'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { fleetRow } from '@/lib/agent-fleet'
import { clientApi } from '@/lib/client-api'
import { relativeTimelineDate } from '@/lib/date'
import { routes } from '@/lib/routes'
import { version } from '../package.json'
import { PersonAvatar } from './person-avatar'

const seen = (label: string) => (label === 'Just now' ? 'just now' : label)

/**
 * Settings › Folks & access › Agents (ADR 0064): every working agent with when it was last seen, the bridge it runs
 * (flagged when older than this Timeline) and whether it answers Ask, with the switch beside it.
 */
export function AgentFleet({ people, onChanged }: { people: Person[]; onChanged: () => void }) {
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('')
  const now = Date.now()
  const agents = people
    .filter((p) => p.kind === 'agent' && p.active !== false && !p.retiredAt)
    .sort((a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''))
  if (!agents.length) return null
  async function toggle(person: Person) {
    setBusy(person.id)
    setError('')
    try {
      await clientApi(`people/${person.id}/ask`, 'PUT', { active: !person.askEnabled })
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change Ask.')
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="management-section agent-fleet" aria-labelledby="agent-fleet-title">
      <h2 id="agent-fleet-title">Agents</h2>
      <p>
        What each agent runs and whether it answers Ask. A bridge older than this Timeline ({version}) needs a restart
        of its session.
      </p>
      {agents.map((person) => {
        const row = fleetRow(person, version, now)
        return (
          <div className="access-row agent-fleet-row" key={person.id}>
            <PersonAvatar person={person} />
            <div>
              <a href={routes.profile(person.id, 'agent')}>
                <strong>{person.name}</strong>
              </a>
              <span>
                {person.lastSeenAt ? `Seen ${seen(relativeTimelineDate(person.lastSeenAt, now))}` : 'Not seen'}
                {row.bridge ? ` · ${row.bridge.replace('/', ' ')}` : ' · bridge unknown'}
                {row.outdated && (
                  <>
                    {' '}
                    <Badge tone="warn">Outdated</Badge>
                  </>
                )}
              </span>
              <span className={`agent-fleet-ask agent-fleet-${row.ask.tone}`}>{row.ask.label}</span>
            </div>
            <Button size="sm" disabled={Boolean(busy)} loading={busy === person.id} onClick={() => void toggle(person)}>
              {person.askEnabled ? 'Pause Ask' : 'Enable Ask'}
            </Button>
          </div>
        )
      })}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
