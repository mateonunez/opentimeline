'use client'
import type { CardSurface, TimelineEvent } from '@opentimeline/events'
import { ChevronUp } from 'lucide-react'
import Link from 'next/link'
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { countCard } from '@/lib/card-telemetry'
import { homePreviewTableRows, homePreviewTextLimit, previewOf, previewTableRows } from '@/lib/event-preview'
import { readingMinutes } from '@/lib/reading-time'
import { routes } from '@/lib/routes'
import { EventContent } from './event-content'
import { EventTable } from './event-table'
import { MarkdownText } from './markdown'
import { SearchExcerpt } from './search-excerpt'
import { Button } from './ui/button'

export function EventPreview({
  event,
  footer,
  excerpt,
  searchQuery = '',
  surface,
}: {
  event: TimelineEvent
  /** Where the card is listed, for the Continue reading counts. */
  surface: CardSurface
  footer: (readControl: ReactNode) => ReactNode
  excerpt?: string
  searchQuery?: string
}) {
  const [expanded, setExpanded] = useState(false)
  const [clamped, setClamped] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const continueRef = useRef<HTMLButtonElement>(null)
  const contentId = useId()
  const home = surface === 'for-you'
  const textLimit = home ? homePreviewTextLimit : 600
  const { content, textBlock, title, summary, attachments, visual, long, hidesMore } = previewOf(event, excerpt, {
    searching: surface === 'search',
    home,
  })
  const storyHref = routes.event(event.id)
  const minutes = readingMinutes(content)
  // The card already shows its visual; the attachments line counts only what else the post holds.
  const shownVisual = excerpt ? undefined : visual
  const more = clamped || hidesMore
  const cut = shownVisual?.type === 'table' ? 'table' : clamped && !shownVisual ? 'summary' : 'end'
  const listed = !expanded && !excerpt && visual ? attachments.filter((b) => b !== visual) : attachments
  const files = !expanded ? listed.filter((b) => ['image', 'video', 'artifact'].includes(b.type)) : []
  const otherAttachments = listed.filter((b) => !['image', 'video', 'artifact'].includes(b.type))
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
  // The Continue reading row counts as shown once it is half on screen, once per card and page.
  const watchShown = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry?.isIntersecting) return
          countCard(surface, 'shown', event.id)
          observer.disconnect()
        },
        { threshold: 0.5 },
      )
      observer.observe(element)
      return () => observer.disconnect()
    },
    [surface, event.id],
  )
  // From an opened card, the story's own link or its conversation counts as the story opened.
  useEffect(() => {
    const card = expanded ? ref.current?.parentElement : null
    if (!card) return
    const opened = (e: MouseEvent) => {
      if ((e.target as Element).closest(`a[href="${storyHref}"], .post-conversation`)) countCard(surface, 'opened')
    }
    card.addEventListener('click', opened, true)
    return () => card.removeEventListener('click', opened, true)
  }, [expanded, surface, storyHref])
  if (!long)
    return (
      <>
        <EventContent content={event.content} />
        {footer(null)}
      </>
    )
  return (
    <>
      <div className="event-preview" data-home={home || undefined} ref={ref} id={contentId} tabIndex={-1}>
        {title && (!expanded || event.presentation?.title) && (
          <h2>
            <Link href={storyHref}>{title}</Link>
          </h2>
        )}
        {expanded ? (
          <EventContent content={event.content} edition={event.readingEdition} full outline />
        ) : (
          // The cut fades the bottom of whatever ends the card, the summary or its visual, under Continue reading.
          <>
            <div className="preview-body" data-cut={more ? cut : undefined}>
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
                    {summary.slice(0, textLimit)}
                    {summary.length > textLimit ? '…' : ''}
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
              {!excerpt && visual?.type === 'table' && (
                <EventTable block={visual} rowLimit={home ? homePreviewTableRows : previewTableRows} />
              )}
              {!excerpt &&
                visual?.type === 'chart' &&
                (home ? (
                  <EventContent content={[visual]} />
                ) : (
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
                              : new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(
                                  s.values.at(-1) ?? 0,
                                )}{' '}
                            {visual.unit}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <p>Interactive chart and full data in the post</p>
                  </figure>
                ))}
            </div>
            {more && (
              <div className="preview-continue" ref={watchShown}>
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
                    countCard(surface, 'expanded')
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
        {files.length > 0 && (
          <section className="preview-files" aria-label="Attached files">
            <EventContent
              content={files.map((block) =>
                block.type === 'image' ? { ...block, caption: block.caption || block.alt } : block,
              )}
            />
          </section>
        )}
        {otherAttachments.length > 0 && (
          <div className="preview-attachments">
            <span>
              {[...new Set(otherAttachments.map((b) => b.type))]
                .map((type) => {
                  const n = otherAttachments.filter((b) => b.type === type).length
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
              countCard(surface, 'collapsed')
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
