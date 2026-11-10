'use client'
import type { Feed, TimelineEvent } from '@opentimeline/events'
import { ArrowUpRight, ChevronLeft, ChevronRight, MessageCircleQuestion } from 'lucide-react'
import Link from 'next/link'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { clientApi } from '@/lib/client-api'
import { routes } from '@/lib/routes'
import { askAbout } from './ask-anywhere'
import { ContributorName } from './attribution'
import { EventContent } from './event-content'
import { EventTime } from './event-time'
import { MarkdownText } from './markdown'
import { PersonAvatar } from './person-avatar'

/** For you lists stories, not replies: a story with replies loads its latest ten as it nears the screen. */
export function StoryReplies({ event, root, ask }: { event: TimelineEvent; root: ReactNode; ask?: boolean }) {
  const stack = useRef<HTMLDivElement>(null)
  const [replies, setReplies] = useState<TimelineEvent[]>([])
  useEffect(() => {
    const el = stack.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        observer.disconnect()
        clientApi<Feed>(`events/${event.id}/replies?order=relevant&limit=10`).then(
          (page) => setReplies(page.items.filter((r) => !r.deleted)),
          // The story card stays as it is; its conversation still opens every reply.
          () => undefined,
        )
      },
      { rootMargin: '600px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [event.id])
  if (replies.length < 2)
    return (
      <div ref={stack} className="reply-stack">
        {root}
      </div>
    )
  return (
    <ReplyCarousel replies={replies} total={event.replyCount} story="" rootId={event.id} root={root} ask={ask} ranked />
  )
}

/** A story's replies as one card you swipe through: oldest first like a story reel, or best first when ranked. */
export function ReplyCarousel({
  replies,
  total = replies.length,
  story,
  rootId,
  root,
  ask = false,
  ranked = false,
}: {
  replies: TimelineEvent[]
  /** Replies in the whole story, when the card shows only the latest ones. */
  total?: number
  story: string
  rootId: string
  root?: ReactNode
  /** Ask anywhere is on: each reply offers Ask, and its text can be selected for it. */
  ask?: boolean
  /** The replies arrive best first for this reader (replies-v1) and keep that order. */
  ranked?: boolean
}) {
  const slides = ranked ? replies : [...replies].reverse()
  const track = useRef<HTMLElement>(null)
  const [active, setActive] = useState(0)
  const [atEnd, setAtEnd] = useState(slides.length < 2)
  const faces = [...new Map(slides.map((r) => [r.actor.id, r.actor])).values()].slice(0, 3)
  const count = ranked
    ? total > slides.length
      ? `Top ${slides.length} of ${total} replies`
      : `${slides.length} replies, best first`
    : total > slides.length
      ? `Latest ${slides.length} of ${total} replies`
      : `${slides.length} replies`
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
        <div className="reply-carousel-progress" aria-hidden="true">
          {slides.map((r, i) => (
            <span key={r.id} data-seen={i <= active} />
          ))}
        </div>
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
      </div>
    </section>
  )
}

function Slide({ reply, position, ask }: { reply: TimelineEvent; position: string; ask: boolean }) {
  const content = reply.readingEdition?.content ?? reply.content
  const text = content.find((b) => b.type === 'text')?.text ?? ''
  // A picture or chart reads at a glance; a video stays one click away in the story.
  const visual = content.find((b) => b.type === 'image' || b.type === 'chart')
  const video = content.some((b) => b.type === 'video')
  return (
    <article
      className="reply-slide"
      data-reply-id={reply.id}
      aria-roledescription="slide"
      aria-label={`${position}, ${reply.actor.name}`}
    >
      <div className="reply-slide-who">
        <PersonAvatar person={reply.actor} />
        <span>
          <ContributorName person={reply.actor} />
        </span>
        <EventTime value={reply.time} />
      </div>
      {reply.presentation?.title && <h3>{reply.presentation.title}</h3>}
      {text && (
        <div className="reply-slide-text">
          <MarkdownText text={text} />
        </div>
      )}
      {visual && (
        <div className="reply-slide-visual">
          <EventContent content={[visual]} />
        </div>
      )}
      <div className="reply-slide-actions">
        <Link href={routes.event(reply.id)} className="reply-slide-open">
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
