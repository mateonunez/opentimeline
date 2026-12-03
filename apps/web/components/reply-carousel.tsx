'use client'
import type { Feed, ReplyParentPreview, TimelineEvent } from '@opentimeline/events'
import { ArrowUpRight, ChevronLeft, ChevronRight, MessageCircleQuestion } from 'lucide-react'
import Link from 'next/link'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { clientApi } from '@/lib/client-api'
import { previewOf } from '@/lib/event-preview'
import { rememberHomeBranch, restoreBranchFocus } from '@/lib/home-branch'
import { routes } from '@/lib/routes'
import { askAbout } from './ask-anywhere'
import { ContributorName } from './attribution'
import { EventContent } from './event-content'
import { EventTable } from './event-table'
import { EventTime } from './event-time'
import { MarkdownText } from './markdown'
import { PersonAvatar } from './person-avatar'

const replyPreviewCount = 4

/** Fetch the best replies as a story nears the reader. */
export function StoryReplies({
  event,
  root,
  ask,
  session,
}: {
  event: TimelineEvent
  root: ReactNode
  ask?: boolean
  session?: string
}) {
  const stack = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState<Feed>()
  const replies = page?.items.filter((reply) => !reply.deleted) ?? []
  useEffect(() => {
    const el = stack.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        observer.disconnect()
        clientApi<Feed>(`events/${event.id}/replies?order=relevant&limit=${replyPreviewCount}`).then(
          setPage,
          // The story card stays as it is; its conversation still opens every reply.
          () => undefined,
        )
      },
      { rootMargin: '600px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [event.id])
  if (!replies.length)
    return (
      <div ref={stack} id={`branch-${event.conversationId}`} className="reply-stack">
        {root}
      </div>
    )
  return (
    <section id={`branch-${event.conversationId}`} className="reply-stack" aria-label="Story and selected replies">
      {root}
      <ReplyGrid
        replies={replies}
        parents={page?.replyParents}
        total={event.replyCount}
        rootId={event.id}
        ask={Boolean(ask)}
        session={session}
      />
    </section>
  )
}

function ReplyGrid({
  replies,
  parents,
  total,
  rootId,
  ask,
  session,
}: {
  replies: TimelineEvent[]
  parents?: Feed['replyParents']
  total: number
  rootId: string
  ask: boolean
  session?: string
}) {
  const visible = replies.slice(0, replyPreviewCount)
  // Use only context the API confirmed this reader can see.
  const nested = visible.find((reply) => reply.parentId && parents?.[reply.parentId])
  const parentId = nested?.parentId
  const branchParent = parentId ? parents?.[parentId] : undefined
  const branchLink = useRef<HTMLAnchorElement>(null)
  const storyId = visible[0]?.conversationId
  useEffect(() => {
    if (nested && storyId && branchLink.current) return restoreBranchFocus(branchLink.current, storyId)
  }, [nested, storyId])
  const selectedParent = branchParent ? visible.find((reply) => reply.id === parentId) : undefined
  const branch = branchParent
    ? [...(selectedParent ? [selectedParent] : []), ...visible.filter((reply) => reply.parentId === parentId)]
    : []
  const others = branchParent
    ? visible.filter((reply) => reply.id !== parentId && reply.parentId !== parentId)
    : visible
  const lead = visible.find((reply) => previewOf(reply, undefined, { evidenceCards: true }).visual)
  const more = total > 1
  const count =
    total > visible.length
      ? `Top ${visible.length} of ${total} replies`
      : `${total} ${total === 1 ? 'reply' : 'replies'}`
  const card = (reply: TimelineEvent, grouped = false) => {
    const parent = reply.parentId ? parents?.[reply.parentId] : undefined
    const sibling = parent ? undefined : replies.find((item) => item.id === reply.parentId)
    return (
      <Slide
        key={reply.id}
        reply={reply}
        position={`${visible.indexOf(reply) + 1} of ${visible.length}`}
        parent={parent ?? (sibling ? { author: sibling.actor.name } : undefined)}
        rootId={rootId}
        ask={ask}
        inGrid
        lead={reply === lead}
        grouped={grouped}
        session={session}
      />
    )
  }
  const compact = (items: TimelineEvent[], grouped = false) =>
    items.length > 0 && <div className="reply-grid-items">{items.map((reply) => card(reply, grouped))}</div>
  return (
    <section className="reply-grid" aria-label={count}>
      <h3 className="reply-grid-heading">{count}</h3>
      <div className="preview-body" data-cut={more ? 'end' : undefined}>
        {nested && branchParent && parentId && (
          <section className="reply-branch" aria-label="Reply branch">
            <div className="reply-branch-header">
              <Link href={routes.event(parentId)} className="reply-branch-parent">
                <span>Replying to {branchParent.author}</span>
                {!selectedParent && branchParent.label && <strong>{branchParent.label}</strong>}
              </Link>
              <Link
                ref={branchLink}
                href={routes.homeBranch(nested.id, session)}
                onNavigate={() => rememberHomeBranch(nested.conversationId, session, branchLink.current)}
                className="reply-slide-open"
              >
                Open branch <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            </div>
            {compact(branch, true)}
          </section>
        )}
        {compact(others)}
      </div>
      {more && (
        <div className="preview-continue">
          <Link
            className="ui-button ui-button-ghost ui-button-sm reply-grid-more"
            href={`${routes.event(rootId)}#replies-title`}
          >
            Read all replies
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </div>
      )}
    </section>
  )
}

/** A chronological group from Latest, Saved or a space, kept together in a swipeable row. */
export function ReplyCarousel({
  replies,
  total = replies.length,
  story,
  rootId,
  root,
  ask = false,
}: {
  replies: TimelineEvent[]
  total?: number
  story: string
  rootId: string
  root?: ReactNode
  /** Ask anywhere is on: each reply offers Ask, and its text can be selected for it. */
  ask?: boolean
}) {
  const slides = [...replies].reverse()
  const track = useRef<HTMLElement>(null)
  const [active, setActive] = useState(0)
  const [atEnd, setAtEnd] = useState(slides.length < 2)
  const faces = [...new Map(slides.map((r) => [r.actor.id, r.actor])).values()].slice(0, 3)
  const count = total > slides.length ? `Latest ${slides.length} of ${total} replies` : `${slides.length} replies`
  const label = `${count}${root ? '' : ` in ${story || 'a conversation'}`}`
  function go(index: number) {
    const next = Math.max(0, Math.min(slides.length - 1, index))
    const target = track.current?.children[next] as HTMLElement | undefined
    if (!target || !track.current) return
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    track.current.scrollTo({ left: target.offsetLeft - track.current.offsetLeft, behavior: still ? 'auto' : 'smooth' })
    setActive(next)
  }
  function onScroll() {
    const el = track.current
    const first = el?.children[0] as HTMLElement | undefined
    if (!el || !first) return
    const step = first.offsetWidth + Number.parseFloat(getComputedStyle(el).columnGap || '0')
    // The last slides may never reach the start edge: at the end of the track, the last one is current.
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2
    setAtEnd(end)
    setActive(end ? slides.length - 1 : Math.min(slides.length - 1, Math.round(el.scrollLeft / step)))
  }
  return (
    <section className="reply-stack" aria-label={label}>
      {root}
      <div className="reply-carousel">
        <header className="reply-carousel-head">
          <span className="reply-carousel-faces" aria-hidden="true">
            {faces.map((person) => (
              <PersonAvatar key={person.id} person={person} />
            ))}
          </span>
          <p>
            <strong>{count}</strong>
            {!root && (
              <>
                {' '}
                in{' '}
                <Link href={routes.event(rootId)} className="reply-carousel-story">
                  {story || 'a conversation'}
                </Link>
              </>
            )}
          </p>
          <EventTime value={slides.at(-1)!.time} />
        </header>
        {slides.length > 1 && (
          <div className="reply-carousel-progress" aria-hidden="true">
            {slides.map((r, i) => (
              <span key={r.id} data-seen={i <= active} />
            ))}
          </div>
        )}
        <section
          ref={track}
          className="reply-carousel-track"
          aria-roledescription="carousel"
          aria-label={label}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the track scrolls with the arrow keys once focused
          tabIndex={0}
          data-end={atEnd}
          onScroll={onScroll}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
            e.preventDefault()
            go(active + (e.key === 'ArrowRight' ? 1 : -1))
          }}
        >
          {slides.map((reply, i) => (
            <Slide key={reply.id} reply={reply} position={`${i + 1} of ${slides.length}`} ask={ask} />
          ))}
        </section>
        {slides.length > 1 && (
          <footer className="reply-carousel-nav">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous reply"
              disabled={active === 0}
              onClick={() => go(active - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </Button>
            <span aria-live="polite">
              {active + 1} / {slides.length}
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next reply"
              disabled={active === slides.length - 1}
              onClick={() => go(active + 1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </Button>
            <Link href={routes.event(rootId)} className="reply-carousel-all">
              Open story <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </footer>
        )}
      </div>
    </section>
  )
}

function Slide({
  reply,
  position,
  ask,
  inGrid = false,
  lead = false,
  grouped = false,
  session,
  parent,
  rootId,
}: {
  reply: TimelineEvent
  position: string
  ask: boolean
  inGrid?: boolean
  lead?: boolean
  grouped?: boolean
  session?: string
  parent?: ReplyParentPreview
  rootId?: string
}) {
  const content = reply.readingEdition?.content ?? reply.content
  const preview = inGrid ? previewOf(reply, undefined, { evidenceCards: true }) : undefined
  const textBlock = content.find((b) => b.type === 'text' || b.type === 'evidence')
  const text =
    textBlock?.text ||
    preview?.summary ||
    (preview?.visual?.type === 'image'
      ? preview.visual.alt
      : preview?.visual?.type === 'video'
        ? preview.visual.description
        : '') ||
    (preview?.visual && 'title' in preview.visual ? preview.visual.title : '')
  const visual = inGrid ? preview?.visual : content.find((b) => b.type === 'image' || b.type === 'chart')
  const video = content.some((b) => b.type === 'video')
  const parentId = reply.parentId
  const Heading = inGrid ? 'h4' : 'h3'
  const openLink = useRef<HTMLAnchorElement>(null)
  return (
    <article
      className="reply-slide"
      data-lead={lead && visual ? true : undefined}
      data-reply-id={reply.id}
      aria-roledescription={inGrid ? undefined : 'slide'}
      aria-label={`${position}, ${reply.actor.name}`}
    >
      <div className="reply-slide-who">
        <PersonAvatar person={reply.actor} />
        <span>
          <ContributorName person={reply.actor} />
        </span>
        <EventTime value={reply.time} />
      </div>
      {inGrid && !grouped && parentId && parentId !== rootId && parentId !== reply.conversationId && (
        <Link href={routes.event(parentId)} className="reply-slide-parent">
          <span>{parent ? `Reply to ${parent.label ?? parent.author}` : 'Parent contribution'}</span>
          <ArrowUpRight size={12} aria-hidden="true" />
        </Link>
      )}
      {reply.presentation?.title && <Heading>{reply.presentation.title}</Heading>}
      {text && (
        <div className="reply-slide-text">
          <MarkdownText text={text} />
        </div>
      )}
      {visual && (inGrid ? lead : visual.type !== 'video') && (
        <div className="reply-slide-visual">
          {visual.type === 'table' ? (
            <EventTable block={visual} rowLimit={3} />
          ) : (
            <EventContent
              content={[visual.type === 'video' ? { ...visual, chapters: undefined, transcript: undefined } : visual]}
            />
          )}
        </div>
      )}
      <div className="reply-slide-actions">
        <Link
          ref={openLink}
          href={grouped ? routes.homeBranch(reply.id, session) : routes.event(reply.id)}
          onNavigate={
            grouped ? () => rememberHomeBranch(reply.conversationId, session, openLink.current, reply.id) : undefined
          }
          className="reply-slide-open"
        >
          {video ? 'Watch the video' : 'Open reply'} <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
        {ask && !reply.deleted && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Ask about ${reply.actor.name}'s reply`}
            title="Ask about this reply"
            onClick={() => askAbout({ eventId: reply.id })}
          >
            <MessageCircleQuestion size={16} aria-hidden="true" />
          </Button>
        )}
      </div>
    </article>
  )
}
