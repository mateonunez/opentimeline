'use client'
import { credentialAllows, type Principal, type RankedFeed, type TimelineEvent, textTitle } from '@opentimeline/events'
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, Bookmark, FileText, Heart, MessageCircle } from 'lucide-react'
import Image from 'next/image'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ClientApiError, clientApi } from '@/lib/client-api'
import { previewOf, previewTableRows } from '@/lib/event-preview'
import { appendFeedPage, applyFeedEvent, type TimelineFeed, timelineFeed } from '@/lib/feed-state'
import { type immersivePosition, immersivePositionHref, immersiveStoryHref } from '@/lib/immersive-navigation'
import { routes } from '@/lib/routes'
import { ContributorName } from './attribution'
import { EventContent, VideoContent } from './event-content'
import { EventTable } from './event-table'
import { ImmersiveEvidence } from './immersive-media'
import { MarkdownText } from './markdown'
import { PersonAvatar } from './person-avatar'
import { Button } from './ui/button'

const compactQuery = '(max-width: 700px)'
function subscribeCompact(change: () => void) {
  const query = matchMedia(compactQuery)
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}

function immersivePreview(event: TimelineEvent) {
  const preview = previewOf(event, undefined, { evidenceCards: true })
  const { content, title, visual: evidence } = preview
  return {
    ...preview,
    evidence,
    headline: title || textTitle(content) || (evidence && 'title' in evidence ? evidence.title : '') || 'Story',
  }
}

