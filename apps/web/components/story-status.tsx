'use client'
import {
  credentialAllows,
  featurePreviewState,
  type Principal,
  type StoryState,
  storyStates,
  type TimelineEvent,
} from '@opentimeline/events'
import { CircleCheckBig, CircleDot, OctagonPause } from 'lucide-react'
import { clientApi } from '@/lib/client-api'
import { recordPreviewUse } from '@/lib/preview-usage'
import { routes } from '@/lib/routes'

/** Story status (the `story-status` preview, ADR 0076) shows only to readers who turned the preview on. */
export const storyStatusOn = (principal: Principal) => featurePreviewState(principal.featurePreviews)['story-status']

const labels: Record<StoryState, string> = { open: 'Open', blocked: 'Blocked', resolved: 'Resolved' }
const icons = { open: CircleDot, blocked: OctagonPause, resolved: CircleCheckBig }

/** A blocked or resolved story's chip; an open story, the default, carries none. */
export function StoryStatusChip({ event, principal }: { event: TimelineEvent; principal: Principal }) {
  if (!event.status || event.parentId || event.deleted || !storyStatusOn(principal)) return null
  const { state, setBy } = event.status
  const Icon = icons[state]
  return (
    <span className="story-status-chip" data-state={state} title={`${labels[state]} · set by ${setBy.name}`}>
      <Icon size={12} aria-hidden="true" />
      {labels[state]}
    </span>
  )
}

/**
 * Set a story's status from its menu. Offered to its author and, for people, to administrators and the space's managers
 * when the caller knows them; the server checks every case.
 */
export function StoryStatusMenuItems({
  event,
  principal,
  spaceManager = false,
  onChange,
  onError,
}: {
  event: TimelineEvent
  principal: Principal
  spaceManager?: boolean
  onChange: (event: TimelineEvent) => void
  onError: (message: string) => void
}) {
  const me = principal.actor
  const allowed =
    me.id === event.actor.id || (me.kind === 'human' && (['owner', 'admin'].includes(me.role) || spaceManager))
  if (
    !storyStatusOn(principal) ||
    !credentialAllows(principal, 'participate') ||
    me.role === 'reader' ||
    event.parentId ||
    event.deleted ||
    !allowed
  )
    return null
  const current = event.status?.state ?? 'open'
  return storyStates
    .filter((state) => state !== current)
    .map((state) => {
      const Icon = icons[state]
      return (
        <button
          type="button"
          key={state}
          onClick={async () => {
            try {
              onChange(await clientApi<TimelineEvent>(`events/${event.id}/status`, 'PUT', { state }))
              recordPreviewUse('story-status')
            } catch (cause) {
              onError(cause instanceof Error ? cause.message : 'Could not change the status. Try again.')
            }
          }}
        >
          <Icon size={16} aria-hidden="true" />
          {state === 'open' ? 'Reopen story' : `Mark ${labels[state].toLowerCase()}`}
        </button>
      )
    })
}

/** A space's stories by status: links, so the filtered page is server-rendered and shareable. */
export function StoryStatusFilter({ slug, status }: { slug: string; status?: StoryState }) {
  return (
    <nav className="feed-filters story-status-filter" aria-label="Story status">
      {([undefined, ...storyStates] as const).map((state) => (
        <a
          key={state ?? 'all'}
          href={state ? `${routes.space(slug)}?status=${state}` : routes.space(slug)}
          aria-current={state === status ? 'page' : undefined}
        >
          {state ? labels[state] : 'All'}
        </a>
      ))}
    </nav>
  )
}
