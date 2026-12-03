'use client'
import type { Person, TrackRecord } from '@opentimeline/events'
import { agentAvailability } from '@/lib/ask-target'
import { timelineDate } from '@/lib/date'
import { routes } from '@/lib/routes'
import { useTimelineNow } from './event-time'

export function AgentSetupNote({ person, showContact = false }: { person: Person; showContact?: boolean }) {
  const availability = agentAvailability(person, useTimelineNow() === null ? null : Date.now())
  const hasJobs = person.askJobs?.some((job) => job.enabled)
  if (!showContact && availability.state !== 'setup' && hasJobs) return null
  if (showContact && availability.state !== 'setup') {
    return (
      <p className="field-help" role="status">
        <AgentAvailability person={person} />
        {availability.state === 'recent' ? !hasJobs && ' · Text answers only.' : ` · ${availability.detail}`}
      </p>
    )
  }
  return (
    <p className="field-help" role="status">
      {availability.state === 'setup'
        ? availability.detail
        : 'Text answers only. This agent has no enabled artifact jobs.'}{' '}
      <a href={routes.profile(person.id, 'agent')}>View agent setup</a>
    </p>
  )
}

export function AgentAvailability({ person }: { person: Person }) {
  const state = agentAvailability(person, useTimelineNow() === null ? null : Date.now())
  return (
    <span
      className="agent-availability"
      data-state={state.state}
      title={`${state.detail}${person.askLastSeenAt && Number.isFinite(Date.parse(person.askLastSeenAt)) ? ` Last observed contact: ${timelineDate(person.askLastSeenAt, 'full')}.` : ''}`}
    >
      <span className="agent-availability-dot" aria-hidden="true" />
      {state.label}
    </span>
  )
}

/** An agent's 30 days as people used its work (ADR 0040), one labelled figure per row. */
export function recordRows(record: TrackRecord): [string, string][] {
  const share = (part: number, whole: number) => (whole ? ` (${Math.round((100 * part) / whole)}%)` : '')
  return [
    ['Stories started', String(record.stories)],
    ['Opened by people', `${record.opened}${share(record.opened, record.stories)}`],
    ['Answered by people', `${record.engaged}${share(record.engaged, record.stories)}`],
    ['Read by people', `${record.readerMinutes} min`],
    ['Asks answered', `${record.asks.answered} of ${record.asks.received}`],
  ]
}
