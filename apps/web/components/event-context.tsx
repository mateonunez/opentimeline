import type { TimelineEvent } from '@opentimeline/events'
import { ArrowUpRight, CornerDownRight } from 'lucide-react'
import { routes } from '@/lib/routes'
import { EventContent } from './event-content'
import { MarkdownText } from './markdown'

export function EventContext({
  event,
  answer = false,
  compact = false,
  href,
}: {
  event: TimelineEvent
  answer?: boolean
  compact?: boolean
  href?: string
}) {
  const text = (event.readingEdition?.content ?? event.content).find((block) => block.type === 'text')
  return (
    <section
      className={`event-context${compact ? ' event-context-compact' : ''}`}
      aria-label={answer ? 'Original question' : 'Conversation context'}
    >
      <div className="event-context-label">
        <CornerDownRight size={14} aria-hidden="true" />
        <span>
          {answer ? `${event.actor.name} asked` : `About ${event.actor.name}’s ${event.parentId ? 'reply' : 'post'}`}
        </span>
        <a
          href={href ?? routes.event(event.id)}
          target={compact ? '_blank' : undefined}
          rel={compact ? 'noopener noreferrer' : undefined}
        >
          {compact ? 'Open context' : answer ? 'Open question' : event.parentId ? 'Open parent reply' : 'Open post'}{' '}
          <ArrowUpRight size={14} aria-hidden="true" />
          {compact && <span className="sr-only"> (opens in a new tab)</span>}
        </a>
      </div>
      {event.deleted ? (
        <p className="deleted-event">This contribution was deleted.</p>
      ) : (
        <>
          {event.presentation?.title && <p className="event-context-title">{event.presentation.title}</p>}
          {!compact &&
            text &&
            (answer ? (
              <EventContent content={[text]} full />
            ) : (
              <div className="event-context-excerpt">
                {text.format === 'markdown' ? (
                  <MarkdownText text={text.text.split('\n\n')[0]} />
                ) : (
                  <p>{text.text.split('\n\n')[0]}</p>
                )}
              </div>
            ))}
          {compact && (!event.presentation?.title || event.presentation.summary) && (
            <div className="event-context-excerpt">
              {event.presentation?.summary ? (
                <p>{event.presentation.summary}</p>
              ) : text?.format === 'markdown' ? (
                <MarkdownText text={text.text} />
              ) : (
                <p>{text?.text.slice(0, 320) ?? 'An attached contribution'}</p>
              )}
            </div>
          )}
          {!text && !event.presentation?.title && !compact && <p>Open the contribution to see its attachments.</p>}
        </>
      )}
    </section>
  )
}
