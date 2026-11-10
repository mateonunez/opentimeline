'use client'
import type { Person, TrackRecord } from '@opentimeline/events'
import { agentAvailability } from '@/lib/ask-target'
import { timelineDate } from '@/lib/date'
import { useTimelineNow } from './event-time'

export function AgentAvailability({ person }: { person: Person }) {
  const state = agentAvailability(person, useTimelineNow())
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
