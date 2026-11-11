'use client'
import {
  credentialAllows,
  type Feed,
  featurePreviewState,
  type Principal,
  type Space,
  type TimelineEvent,
  textTitle,
} from '@opentimeline/events'
import { CircleCheckBig, CircleSlash } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { clientApi } from '@/lib/client-api'
import { recordPreviewUse } from '@/lib/preview-usage'
import { routes } from '@/lib/routes'
import { EventTime } from './event-time'

/** Decisions (the `decisions` preview, ADR 0075) show only to readers who turned the preview on. */
export const decisionsOn = (principal: Principal) => featurePreviewState(principal.featurePreviews).decisions

/** The small badge a contribution marked as a decision carries. */
export function DecisionBadge({ event, principal }: { event: TimelineEvent; principal: Principal }) {
  if (!event.decision || event.deleted || !decisionsOn(principal)) return null
  return (
    <span className="decision-badge" title={`Marked as a decision by ${event.decision.markedBy.name}`}>
      <CircleCheckBig size={12} aria-hidden="true" />
      Decision
    </span>
  )
}

/**
 * Mark or unmark a post or reply as a decision, in its menu. Offered to its author and, for people, to administrators,
 * the story's author and the space's managers when the caller knows them; the server checks every case.
 */
export function DecisionMenuItem({
  event,
  principal,
  storyAuthorId,
  spaceManager = false,
  onChange,
  onError,
}: {
  event: TimelineEvent
  principal: Principal
  storyAuthorId?: string
  spaceManager?: boolean
  onChange: (event: TimelineEvent) => void
  onError: (message: string) => void
}) {
  const me = principal.actor
  const allowed =
    me.id === event.actor.id ||
    (me.kind === 'human' && (['owner', 'admin'].includes(me.role) || storyAuthorId === me.id || spaceManager))
  if (
    !decisionsOn(principal) ||
    !credentialAllows(principal, 'participate') ||
    me.role === 'reader' ||
    event.deleted ||
    !['post', 'reply'].includes(event.kind) ||
    !allowed
  )
    return null
  const decided = Boolean(event.decision)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          onChange(await clientApi<TimelineEvent>(`events/${event.id}/decision`, 'PUT', { decided: !decided }))
          recordPreviewUse('decisions')
        } catch (cause) {
          onError(cause instanceof Error ? cause.message : 'Could not change the decision. Try again.')
        }
      }}
    >
      {decided ? <CircleSlash size={16} aria-hidden="true" /> : <CircleCheckBig size={16} aria-hidden="true" />}
      {decided ? 'Remove decision mark' : 'Mark as decision'}
    </button>
  )
}

/** A space's decisions, newest mark first: an excerpt, who marked it and when, and the story it belongs to. */
export function SpaceDecisions({ space }: { space: Pick<Space, 'id' | 'name'> }) {
  const [page, setPage] = useState<Feed | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const load = useCallback(
    async (cursor?: string) => {
      setBusy(true)
      setError('')
      try {
        const next = await clientApi<Feed>(
          `spaces/${space.id}/decisions${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`,
        )
        setPage((current) =>
          cursor && current
            ? { ...next, items: [...current.items, ...next.items], stories: { ...current.stories, ...next.stories } }
            : next,
        )
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not load the decisions.')
      } finally {
        setBusy(false)
      }
    },
    [space.id],
  )
  useEffect(() => {
    void load()
  }, [load])
  return (
    <section className="space-decisions" aria-label={`Decisions in ${space.name}`} aria-busy={busy}>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {page && !page.items.length && (
        <div className="directory-empty">
          <h2>No decisions yet.</h2>
          <p>Mark a post or a reply as a decision from its menu, and it is listed here.</p>
        </div>
      )}
      <ol>
        {page?.items.map((event) => {
          const excerpt = event.presentation?.title ?? textTitle(event.content) ?? 'A decision'
          const story = event.parentId ? page.stories?.[event.conversationId] : undefined
          return (
            <li key={event.id}>
              <CircleCheckBig size={16} aria-hidden="true" className="space-decision-mark" />
              <div>
                <a href={routes.event(event.id)}>{excerpt}</a>
                <p>
                  {event.decision && (
                    <>
                      Marked by {event.decision.markedBy.name} · <EventTime value={event.decision.at} />
                    </>
                  )}
                  {' · '}
                  {event.actor.name}
                  {story && (
                    <>
                      {' in '}
                      <a href={routes.event(event.conversationId)}>{story}</a>
                    </>
                  )}
                </p>
              </div>
            </li>
          )
        })}
      </ol>
      {page?.nextCursor && (
        <Button variant="outline" size="sm" loading={busy} onClick={() => void load(page.nextCursor ?? undefined)}>
          More decisions
        </Button>
      )}
    </section>
  )
}
