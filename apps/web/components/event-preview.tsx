'use client'
import type { TimelineEvent } from '@opentimeline/events'
import { ChevronUp } from 'lucide-react'
import Link from 'next/link'
import { type ReactNode, useCallback, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { previewOf } from '@/lib/event-preview'
import { readingMinutes } from '@/lib/reading-time'
import { routes } from '@/lib/routes'
import { EventContent } from './event-content'
import { MarkdownText } from './markdown'
import { SearchExcerpt } from './search-excerpt'
import { Button } from './ui/button'

export function EventPreview({
  event,
  footer,
  excerpt,
  searchQuery = '',
}: {
  event: TimelineEvent
  footer: (readControl: ReactNode) => ReactNode
  excerpt?: string
  searchQuery?: string
}) {
  const [expanded, setExpanded] = useState(false)
  const [clamped, setClamped] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const continueRef = useRef<HTMLButtonElement>(null)
  const contentId = useId()
  const { content, textBlock, title, summary, attachments, visual, long, hidesMore } = previewOf(event, excerpt)
  const minutes = readingMinutes(content)
  // The card already shows its visual; the attachments line counts only what else the post holds.
  const listed = !expanded && !excerpt && visual ? attachments.filter((b) => b !== visual) : attachments
  const measureSummary = useCallback((element: HTMLElement | null) => {
    if (!element) return
    // A focused link unclamps the summary; measuring then would drop the call to action from under the keyboard.
    const measure = () => {
      if (!element.matches(':focus-within')) setClamped(element.scrollHeight > element.clientHeight + 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  if (!long)
    return (
      <>
        <EventContent content={event.content} />
        {footer(null)}
      </>
    )
  return (
    <>
      <div className="event-preview" ref={ref} id={contentId} tabIndex={-1}>
        {title && (!expanded || event.presentation?.title) && (
          <h2>
            <Link href={routes.event(event.id)}>{title}</Link>
          </h2>
        )}
        {expanded ? (
          <EventContent content={event.content} edition={event.readingEdition} full outline />
        ) : (
          <>
            {excerpt ? (
              <p className="search-excerpt">
                <SearchExcerpt
                  text={excerpt}
                  query={searchQuery}
                  markdown={event.content.some(
                    (b) => (b.type === 'text' || b.type === 'evidence') && b.format === 'markdown',
                  )}
                />
              </p>
            ) : (
              summary &&
              (textBlock?.format === 'markdown' && (event.readingEdition || !event.presentation?.summary) ? (
                <div
                  className="preview-summary event-markdown"
                  ref={measureSummary}
                  data-clamped={clamped || undefined}
                >
                  <MarkdownText text={summary} />
                </div>
              ) : (
                <p className="preview-summary" ref={measureSummary} data-clamped={clamped || undefined}>
                  {summary.slice(0, 600)}
                  {summary.length > 600 ? '…' : ''}
                </p>
              ))
            )}
            {!excerpt && visual?.type === 'image' && (
              <div className="preview-image">
                <EventContent content={[visual]} />
              </div>
            )}
            {!excerpt && visual?.type === 'video' && (
              <div className="preview-video">
                {/* Chapters and the transcript stay in the post; the card keeps the player and its description. */}
                <EventContent content={[{ ...visual, chapters: undefined, transcript: undefined }]} />
              </div>
            )}
            {!excerpt && visual?.type === 'chart' && (
              <figure className="preview-chart">
                <figcaption>{visual.title}</figcaption>
                <dl>
                  {visual.series.map((s) => (
                    <div key={s.name}>
                      <dt>
                        {s.name} · {visual.labels.at(-1)}
                      </dt>
                      <dd>
                        {s.values.at(-1) === null
                          ? 'Not measured'
                          : new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(s.values.at(-1) ?? 0)}{' '}
                        {visual.unit}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p>Interactive chart and full data in the post</p>
              </figure>
            )}
            {(clamped || hidesMore) && (
              <div className="preview-continue">
                <Button
                  ref={continueRef}
                  variant="ghost"
                  size="sm"
                  aria-expanded={false}
                  aria-controls={contentId}
                  onClick={() => {
                    // The button leaves with the cut; reading goes on from the top of the post.
                    flushSync(() => setExpanded(true))
                    ref.current?.focus({ preventScroll: true })
                  }}
                >
                  {/* One span: the button is a flex row and would put its gap between the pieces. */}
                  <span>
                    Continue reading
                    <span className="visually-hidden"> {title || `${event.actor.name}’s post`}</span>
                    {minutes >= 2 && ` · ${minutes} min`}
                  </span>
                </Button>
              </div>
            )}
          </>
        )}
        {listed.length > 0 && (
          <div className="preview-attachments">
            <span>
              {[...new Set(listed.map((b) => b.type))]
                .map((type) => {
                  const n = listed.filter((b) => b.type === type).length
                  return type === 'evidence'
                    ? `${n} captured ${n === 1 ? 'source' : 'sources'}`
                    : `${n} ${type === 'embed' ? 'video' : type}${n > 1 ? 's' : ''}`
                })
                .join(' · ')}
            </span>
          </div>
        )}
      </div>
      {footer(
        expanded && (
          <button
            type="button"
            className="post-read-toggle"
            aria-label="Collapse post"
            title="Collapse post"
            aria-expanded
            aria-controls={contentId}
            onClick={() => {
              if (ref.current && ref.current.getBoundingClientRect().top < 0)
                ref.current.scrollIntoView({ block: 'start' })
              flushSync(() => setExpanded(false))
              continueRef.current?.focus({ preventScroll: true })
            }}
          >
            <ChevronUp size={18} aria-hidden="true" />
            <span>Collapse</span>
          </button>
        ),
      )}
    </>
  )
}