export function ImmersiveFeed({
  initial,
  principal,
  position,
  theme,
}: {
  initial: RankedFeed
  principal: Principal
  position: ReturnType<typeof immersivePosition>
  theme: 'light' | 'dark'
}) {
  const compact = useSyncExternalStore(
    subscribeCompact,
    () => matchMedia(compactQuery).matches,
    () => false,
  )
  const [feed, setFeed] = useState<TimelineFeed>(initial)
  const [initialIndex] = useState(() =>
    Math.max(
      0,
      timelineFeed(initial).items.findIndex((event) => event.id === position?.at),
    ),
  )
  const [active, setActive] = useState(initialIndex)
  const [pageCursors, setPageCursors] = useState<Record<string, { after: string; count: number }>>({})
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const loading = useRef(false)
  const track = useRef<HTMLDivElement>(null)
  const { items } = timelineFeed(feed)
  const ranked = 'ranking' in feed ? feed : initial
  const { sessionId: session, policy } = ranked.ranking
  const cursor = feed.nextCursor
  const canReact = credentialAllows(principal, 'participate')
  const activeId = items[active]?.id
  const next = items[active + 1]
  const nextPreview = next && immersivePreview(next)
  const nextEvidence = nextPreview?.evidence
  const nextThumbnail =
    nextEvidence?.type === 'image'
      ? nextEvidence.assetId
      : nextEvidence?.type === 'video'
        ? nextEvidence.posterAssetId
        : undefined
  function positionHref(id: string) {
    const page = pageCursors[id]
    return immersivePositionHref({
      session,
      at: id,
      after: page?.after ?? position?.after,
      limit: String(page?.count ?? Math.min(50, items.length)),
    })
  }
  const activeHref = activeId && positionHref(activeId)

  const load = useCallback(async () => {
    if (loading.current || !cursor || expired) return
    loading.current = true
    setError('')
    try {
      const next = await clientApi<RankedFeed>(
        `feed?${new URLSearchParams({ session, after: cursor, surface: 'immersive' })}`,
      )
      if (next.ranking.sessionId !== session || next.ranking.policy !== policy) {
        setExpired(true)
        setError('This selection has expired.')
        return
      }
      setFeed((current) => appendFeedPage(current, next, { session, cursor }))
      // The API can replay at most 50 items. Deeper cards resume from the page they were served on.
      if (Number(cursor) >= 40) {
        setPageCursors((current) => ({
          ...current,
          ...Object.fromEntries(next.items.map((event) => [event.id, { after: cursor, count: next.items.length }])),
        }))
      }
    } catch (cause) {
      const stale =
        cause instanceof ClientApiError && ['FEED_SESSION_NOT_FOUND', 'FEED_SESSION_EXPIRED'].includes(cause.code ?? '')
      setExpired(stale)
      setError(stale ? 'This selection has expired.' : 'Could not load more stories.')
    } finally {
      loading.current = false
    }
  }, [cursor, expired, policy, session])

  useLayoutEffect(() => {
    if (initialIndex > 0)
      track.current
        ?.querySelector(`[data-index="${initialIndex}"]`)
        ?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [initialIndex])

  useEffect(() => {
    if (activeHref && location.pathname + location.search !== activeHref)
      history.replaceState(history.state, '', activeHref)
  }, [activeHref])

  useEffect(() => {
    const root = track.current
    if (!root || !items.length) return
    const observer = new IntersectionObserver(
      (entries) => {
        const current = entries.find((entry) => entry.intersectionRatio >= 0.6)
        if (current) setActive(Number((current.target as HTMLElement).dataset.index))
      },
      { root, threshold: 0.6 },
    )
    for (const panel of root.querySelectorAll('[data-index]')) observer.observe(panel)
    return () => observer.disconnect()
  }, [items.length])

  useEffect(() => {
    if (items.length - active <= 3 && !error) void load()
  }, [active, error, items.length, load])

  const move = useCallback(
    (offset: number) => {
      const panel = track.current?.querySelector<HTMLElement>(`[data-index="${active + offset}"]`)
      if (!panel) return
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
      panel.scrollIntoView({ block: 'start', behavior: reduce ? 'instant' : 'smooth' })
    },
    [active],
  )

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (document.querySelector('dialog[open]') || document.fullscreenElement) return
      if (event.key === 'Escape') {
        location.assign(routes.view('home'))
        return
      }
      if (
        event.target instanceof HTMLElement &&
        ((event.target.matches('.immersive-reading') && event.target.scrollHeight > event.target.clientHeight) ||
          event.target.closest('video, input, textarea, select, .immersive-media'))
      )
        return
      if (!['ArrowDown', 'PageDown', 'ArrowUp', 'PageUp'].includes(event.key)) return
      event.preventDefault()
      move(['ArrowDown', 'PageDown'].includes(event.key) ? 1 : -1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [move])

  return (
    <main className="timeline-app immersive-feed" data-theme={theme} aria-labelledby="immersive-title">
      <header className="immersive-top">
        <a href={routes.view('home')} className="ui-button ui-button-ghost immersive-exit">
          <ArrowLeft size={16} aria-hidden="true" /> For you
        </a>
        <h1 id="immersive-title">Immersive</h1>
        {!!items.length && <span aria-live="polite">Story {active + 1}</span>}
      </header>
      <div className="immersive-track" ref={track}>
        {items.map((event, index) => (
          <ImmersiveCard
            key={event.id}
            event={event}
            index={index}
            active={index === active}
            upcoming={index === active + 1}
            compact={compact}
            canReact={canReact}
            backTo={positionHref(event.id)}
            explanation={ranked.explanations[event.id]}
            highlight={ranked.highlights[event.id]}
            onUpdated={(updated) => setFeed((current) => applyFeedEvent(current, updated))}
          />
        ))}
        {!items.length && (
          <section className="immersive-panel immersive-empty">
            <h2>No stories in this selection</h2>
            <a href={routes.view('latest')}>Browse Latest</a>
          </section>
        )}
      </div>
      <nav className="immersive-navigation" aria-label="Story navigation">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous story"
          disabled={active === 0}
          onClick={() => move(-1)}
        >
          <ArrowUp size={21} aria-hidden="true" />
        </Button>
      </nav>
      {(items.length > 0 || error) && (
        <div className="immersive-continuation">
          {nextPreview ? (
            <Button
              variant="ghost"
              className="immersive-next"
              onClick={() => move(1)}
              aria-labelledby="immersive-next-label immersive-next-title"
            >
              {nextThumbnail && (
                <Image
                  className="immersive-next-thumb"
                  src={`/api/timeline/assets/${nextThumbnail}`}
                  alt=""
                  width={44}
                  height={36}
                  unoptimized
                />
              )}
              <span>
                <small id="immersive-next-label">Next story</small>
                <strong id="immersive-next-title">{nextPreview.headline}</strong>
              </span>
              <ArrowDown size={18} aria-hidden="true" />
            </Button>
          ) : error ? (
            <div className="immersive-finished">
              <span role="alert">{error}</span>
              {expired ? (
                <a href={routes.feedScroll}>Refresh</a>
              ) : (
                <Button variant="ghost" size="sm" onClick={() => void load()}>
                  Retry
                </Button>
              )}
            </div>
          ) : cursor ? (
            <p className="immersive-finished" role="status">
              Loading more stories…
            </p>
          ) : (
            <div className="immersive-finished">
              <span>End of this selection</span>
              <a href={routes.feedScroll}>Refresh</a>
            </div>
          )}
        </div>
      )}
    </main>
  )
}

function ImmersiveCard({
  event,
  index,
  active,
  upcoming,
  compact,
  canReact,
  backTo,
  explanation,
  highlight,
  onUpdated,
}: {
  event: TimelineEvent
  index: number
  active: boolean
  upcoming: boolean
  compact: boolean
  canReact: boolean
  backTo: string
  explanation?: RankedFeed['explanations'][string]
  highlight?: TimelineEvent
  onUpdated: (event: TimelineEvent) => void
}) {
  const panel = useRef<HTMLElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { summary, textBlock, evidence, headline } = immersivePreview(event)
  const story = immersiveStoryHref(event.id, backTo)
  const reason = explanation?.reasons[0]
  const updateId = highlight?.id ?? reason?.eventId
  const updateLabel =
    reason?.code === 'ask_answer'
      ? 'Answer to your Ask'
      : reason?.code === 'direct_question'
        ? 'Question for you'
        : explanation?.continued
          ? 'New since you read'
          : reason?.code === 'subscribed' && !explanation?.seen
            ? 'New in a story you follow'
            : null
  const isVideo = evidence?.type === 'video'
  const kind = evidence?.type ?? 'text'
  const extraAssets =
    !compact && active
      ? event.content.filter(
          (block) =>
            (block.type === 'image' || block.type === 'artifact') &&
            (!evidence || !('assetId' in evidence) || block.assetId !== evidence.assetId),
        )
      : []
  const body = (textBlock?.text ?? summary).trim()
  const [first, ...rest] = body.split(/\n[ \t]*\n/)
  const hasDeck = Boolean(event.presentation?.summary || event.activity?.summary)
  const excerpt = first === headline || (hasDeck && first === summary) ? rest.join('\n\n') : body

  useEffect(() => {
    if (!active || !panel.current) return
    const motion = matchMedia('(prefers-reduced-motion: no-preference)')
    let dispose = () => {}
    let cancelled = false
    if (motion.matches) {
      void import('gsap')
        .then(({ gsap }) => {
          if (cancelled || !motion.matches || !panel.current) return
          const scope = gsap.context(() => {
            gsap.from('[data-immersive-media]', { opacity: 0.65, scale: 0.985, duration: 0.45, ease: 'power2.out' })
            gsap.from('[data-immersive-caption]', { opacity: 0.6, y: 12, duration: 0.35, ease: 'power2.out' })
          }, panel.current)
          dispose = () => scope.revert()
        })
        .catch(() => {})
    }
    motion.addEventListener('change', disposeMotion)
    function disposeMotion() {
      if (!motion.matches) dispose()
    }
    return () => {
      cancelled = true
      dispose()
      motion.removeEventListener('change', disposeMotion)
    }
  }, [active])

  async function signal(kind: 'like' | 'save') {
    setBusy(true)
    setError('')
    try {
      onUpdated(
        await clientApi<TimelineEvent>(`events/${event.id}/${kind}`, 'PUT', {
          active: kind === 'like' ? !event.liked : !event.saved,
        }),
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this story.')
    } finally {
      setBusy(false)
    }
  }

  const media = evidence && (
    <div className="immersive-media" data-immersive-media>
      {active || evidence.type === 'image' || (upcoming && isVideo) ? (
        compact ? (
          <ImmersiveEvidence block={evidence} active={active} story={story} />
        ) : evidence.type === 'video' ? (
          <VideoContent
            block={{ ...evidence, chapters: undefined, transcript: undefined }}
            immersive={active ? 'active' : 'upcoming'}
          />
        ) : evidence.type === 'table' ? (
          <EventTable block={evidence} rowLimit={previewTableRows} />
        ) : (
          <EventContent content={[evidence]} />
        )
      ) : null}
    </div>
  )
  const caption = (
    <header className="immersive-caption" data-immersive-caption>
      <div className="immersive-byline">
        <a className="immersive-author" href={routes.profile(event.actor.id)}>
          <PersonAvatar person={event.actor} />
          <ContributorName person={event.actor} />
        </a>
        {updateId &&
          updateLabel &&
          (updateId === event.id ? (
            <span className="immersive-update">{updateLabel}</span>
          ) : (
            <a className="immersive-update" href={immersiveStoryHref(updateId, backTo)}>
              {updateLabel} <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          ))}
      </div>
      <h2 id={`immersive-story-${index}`}>
        <a href={story}>{headline}</a>
      </h2>
      {(isVideo || hasDeck) && summary && summary !== headline && <p>{summary}</p>}
      {error && <p role="alert">{error}</p>}
    </header>
  )

  return (
    <article
      className="immersive-panel"
      data-index={index}
      data-kind={kind}
      data-compact={compact || undefined}
      ref={panel}
      aria-labelledby={`immersive-story-${index}`}
      inert={!active}
    >
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: readers must be able to scroll long cards by keyboard */}
      <section className="immersive-reading" aria-labelledby={`immersive-story-${index}`} tabIndex={0}>
        {!isVideo && caption}
        {media}
        {isVideo && caption}
        {extraAssets.length > 0 && (
          <ul className="immersive-asset-strip" aria-label="Attachments">
            {extraAssets.map((block, position) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: immutable ordered attachments
              <li key={position}>
                {block.type === 'image' ? (
                  <a href={`/api/timeline/assets/${block.assetId}`} target="_blank" rel="noopener noreferrer">
                    <Image
                      src={`/api/timeline/assets/${block.assetId}`}
                      alt={block.alt}
                      width={80}
                      height={48}
                      unoptimized
                    />
                  </a>
                ) : block.type === 'artifact' ? (
                  <a href={story}>
                    <FileText size={16} aria-hidden="true" />
                    <span>{block.title}</span>
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {active && excerpt && (
          <div className={compact ? 'immersive-excerpt' : 'immersive-excerpt event-markdown'}>
            {textBlock?.format === 'markdown' ? <MarkdownText text={excerpt} /> : <p>{excerpt}</p>}
          </div>
        )}
        <div className="immersive-actions">
          {canReact && (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label={event.liked ? 'Unlike story' : 'Like story'}
                aria-pressed={event.liked}
                disabled={busy}
                onClick={() => void signal('like')}
              >
                <Heart size={21} fill={event.liked ? 'currentColor' : 'none'} aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={event.saved ? 'Remove from Saved' : 'Save story'}
                aria-pressed={event.saved}
                disabled={busy}
                onClick={() => void signal('save')}
              >
                <Bookmark size={21} fill={event.saved ? 'currentColor' : 'none'} aria-hidden="true" />
              </Button>
            </>
          )}
          <a
            className="ui-button ui-button-ghost ui-button-icon"
            href={`${story}#replies-title`}
            aria-label="View replies"
          >
            <MessageCircle size={21} aria-hidden="true" />
          </a>
          <a className="ui-button ui-button-ghost immersive-open" href={story}>
            Read story
            <ArrowUpRight size={21} aria-hidden="true" />
          </a>
        </div>
      </section>
    </article>
  )
}
