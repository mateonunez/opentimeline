'use client'
import type { TimelineEvent } from '@opentimeline/events'
import { BookOpen, ChevronUp } from 'lucide-react'
import Link from 'next/link'
import { type ReactNode, useId, useRef, useState } from 'react'
import { routes } from '@/lib/routes'
import { EventContent } from './event-content'
import { MarkdownText } from './markdown'
import { SearchExcerpt } from './search-excerpt'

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
  const ref = useRef<HTMLDivElement>(null)
  const contentId = useId()
  const content = event.readingEdition?.content ?? event.content
  const textBlock = content.find((b) => b.type === 'text')
  const plainText = textBlock?.text
  const text = plainText ?? content.find((b) => b.type === 'prompt' || b.type === 'code')?.text ?? ''
  const [first, ...rest] = text.split('\n\n')
  const title =
    event.presentation?.title ??
    (plainText && textBlock?.format !== 'markdown' && rest.length && first.length <= 200 ? first : '')
  const summary = event.readingEdition
    ? text
    : (event.presentation?.summary ?? (title === first ? rest.join('\n\n') : text))
  const attachments = content.filter((b) => b.type !== 'text')
  const selected = event.readingEdition ? undefined : event.presentation?.previewBlock
  // A video (such as a recap) is what people watch first, so it leads the card over an image or chart.
  const visual =
    selected !== undefined
      ? content[selected]
      : (content.find((b) => b.type === 'video') ?? content.find((b) => b.type === 'image' || b.type === 'chart'))
  // The card already shows its visual; the attachments line counts only what else the post holds.
  const listed = !expanded && !excerpt && visual ? attachments.filter((b) => b !== visual) : attachments
  const long = Boolean(
    event.readingEdition || excerpt || title || text.length > 600 || attachments.length > 0 || content.length > 2,
  )
  if (!long)
    return (
      <>
        <EventContent content={event.content} />
        {footer(null)}
      </>
    )
  return (
    <>
      <div className="event-preview" ref={ref} id={contentId}>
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
                <div className="preview-summary event-markdown">
                  <MarkdownText text={summary} />
                </div>
              ) : (
                <p className="preview-summary">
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
        <button
          type="button"
          className="post-read-toggle"
          aria-label={expanded ? 'Collapse post' : 'Read full post'}
          title={expanded ? 'Collapse post' : 'Read full post'}
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={() => {
            if (expanded && ref.current && ref.current.getBoundingClientRect().top < 0)
              ref.current.scrollIntoView({ block: 'start' })
            setExpanded(!expanded)
          }}
        >
          {expanded ? <ChevronUp size={18} aria-hidden="true" /> : <BookOpen size={18} aria-hidden="true" />}
          <span>{expanded ? 'Collapse' : 'Read'}</span>
        </button>,
      )}
    </>
  )
}
