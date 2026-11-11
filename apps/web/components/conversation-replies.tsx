'use client'
import type { Feed, Person, Principal, TimelineEvent } from '@opentimeline/events'
import { credentialAllows } from '@opentimeline/events'
import { Bookmark, CornerDownRight, Heart, MessageCircle, Trash2 } from 'lucide-react'
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react'
import { includeAskAnswers } from '@/lib/ask-replies'
import { clientApi } from '@/lib/client-api'
import { orderReplies, type ReplyRow, withoutRunNoise } from '@/lib/conversation-replies'
import { timelineDate } from '@/lib/date'
import { routes } from '@/lib/routes'
import { AskStatus } from './ask'
import { Attribution, ContributorName } from './attribution'
import { ContributionMenu } from './contribution-menu'
import { DecisionBadge, DecisionMenuItem } from './decisions'
import { EventContent } from './event-content'
import { EventMentions } from './event-mentions'
import { EventTime } from './event-time'
import { PersonAvatar } from './person-avatar'
import { SourceRecord } from './source-record'
import { Button, ButtonGroup } from './ui/button'

export function revealReply(id: string) {
  requestAnimationFrame(() => {
    const element = document.getElementById(`reply-${id}`)
    element?.focus({ preventScroll: true })
    element?.scrollIntoView({ block: 'center' })
  })
}
interface Props {
  items: TimelineEvent[]
  context: TimelineEvent
  people: Person[]
  principal: Principal
  onReply: (event: TimelineEvent) => void
  onRepliesLoaded: (events: TimelineEvent[]) => void
  onUpdated?: (event: TimelineEvent) => void
  onDelete?: (event: TimelineEvent) => void
  /** The reply composer, shown directly beneath the reply it answers. */
  composer?: { replyId: string; node: ReactNode }
}
export function ConversationReplies(props: Props) {
  const rows = orderReplies(withoutRunNoise(props.items, props.context), props.context)
  return (
    <ol className="conversation-replies" aria-label="Replies grouped by question and parent">
      {rows.map((row) => (
        <li
          key={row.event.id}
          className={`reply-row ${row.depth ? 'nested-reply' : ''}`}
          style={{ '--reply-depth': row.depth } as CSSProperties}
          data-reply-id={row.event.id}
          data-parent-id={row.event.parentId}
          data-sequence={row.event.sequence}
          data-ask-answer={row.isAskAnswer || undefined}
        >
          <ReplyMessage {...props} row={row} />
          {props.composer?.replyId === row.event.id && props.composer.node}
        </li>
      ))}
    </ol>
  )
}
function ReplyMessage({
  row,
  people,
  principal,
  onReply,
  onRepliesLoaded,
  onUpdated,
  onDelete,
  items,
  context,
}: Props & { row: ReplyRow<TimelineEvent> }) {
  const [event, setEvent] = useState(row.event),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [loadingReplies, setLoadingReplies] = useState(false),
    [replyCursor, setReplyCursor] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => setEvent(row.event), [row.event])
  async function signal(kind: 'like' | 'save', active: boolean) {
    setBusy(true)
    setError('')
    try {
      const next = await clientApi<TimelineEvent>(`events/${event.id}/${kind}`, 'PUT', { active })
      setEvent(next)
      onUpdated?.(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this reply.')
    } finally {
      setBusy(false)
    }
  }
  const name = <ContributorName person={event.actor} />
  const author = (
    <div className="message-identity">
      <PersonAvatar person={event.actor} />
      <div className="message-author">
        <a className="message-name" href={routes.profile(event.actor.id)}>
          {name}
        </a>
        <a
          className="message-time"
          href={routes.event(event.id)}
          aria-label={`Open reply by ${event.actor.name} from ${timelineDate(event.time, 'full')}`}
        >
          <EventTime value={event.time} />
        </a>
      </div>
    </div>
  )
  const missingChildren = Math.max(
    0,
    event.replyCount - items.filter((e) => e.parentId === event.id && !e.deleted).length,
  )
  const canDelete =
    onDelete &&
    !event.deleted &&
    principal.actor.role !== 'reader' &&
    credentialAllows(principal, 'publish') &&
    (event.actor.id === principal.actor.id || ['owner', 'admin'].includes(principal.actor.role))

  return (
    <article
      id={`reply-${event.id}`}
      tabIndex={-1}
      className="conversation-message"
      aria-label={`Reply from ${event.actor.name}`}
    >
      <header className="message-header">
        {author}
        <DecisionBadge event={event} principal={principal} />
        <ContributionMenu event={event} label={`Options for ${event.actor.name}'s reply`} openLabel="Open reply">
          <DecisionMenuItem
            event={event}
            principal={principal}
            storyAuthorId={context.parentId ? undefined : context.actor.id}
            onChange={(next) => {
              setEvent(next)
              onUpdated?.(next)
            }}
            onError={setError}
          />
          {canDelete && (
            <button type="button" className="destructive" onClick={() => onDelete(event)}>
              <Trash2 size={16} aria-hidden="true" /> Delete reply…
            </button>
          )}
        </ContributionMenu>
      </header>
      {row.isAskAnswer && row.parent ? (
        <p className="message-context">
          <CornerDownRight size={14} aria-hidden="true" />
          Answer to {row.parent.actor.name}’s Ask
        </p>
      ) : row.depth > 0 && row.parent ? (
        <p className="message-context">
          <CornerDownRight size={14} aria-hidden="true" />
          Replying to {row.parent.actor.name}
        </p>
      ) : row.missingParent ? (
        <a className="message-context" href={routes.event(event.parentId ?? event.conversationId)}>
          <CornerDownRight size={14} aria-hidden="true" />
          Reply to an earlier contribution
        </a>
      ) : null}
      <Attribution event={event} />
      <div className="message-content">
        {event.deleted ? (
          <p className="deleted-event">This reply was deleted. Its responses remain below.</p>
        ) : (
          <>
            {event.presentation?.title && <strong>{event.presentation.title}</strong>}
            <EventContent content={event.content} edition={event.readingEdition} full />
          </>
        )}
      </div>
      {event.ask && (
        <AskStatus
          ask={event.ask}
          people={people}
          principal={principal}
          answerVisible={items.some((e) => e.id === event.ask?.responseId)}
        />
      )}
      <EventMentions event={event} people={people} />
      <SourceRecord event={event} />
      <fieldset className="message-actions" aria-label="Reply actions">
        {!event.deleted && principal.actor.role !== 'reader' && credentialAllows(principal, 'publish') && (
          <Button variant="ghost" size="sm" onClick={() => onReply(event)}>
            <MessageCircle size={16} aria-hidden="true" />
            Reply
          </Button>
        )}
        <ButtonGroup>
          <Button
            variant="ghost"
            size="icon"
            aria-label={event.liked ? 'Unlike reply' : 'Like reply'}
            aria-pressed={event.liked}
            disabled={busy || event.deleted}
            onClick={() => void signal('like', !event.liked)}
          >
            <Heart size={16} aria-hidden="true" fill={event.liked ? 'currentColor' : 'none'} />
            {event.likes > 0 && <span>{event.likes}</span>}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={event.saved ? 'Remove reply from saved' : 'Save reply'}
            aria-pressed={event.saved}
            disabled={busy || event.deleted}
            onClick={() => void signal('save', !event.saved)}
          >
            <Bookmark size={16} aria-hidden="true" fill={event.saved ? 'currentColor' : 'none'} />
          </Button>
        </ButtonGroup>
        {(missingChildren > 0 || replyCursor) && (
          <Button
            variant="ghost"
            size="sm"
            className="post-conversation"
            loading={loadingReplies}
            onClick={async () => {
              if (loadingReplies) return
              setLoadingReplies(true)
              setError('')
              try {
                const next = await includeAskAnswers(
                  await clientApi<Feed>(`events/${event.id}/replies${replyCursor ? `?cursor=${replyCursor}` : ''}`),
                  clientApi,
                )
                if (!mounted.current) return
                const firstNew = next.items.find((e) => !items.some((known) => known.id === e.id))
                onRepliesLoaded(next.items)
                setReplyCursor(next.nextCursor)
                if (firstNew) revealReply(firstNew.id)
              } catch {
                if (mounted.current) setError('Could not load these replies. Try again or open this reply’s page.')
              } finally {
                if (mounted.current) setLoadingReplies(false)
              }
            }}
          >
            {missingChildren
              ? `Show ${missingChildren} more ${missingChildren === 1 ? 'reply' : 'replies'}`
              : 'Older replies'}
          </Button>
        )}
      </fieldset>
      {error && (
        <p className="form-error" role="alert">
          {error} <a href={routes.event(event.id)}>Open reply</a>
        </p>
      )}
    </article>
  )
}
