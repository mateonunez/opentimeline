'use client'
import { type ConversationChanges, type TimelineEvent, textTitle } from '@opentimeline/events'
import { ArrowUpRight, History, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { highlightPreview } from '@/lib/feed-state'
import { routes } from '@/lib/routes'
import { EventTime } from './event-time'
import { inboxChanged } from './inbox'
import { PersonAvatar } from './person-avatar'
import { SearchExcerpt } from './search-excerpt'
import { Button } from './ui/button'

function contributionLabel(event: TimelineEvent, parent?: TimelineEvent) {
  if (event.deleted) return 'Deleted contribution'
  if (event.supersedesId) return event.origin ? 'Source update' : 'Correction'
  if (event.decision) return 'Decision'
  if (parent?.ask?.responseId === event.id) return `Answer to ${parent.actor.name}’s Ask`
  if (event.ask || event.kind === 'question') return 'Question'
  if (event.activity) return event.activity.milestone[0].toUpperCase() + event.activity.milestone.slice(1)
  return parent ? `Reply to ${parent.actor.name}` : event.parentId ? 'Reply' : 'Post'
}

export function ConversationUpdates({
  eventId,
  initialOpen = false,
  branch = false,
  canMarkBranch = false,
}: {
  eventId: string
  initialOpen?: boolean
  branch?: boolean
  canMarkBranch?: boolean
}) {
  const [page, setPage] = useState<ConversationChanges | null>(null)
  const [expanded, setExpanded] = useState(initialOpen),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [marking, setMarking] = useState(false),
    [marked, setMarked] = useState(''),
    [markError, setMarkError] = useState('')
  const generation = useRef(0),
    pendingFocus = useRef<string | null>(null)
  const id = useId()
  const load = useCallback(
    async (previous?: ConversationChanges) => {
      const current = ++generation.current
      setBusy(true)
      setError('')
      const query = new URLSearchParams({
        limit: '5',
        ...(branch ? { scope: 'branch' } : {}),
        ...(previous
          ? { since: previous.since, snapshot: previous.snapshot, cursor: previous.nextCursor! }
          : branch
            ? {}
            : { highlights: 'true' }),
      })
      try {
        const next = await clientApi<ConversationChanges>(`events/${eventId}/changes?${query}`)
        if (current !== generation.current) return
        if (previous) pendingFocus.current = next.items[0]?.id ?? null
        setPage(
          previous
            ? {
                ...previous,
                items: [
                  ...previous.items,
                  ...next.items.filter((e) => !previous.items.some((known) => known.id === e.id)),
                ],
                context: [...new Map([...previous.context, ...next.context].map((e) => [e.id, e])).values()],
                nextCursor: next.nextCursor,
                storyRootId: next.storyRootId,
              }
            : next,
        )
      } catch (cause) {
        if (current === generation.current)
          setError(cause instanceof Error ? cause.message : 'Could not find your reading place.')
      } finally {
        if (current === generation.current) setBusy(false)
      }
    },
    [branch, eventId],
  )
  useEffect(() => {
    setPage(null)
    setExpanded(initialOpen)
    void load()
    return () => {
      generation.current++
    }
  }, [load, initialOpen])
  useEffect(() => {
    if (!expanded || !page || !pendingFocus.current) return
    document.getElementById(`${id}-${pendingFocus.current}`)?.focus({ preventScroll: true })
    pendingFocus.current = null
  }, [page, expanded, id])
  async function markBranch(sequence: string) {
    if (marking || marked === sequence) return
    setMarking(true)
    setMarkError('')
    try {
      await clientApi(`events/${eventId}/branch`, 'PUT', { readSequence: sequence })
      setMarked(sequence)
      window.dispatchEvent(new Event(inboxChanged))
    } catch (reason) {
      setMarkError(reason instanceof Error ? reason.message : 'Could not mark this branch read. Try again.')
    } finally {
      setMarking(false)
    }
  }

  const through = page?.items.at(-1)?.sequence
  const heading = branch ? 'Updates in this branch' : 'Resume this story'
  const beginning = page?.since === '0'
  if (!initialOpen && !error && (beginning || !page?.items.length)) return null
  const highlights = !expanded ? (page?.highlights ?? []) : []
  return (
    <section className="conversation-updates" aria-label={heading} aria-busy={busy}>
      <div className="conversation-updates-heading">
        <div>
          <strong>
            <History size={16} aria-hidden="true" />
            {branch
              ? heading
              : page
                ? beginning
                  ? 'Read this story in order'
                  : 'Since you last read'
                : 'Your reading place'}
          </strong>
          {initialOpen && !page?.items.length && (
            <p role="status">
              {page
                ? branch
                  ? 'No new replies in this branch.'
                  : 'No updates since your saved place.'
                : error
                  ? 'Try again to recover your reading place.'
                  : 'Finding your reading place…'}
            </p>
          )}
        </div>
        <div className="conversation-updates-actions">
          {Boolean(page?.items.length) && (
            <Button
              size="sm"
              variant="outline"
              aria-expanded={expanded}
              aria-controls={id}
              onClick={() => {
                if (!expanded) pendingFocus.current = page!.items[0].id
                setExpanded(!expanded)
              }}
            >
              {expanded ? 'Hide updates' : beginning ? 'Read in order' : 'Resume reading'}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={branch ? 'Check for branch updates' : 'Check for story updates'}
            title={branch ? 'Check for branch updates' : 'Check for story updates'}
            loading={busy}
            onClick={() => void load()}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </Button>
        </div>
      </div>
      {highlights.length > 0 && (
        <ul className="story-change-highlights" aria-label="Selected story updates">
          {highlights.map((event) => {
            const label = event.decision || event.supersedesId ? contributionLabel(event) : 'Open Ask'
            return (
              <li key={event.id}>
                <a href={routes.event(event.id)}>
                  <strong>{label}</strong>
                  <span>{event.presentation?.title ?? textTitle(event.content) ?? event.actor.name}</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              </li>
            )
          })}
        </ul>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}{' '}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void load(page?.nextCursor ? page : undefined)}
          >
            Retry
          </Button>
        </p>
      )}
      {expanded && page && (
        <div id={id}>
          <ol className="story-change-list" aria-label="Contributions in publication order">
            {page.items.map((event) => {
              const parent =
                event.parentId === page.root.id ? page.root : page.context.find((p) => p.id === event.parentId)
              const preview = highlightPreview(event)
              const summary = event.activity?.summary ?? event.presentation?.summary ?? preview.text
              return (
                <li key={event.id}>
                  <div className="story-change-meta">
                    <PersonAvatar person={event.actor} />
                    <strong>{event.actor.name}</strong>
                    <EventTime value={event.time} />
                  </div>
                  <a
                    id={`${id}-${event.id}`}
                    className="story-change-link"
                    href={
                      branch
                        ? routes.branchContribution(event.id, eventId)
                        : initialOpen
                          ? routes.followingStory(event.id)
                          : routes.event(event.id)
                    }
                  >
                    {contributionLabel(event, parent)}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                  {!event.deleted && (
                    <div className="story-change-preview">
                      <SearchExcerpt
                        text={summary.length > 400 ? `${summary.slice(0, 400)}…` : summary}
                        markdown={!event.activity && !event.presentation?.summary && preview.markdown}
                        query=""
                      />
                    </div>
                  )}
                  {parent && parent.id !== page.root.id && (
                    <a
                      className="story-change-parent"
                      href={
                        branch
                          ? routes.branchContribution(parent.id, eventId)
                          : initialOpen
                            ? routes.followingStory(parent.id)
                            : routes.event(parent.id)
                      }
                    >
                      {parent.deleted ? 'Parent contribution was deleted' : 'View preceding context'}
                    </a>
                  )}
                </li>
              )
            })}
          </ol>
          <div className="story-change-footer">
            <span role="status">
              {page.items.length} {page.items.length === 1 ? 'contribution' : 'contributions'} loaded
              {page.nextCursor ? ' · more available' : ' · end of this window'}
            </span>
            {page.nextCursor && (
              <Button size="sm" variant="outline" loading={busy} onClick={() => void load(page)}>
                Continue reading
              </Button>
            )}
            {branch && through && !page.nextCursor && canMarkBranch && (
              <Button
                size="sm"
                variant="outline"
                aria-disabled={marking || marked === through}
                onClick={() => void markBranch(through)}
              >
                {marked === through ? 'Branch marked read' : marking ? 'Marking branch read…' : 'Mark branch read'}
              </Button>
            )}
            <a href={routes.event(branch ? (page.storyRootId ?? page.conversationId) : page.root.id)}>
              Full story
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>
          {branch && (
            <span className="visually-hidden" role="status">
              {marked && 'Branch marked read.'}
            </span>
          )}
          {markError && (
            <p className="form-error" role="alert">
              {markError}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
