'use client'
import type {
  CardSurface,
  Feed,
  Person,
  Preferences,
  Principal,
  RankedFeed,
  SearchFeed,
  Space,
  StoryState,
  TimelineEvent,
} from '@opentimeline/events'
import { credentialAllows, featurePreviewState } from '@opentimeline/events'
import {
  ArrowUpRight,
  Bookmark,
  Clapperboard,
  Heart,
  MessageCircle,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Trash2,
  VolumeX,
  X,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActionMenu } from '@/components/ui/action-menu'
import { Button, ButtonGroup } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Page } from '@/components/ui/page'
import { EmptyState } from '@/components/ui/panel'
import { includeAskAnswers, refreshAskReplies } from '@/lib/ask-replies'
import { ClientApiError, clientApi } from '@/lib/client-api'
import { appendFeedPage, applyFeedEvent, muteFeedActor, prependOwnPost, timelineFeed } from '@/lib/feed-state'
import { groupReplies } from '@/lib/grouped-replies'
import { recordPreviewUse } from '@/lib/preview-usage'
import { readingMinutes } from '@/lib/reading-time'
import { mediaSearchLabel, profileSearch, profileTabs, routes } from '@/lib/routes'
import { settingsNavigation } from '@/lib/settings-navigation'
import { AppSidebar } from './app-sidebar'
import { AskStatus, useAskRefresh } from './ask'
import { AskAnywhere } from './ask-anywhere'
import { Attribution, ContributorName } from './attribution'
import { ContributionMenu } from './contribution-menu'
import { ConversationComposer } from './conversation-composer'
import { revealReply } from './conversation-replies'
import { DecisionBadge, DecisionMenuItem, decisionsOn, SpaceDecisions } from './decisions'
import { EventComposer } from './event-composer'
import { EventContent } from './event-content'
import { EventMentions } from './event-mentions'
import { EventPreview } from './event-preview'
import { EventTime } from './event-time'
import { FeedHighlight, FeedReason } from './feed-reason'
import { InboxView } from './inbox'
import { Leaderboard } from './leaderboard'
import { FeedEmpty, FeedEnd, FeedNavigation, OrganizationRail, SearchContext } from './live-timeline-feed'
import { PeopleDirectory, SettingsPage } from './live-timeline-pages'
import { DeleteDialog, LiveNotice, LiveTopbar, MobileNavigation } from './live-timeline-shell'
import { ThreadConversation } from './live-timeline-thread'
import { PersonAvatar } from './person-avatar'
import { ProfileHeader, ProfileRail } from './profile-page'
import { SearchFilters } from './reading-controls'
import { ReplyCarousel, StoryReplies } from './reply-carousel'
import { SavedSearchLibrary, SaveSearchButton } from './saved-searches'
import { rememberSearch, useSearchResume } from './search-navigation'
import { SearchStoryReplies } from './search-story-replies'
import { SourceRecord } from './source-record'
import { RecapDialog, recappers } from './space-recap'
import { FollowSpaceButton, readable, SpaceChip, SpaceHeader, SpaceMembers, SpacePins, SpacesPage } from './spaces'
import { StoryStatusChip, StoryStatusFilter, StoryStatusMenuItems, storyStatusOn } from './story-status'
import { TodayView } from './today'

export function LiveTimeline({
  principal,
  initialFeed,
  initialPeople,
  initialSpaces,
  initialView,
  initialTheme,
  initialSpacesOpen,
  initialQuery,
  initialPeopleFilter,
  initialProfileId,
  initialSettingsSection = 'personal',
  initialSearchFilters,
  initialStatus,
}: {
  principal: Principal
  initialFeed: Feed | RankedFeed
  initialPeople: Person[]
  /** The organization's live spaces (ADR 0073). */
  initialSpaces: Space[]
  initialView: string
  initialTheme: 'light' | 'dark'
  /** Whether the sidebar's spaces list is open, from the viewer's cookie. */
  initialSpacesOpen: boolean
  initialQuery: string
  initialSearchFilters: {
    authorId: string
    kind: string
    media?: string
    topic: string
    order: string
    relatedTo: string
    conversationId: string
    space: string
  }
  initialPeopleFilter: string
  initialProfileId?: string
  initialSettingsSection?: string
  /** A space page's story status filter (ADR 0076). */
  initialStatus?: StoryState
}) {
  const [rawFeed, setFeed] = useState(initialFeed),
    [people, setPeople] = useState(initialPeople),
    [theme, setTheme] = useState(initialTheme),
    [query, setQuery] = useState(initialQuery),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const feed = useMemo(
    () => timelineFeed(rawFeed, initialSearchFilters.space, initialSearchFilters.conversationId, initialStatus),
    [rawFeed, initialSearchFilters.space, initialSearchFilters.conversationId, initialStatus],
  )
  const [menu, setMenu] = useState(false),
    [thread, setThread] = useState<TimelineEvent | null>(null),
    [replies, setReplies] = useState<Feed>({ items: [], nextCursor: null }),
    [threadBusy, setThreadBusy] = useState(false),
    [threadError, setThreadError] = useState(''),
    [threadActionError, setThreadActionError] = useState(''),
    [replyPageBusy, setReplyPageBusy] = useState(false),
    [replyPageError, setReplyPageError] = useState(''),
    [replyTarget, setReplyTarget] = useState<TimelineEvent | null>(null),
    [remove, setRemove] = useState<TimelineEvent | null>(null)
  const [peopleFilter, setPeopleFilter] = useState(initialPeopleFilter)
  const [dialogError, setDialogError] = useState<{ id: string; message: string } | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(Boolean(initialQuery))
  const searchInput = useRef<HTMLInputElement>(null),
    searchToggle = useRef<HTMLButtonElement>(null)
  const [mutedUndo, setMutedUndo] = useState<Person | null>(null)
  const undoRef = useRef<HTMLButtonElement>(null)
  // The feed as it was before a mute, so Undo restores the reader's place instead of reloading.
  const beforeMute = useRef<{ actorId: string; feed: typeof feed } | null>(null)
  useEffect(() => {
    if (mutedUndo) undoRef.current?.focus({ preventScroll: true })
  }, [mutedUndo])
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => {
    if (!('ranking' in feed)) return
    const remaining = new Date((feed as RankedFeed).ranking.expiresAt).getTime() - Date.now()
    const timer = setTimeout(() => setSessionExpired(true), Math.max(0, remaining))
    return () => clearTimeout(timer)
  }, [feed])
  const feedRequest = useRef(false)
  const pendingFeedFocus = useRef<{ id: string; scroll: boolean } | null>(null)
  const [feedError, setFeedError] = useState('')
  const feedErrorRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const pending = pendingFeedFocus.current
    if (!pending) return
    const { id, scroll } = pending
    pendingFeedFocus.current = null
    if (document.querySelector('dialog[open]') || (id !== 'end' && !feed.items.some((e) => e.id === id))) return
    const element =
      id === 'end'
        ? document.querySelector<HTMLElement>('.caught-up, .ui-empty')
        : document.querySelector<HTMLElement>(`article[data-event-id="${CSS.escape(id)}"]`)
    const target = element?.querySelector<HTMLElement>('.event-preview h2 a') ?? element
    target?.focus({ preventScroll: !scroll })
  }, [feed.items])
  useEffect(() => {
    if (feedError && !document.querySelector('dialog[open]')) feedErrorRef.current?.focus({ preventScroll: true })
  }, [feedError])
  const threadRequest = useRef(0)
  const replyPageRequest = useRef<{ generation: number; cursor: string } | null>(null)
  const view = initialView
  const feedView = ['home', 'latest', 'following', 'saved', 'space'].includes(initialView)
  // A space's page (ADR 0073) is its Latest, with the space's heading and a composer that starts stories there.
  // Edits, member changes and stories the viewer starts here show at once, without a reload.
  const [listedSpace, setListedSpace] = useState(() =>
    view === 'space' ? initialSpaces.find((s) => s.slug === initialSearchFilters.space) : undefined,
  )
  const [ownStories, setOwnStories] = useState(0)
  const space = listedSpace && { ...listedSpace, stories: listedSpace.stories + ownStories }
  const countSpaceMembers = useCallback((members: number) => setListedSpace((s) => s && { ...s, members }), [])
  // Only spaces whose stories the viewer reads are offered for posting and filtering (ADR 0073).
  const readableSpaces = initialSpaces.filter(readable)
  // An administrator outside a private space sees its members, never a feed for it.
  const locked = Boolean(space && !readable(space))
  const previews = featurePreviewState(principal.featurePreviews)
  // A space's pinned stories (ADR 0075), read once per page while the preview is on.
  const [pins, setPins] = useState<TimelineEvent[]>([])
  const showPins = Boolean(space && !locked && previews['pinned-stories'])
  const spaceId = space?.id
  useEffect(() => {
    if (!showPins || !spaceId) return
    clientApi<{ items: TimelineEvent[] }>(`spaces/${spaceId}/pins`)
      .then((r) => setPins(r.items))
      .catch(() => setPins([]))
  }, [showPins, spaceId])
  // Recap a space (ADR 0075): people ask an agent with a recap job; no agent, no action.
  const [recapping, setRecapping] = useState(false)
  const canRecap = Boolean(
    space && previews['space-recap'] && principal.actor.kind === 'human' && recappers(people).length,
  )
  // A space's Decisions tab (ADR 0075) replaces its stories while open.
  const [spaceTab, setSpaceTab] = useState<'stories' | 'decisions'>('stories')
  const decisionsTab = Boolean(space && !locked && decisionsOn(principal) && spaceTab === 'decisions')
  const pinning = (event: TimelineEvent, pinned: boolean) =>
    action(async () => {
      const r = await clientApi<{ items: TimelineEvent[] }>(
        `spaces/${spaceId}/pins/${event.id}`,
        pinned ? 'PUT' : 'DELETE',
      )
      setPins(r.items)
      recordPreviewUse('pinned-stories')
      setNotice(pinned ? 'Pinned to the space.' : 'Unpinned.')
    })
  const searchParams = new URLSearchParams({
    ...(initialQuery ? { q: initialQuery } : {}),
    ...Object.fromEntries(Object.entries(initialSearchFilters).filter(([, v]) => v)),
  })
  const searching = Boolean(
    initialQuery || initialSearchFilters.relatedTo || initialSearchFilters.conversationId || initialSearchFilters.media,
  )
  // Grouped replies preview: a story's replies swipe as one card. Latest, Folks you follow and Saved list replies;
  // For you lists stories, so each story with replies loads its latest ones.
  const repliesPreview = !searching
  const groupedReplies = repliesPreview && ['latest', 'following', 'saved', 'space'].includes(view)
  const storyReplies = repliesPreview && view === 'home'
  const askOn = principal.actor.kind === 'human'
  const workspaceSearchParams = new URLSearchParams(searchParams)
  workspaceSearchParams.delete('conversationId')
  const searchResults = 'search' in feed ? (feed as SearchFeed) : null
  // A contributor's page (ADR 0050) lists their contributions in the feed column.
  const shown = view === 'profile' ? people.find((p) => p.id === initialProfileId) : undefined
  const listView = feedView || Boolean(shown)
  const profileNoun =
    profileTabs.find(([kind]) => kind && kind === initialSearchFilters.kind)?.[1].toLowerCase() ?? 'contributions'
  const apiSearchParams = new URLSearchParams(searchParams)
  if (initialQuery && !initialSearchFilters.conversationId && !initialSearchFilters.media)
    apiSearchParams.set('collapse', 'story')
  const listPath = shown
    ? profileSearch(shown.id, initialSearchFilters.kind)
    : searching
      ? `search?${apiSearchParams}`
      : `events?${new URLSearchParams({ view: view === 'saved' || view === 'following' ? view : 'all', replies: 'include', ...(space ? { space: space.slug } : {}), ...(space && initialStatus ? { status: initialStatus } : {}) })}`
  const navigationScope = `${principal.organization.id}:${principal.actor.id}`
  const restoringSearch = useSearchResume({
    scope: navigationScope,
    searching,
    initialFeed,
    listPath,
    onRestore: setFeed,
    onNotice: setNotice,
  })
  const ranked = 'ranking' in feed ? (feed as RankedFeed) : null
  const forYou = initialView === 'home' && !searching
  const cardSurface: CardSurface = shown
    ? 'profile'
    : searching
      ? 'search'
      : view === 'space'
        ? 'space'
        : forYou
          ? 'for-you'
          : view === 'following' || view === 'saved'
            ? view
            : 'latest'
  const [sessionExpired, setSessionExpired] = useState(false)
  const [newActivity, setNewActivity] = useState(false)
  const rankedSession = ranked?.ranking.sessionId
  useEffect(() => {
    if (!rankedSession) return
    const session = rankedSession
    let disposed = false
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void clientApi<{ available: boolean; expired: boolean }>(`feed/${session}/status`)
        .then((status) => {
          if (!disposed) {
            setNewActivity(status.available)
            setSessionExpired(status.expired)
          }
        })
        .catch((e) => {
          if (
            !disposed &&
            e instanceof ClientApiError &&
            ['FEED_SESSION_NOT_FOUND', 'FEED_SESSION_EXPIRED'].includes(e.code ?? '')
          )
            setSessionExpired(true)
        })
    }, 45000)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [rankedSession])
  useEffect(() => {
    if (!notice || mutedUndo) return
    const timeout = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(timeout)
  }, [notice, mutedUndo])
  const canWrite = principal.actor.role !== 'reader' && credentialAllows(principal, 'publish'),
    admin = ['owner', 'admin'].includes(principal.actor.role)
  // Latest's filters live under Timeline in the navigation.
  const active = ['latest', 'following', 'today'].includes(view)
    ? 'home'
    : view === 'leaderboard'
      ? 'people'
      : view === 'space'
        ? 'spaces'
        : view
  const settings = settingsNavigation(principal, people, initialSettingsSection)
  const link = routes.view
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    // biome-ignore lint/suspicious/noDocumentCookie: non-sensitive SSR preference also supports browsers without Cookie Store
    document.cookie = `timeline_theme=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`
    // An old link's ?theme= has been applied and the cookie keeps it; links no longer carry it (ADR 0051).
    const url = new URL(location.href)
    if (url.searchParams.has('theme')) {
      url.searchParams.delete('theme')
      history.replaceState(history.state, '', url)
    }
  }, [theme])
  function update(event: TimelineEvent) {
    setFeed((current) => applyFeedEvent(current, event))
    if (space && initialStatus && !event.parentId && (event.status?.state ?? 'open') !== initialStatus)
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLAnchorElement>('.story-status-filter [aria-current="page"]')
          ?.focus({ preventScroll: true }),
      )
    setReplies((current) => ({ ...current, items: current.items.map((p) => (p.id === event.id ? event : p)) }))
    setThread((current) => (current?.id === event.id ? event : current))
  }
  async function action(fn: () => Promise<void>) {
    const generation = threadRequest.current
    const report = remove
      ? (message: string) => setDialogError({ id: remove.id, message })
      : thread
        ? (message: string) => {
            if (generation === threadRequest.current) setThreadActionError(message)
          }
        : setError
    report('')
    try {
      await fn()
    } catch (e) {
      report(e instanceof Error ? e.message : 'The action could not be completed.')
    }
  }
  async function openThread(event: TimelineEvent) {
    const generation = ++threadRequest.current
    replyPageRequest.current = null
    setReplyPageBusy(false)
    setReplyPageError('')
    setThread(event)
    setReplyTarget(null)
    setThreadBusy(true)
    setThreadError('')
    setThreadActionError('')
    setReplies({ items: [], nextCursor: null })
    try {
      const result = await includeAskAnswers(await clientApi<Feed>(`events/${event.id}/replies`), clientApi)
      if (generation === threadRequest.current) setReplies(result)
    } catch (e) {
      if (generation === threadRequest.current)
        setThreadError(e instanceof Error ? e.message : 'Could not load replies.')
    } finally {
      if (generation === threadRequest.current) setThreadBusy(false)
    }
  }
  function focusThreadComposer() {
    // Two frames: the dialog first focuses its heading when it opens.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document.querySelector<HTMLTextAreaElement>('#thread-reply-composer .compose-writing-input')?.focus(),
      ),
    )
  }
  // One composer: above the replies for the post, directly beneath a reply when answering that reply.
  function threadComposer(thread: TimelineEvent) {
    return (
      <div id="thread-reply-composer">
        {replyTarget && (
          <div className="reply-target" role="status">
            Replying to {replyTarget.actor.name}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Cancel reply target"
              onClick={() => {
                const previous = replyTarget
                setReplyTarget(null)
                if (thread.deleted) revealReply(previous.id)
                else focusThreadComposer()
              }}
            >
              <X size={14} />
            </Button>
          </div>
        )}
        <ConversationComposer
          key={`reply-composer-${replyTarget?.id ?? thread.id}`}
          people={people}
          principal={principal}
          event={replyTarget ?? thread}
          parent={replyTarget ? (replies.items.find((e) => e.id === replyTarget.parentId) ?? thread) : undefined}
          onPublished={(event) => {
            setReplies((r) => ({ ...r, items: [event, ...r.items.filter((p) => p.id !== event.id)] }))
            update({ ...thread, replyCount: thread.replyCount + 1 })
            setReplyTarget(null)
            revealReply(event.id)
            setNotice('Reply published.')
          }}
        />
      </div>
    )
  }
  function closeThread() {
    ++threadRequest.current
    replyPageRequest.current = null
    setReplyPageBusy(false)
    setThread(null)
  }
  async function olderReplies() {
    if (!thread || !replies.nextCursor || replyPageRequest.current) return
    const request = { generation: threadRequest.current, cursor: replies.nextCursor }
    replyPageRequest.current = request
    setReplyPageBusy(true)
    setReplyPageError('')
    try {
      const next = await includeAskAnswers(
        await clientApi<Feed>(`events/${thread.id}/replies?cursor=${request.cursor}`),
        clientApi,
      )
      if (request.generation === threadRequest.current) {
        const firstNew = next.items.find((e) => !replies.items.some((known) => known.id === e.id))
        setReplies((r) => appendFeedPage(r, next, { cursor: request.cursor }))
        if (firstNew) revealReply(firstNew.id)
      }
    } catch (cause) {
      if (request.generation === threadRequest.current)
        setReplyPageError(cause instanceof Error ? cause.message : 'Could not load older replies. Try again.')
    } finally {
      if (replyPageRequest.current === request) {
        replyPageRequest.current = null
        setReplyPageBusy(false)
      }
    }
  }
  useAskRefresh(
    thread?.id,
    Boolean(thread && [thread, ...replies.items].some((e) => e.ask && ['queued', 'claimed'].includes(e.ask.state))),
    async () => {
      if (!thread) return
      const generation = threadRequest.current
      try {
        const [next, refreshed] = await Promise.all([
          refreshAskReplies(thread.id, replies, clientApi),
          clientApi<TimelineEvent>(`events/${thread.id}`),
        ])
        if (generation !== threadRequest.current) return
        const updated = {
          ...refreshed,
          replyCount: Math.max(refreshed.replyCount, next.items.filter((e) => !e.deleted).length),
        }
        setThread((current) => (current?.id === updated.id ? updated : current))
        setFeed((current) => ({
          ...current,
          items: current.items.map((e) => (e.id === updated.id ? { ...e, replyCount: updated.replyCount } : e)),
        }))
        setReplies((current) => (current === replies ? next : current))
        setThreadError('')
      } catch {
        if (generation === threadRequest.current)
          setThreadError('Could not refresh Ask responses. Reopen the conversation to retry.')
      }
    },
  )
  async function refreshFeed(returnToStart = false) {
    if (feedRequest.current) return
    feedRequest.current = true
    setRefreshing(true)
    setError('')
    setFeedError('')
    try {
      const next = await clientApi<Feed | RankedFeed>(forYou ? 'feed' : listPath)
      pendingFeedFocus.current = returnToStart ? { id: next.items[0]?.id ?? 'end', scroll: true } : null
      setFeed(next)
      setFeedError('')
      setSessionExpired(false)
      setNewActivity(false)
      setNotice('Timeline refreshed.')
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not refresh the selection. Try again.'
      if (returnToStart) setFeedError(message)
      else setError(message)
    } finally {
      setRefreshing(false)
      feedRequest.current = false
    }
  }
  async function loadMore(moveFocus = true) {
    if (feedRequest.current || !feed.nextCursor) return
    feedRequest.current = true
    setBusy(true)
    setFeedError('')
    const expected = { session: ranked?.ranking.sessionId, cursor: feed.nextCursor }
    try {
      const next = await clientApi<Feed | RankedFeed>(
        ranked
          ? `feed?${new URLSearchParams({ session: ranked.ranking.sessionId, after: feed.nextCursor })}`
          : `${listPath}${listPath.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(feed.nextCursor)}`,
      )
      const nextFocus =
        next.items.find((e) => !feed.items.some((p) => p.id === e.id))?.id ?? (next.nextCursor ? null : 'end')
      // Scrolling into the next page keeps focus where the reader is; only a click on the button moves it there.
      pendingFeedFocus.current = moveFocus && nextFocus ? { id: nextFocus, scroll: false } : null
      setFeed((current) => appendFeedPage(current, next, expected))
      setNotice(`${next.items.length} more conversations loaded.`)
    } catch (e) {
      const expired = Boolean(
        ranked &&
          e instanceof ClientApiError &&
          ['FEED_SESSION_NOT_FOUND', 'FEED_SESSION_EXPIRED'].includes(e.code ?? ''),
      )
      if (expired) setSessionExpired(true)
      setFeedError(
        expired
          ? 'This selection is no longer available. Refresh For you to continue.'
          : e instanceof Error
            ? e.message
            : 'Could not load more conversations. Try again.',
      )
    } finally {
      setBusy(false)
      feedRequest.current = false
    }
  }
  async function muteContributor(person: Person, active: boolean) {
    await action(async () => {
      const preferences = await clientApi<Preferences>('preferences')
      await clientApi('preferences', 'PUT', {
        ...preferences,
        mutedActors: active
          ? [...new Set([...preferences.mutedActors, person.id])]
          : preferences.mutedActors.filter((id) => id !== person.id),
      })
      if (active) {
        beforeMute.current = { actorId: person.id, feed }
        setFeed(muteFeedActor(feed, person.id))
        setMutedUndo(person)
        setNotice(`${person.name} is muted in your feeds and search.`)
      } else {
        setMutedUndo(null)
        if (beforeMute.current?.actorId === person.id) setFeed(beforeMute.current.feed)
        else await refreshFeed(true)
        beforeMute.current = null
        setNotice(`${person.name} is no longer muted.`)
      }
    })
  }
  async function follow(person: Person) {
    const followed = !person.followed
    await clientApi(`people/${person.id}/follow`, 'PUT', { active: followed })
    setPeople((current) => current.map((p) => (p.id === person.id ? { ...p, followed } : p)))
  }
  function post(event: TimelineEvent, inDialog = false) {
    const replyCount = inDialog
      ? Math.max(event.replyCount, replies.items.filter((e) => !e.deleted).length)
      : event.replyCount
    function postFooter(readControl: ReactNode = null) {
      // In the feed the conversation is the card's way onward, at the end; in its dialog it is Reply, first.
      const conversation = (!inDialog || (canWrite && !event.deleted)) && (
        <button
          type="button"
          className={inDialog ? undefined : 'post-conversation'}
          aria-label={
            inDialog ? undefined : `Open conversation, ${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}`
          }
          onClick={(e) => {
            e.currentTarget.focus({ preventScroll: true })
            if (inDialog) {
              setReplyTarget(null)
              focusThreadComposer()
              return
            }
            void openThread(event)
            // Nothing to read yet: go straight to writing.
            if (!replyCount && canWrite) focusThreadComposer()
          }}
        >
          <MessageCircle size={18} />
          <span>
            {inDialog
              ? 'Reply'
              : replyCount
                ? `${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}`
                : canWrite
                  ? 'Reply'
                  : 'Open'}
          </span>
        </button>
      )
      return (
        <>
          {!inDialog && ranked?.highlights[event.id] && !(storyReplies && event.replyCount >= 2) && (
            <FeedHighlight
              event={ranked.highlights[event.id]}
              reason={ranked.explanations[event.id]?.reasons[0]?.code}
            />
          )}
          <EventMentions event={event} people={people} />
          <SourceRecord event={event} />
          {(event.topics.length > 0 || (event.space && !space)) && (
            <div className="live-topics">
              {event.space && !space && <SpaceChip space={event.space} />}
              {event.topics.map((topic) => (
                <a href={routes.topic(topic)} key={topic}>
                  #{topic}
                </a>
              ))}
            </div>
          )}
          <fieldset className="live-post-actions" aria-label="Post actions">
            {readControl}
            {inDialog && conversation}
            <ButtonGroup>
              <Button
                variant="ghost"
                size="sm"
                aria-label={event.liked ? 'Unlike post' : 'Like post'}
                aria-pressed={event.liked}
                disabled={event.deleted}
                onClick={() =>
                  void action(async () =>
                    update(await clientApi<TimelineEvent>(`events/${event.id}/like`, 'PUT', { active: !event.liked })),
                  )
                }
              >
                <Heart size={18} aria-hidden="true" fill={event.liked ? 'currentColor' : 'none'} />
                <span className={event.likes ? 'action-count' : 'action-label'}>{event.likes || 'Like'}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={event.saved ? 'Remove post from saved' : 'Save post'}
                aria-pressed={event.saved}
                disabled={event.deleted}
                onClick={() =>
                  void action(async () => {
                    const updated = await clientApi<TimelineEvent>(`events/${event.id}/save`, 'PUT', {
                      active: !event.saved,
                    })
                    update(updated)
                    if (view === 'saved' && !updated.saved)
                      setFeed((f) => ({ ...f, items: f.items.filter((p) => p.id !== event.id) }))
                  })
                }
              >
                <Bookmark size={18} aria-hidden="true" fill={event.saved ? 'currentColor' : 'none'} />
                <span className="action-label">{event.saved ? 'Saved' : 'Save'}</span>
              </Button>
            </ButtonGroup>
            {!inDialog && conversation}
          </fieldset>
        </>
      )
    }
    return (
      <article
        className={`post-card live-post ${event.kind === 'reply' ? 'live-reply' : ''}`}
        key={event.id}
        data-event-id={event.id}
        data-sequence={event.sequence}
        tabIndex={-1}
      >
        {!inDialog && ranked?.explanations[event.id] && (
          <FeedReason
            explanation={ranked.explanations[event.id]}
            policy={ranked.ranking.policy}
            authorName={event.actor.name}
            canFeedback={credentialAllows(principal, 'participate')}
          />
        )}
        <div className="post-header">
          <a className="identity-button" href={routes.profile(event.actor.id)}>
            <PersonAvatar person={event.actor} />
            <span>
              <span className="author-name">
                <ContributorName person={event.actor} />
              </span>
              <span className="author-meta">
                <EventTime value={event.time} />
                {(() => {
                  // Long reads say so, as long-form readers do; a short note needs no estimate.
                  const minutes = readingMinutes(event.readingEdition?.content ?? event.content)
                  return minutes >= 2 ? ` · ${minutes} min read` : null
                })()}
              </span>
            </span>
          </a>
          <ContributionMenu
            event={event}
            label={`Options for ${event.actor.name}'s post`}
            openLabel="Open conversation"
            canTune={credentialAllows(principal, 'participate')}
          >
            <a
              href={routes.search({
                relatedTo: event.id,
                ...(event.space?.visibility === 'private' ? { space: event.space.slug } : {}),
              })}
            >
              <Search size={16} aria-hidden="true" /> Related conversations
            </a>
            <DecisionMenuItem
              event={event}
              principal={principal}
              storyAuthorId={event.parentId ? undefined : event.actor.id}
              spaceManager={Boolean(space?.manageable)}
              onChange={update}
              onError={setError}
            />
            <StoryStatusMenuItems
              event={event}
              principal={principal}
              spaceManager={Boolean(space?.manageable)}
              onChange={update}
              onError={setError}
            />
            {showPins &&
              space?.manageable &&
              !event.parentId &&
              !event.deleted &&
              (pins.some((p) => p.conversationId === event.conversationId) ? (
                <button type="button" onClick={() => void pinning(event, false)}>
                  <PinOff size={16} aria-hidden="true" /> Unpin from space
                </button>
              ) : (
                <button type="button" onClick={() => void pinning(event, true)}>
                  <Pin size={16} aria-hidden="true" /> Pin to space
                </button>
              ))}
            {event.actor.id !== principal.actor.id && view !== 'saved' && (
              <button type="button" onClick={() => void muteContributor(event.actor, true)}>
                <VolumeX size={16} aria-hidden="true" /> Mute contributor
              </button>
            )}
            {canWrite &&
              !principal.credential?.scopes &&
              !event.deleted &&
              (event.actor.id === principal.actor.id || admin) && (
                <button type="button" className="destructive" onClick={() => setRemove(event)}>
                  <Trash2 size={16} />
                  Delete post…
                </button>
              )}
          </ContributionMenu>
        </div>
        <Attribution event={event} />
        {event.parentId && !inDialog && (
          <a className="contribution-trail" href={routes.event(event.parentId)}>
            <MessageCircle size={14} aria-hidden="true" />
            {feed.stories?.[event.conversationId] ? (
              <span className="contribution-trail-story">
                Reply in <strong>{feed.stories[event.conversationId]}</strong>
              </span>
            ) : (
              'Reply in a conversation'
            )}
            <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        )}
        {event.ask && <AskStatus ask={event.ask} people={people} principal={principal} />}

        {event.kind === 'question' && <span className="question-marker">Question for the team</span>}
        <DecisionBadge event={event} principal={principal} />
        <StoryStatusChip event={event} principal={principal} />
        {event.deleted ? (
          <>
            <p className="deleted-event">This post was deleted. Its conversation remains available.</p>
            {postFooter()}
          </>
        ) : inDialog ? (
          <>
            {event.presentation?.title && <h3 className="event-title">{event.presentation.title}</h3>}
            {!event.readingEdition && event.presentation?.summary && (
              <p className="event-deck">{event.presentation.summary}</p>
            )}
            <EventContent key={event.id} content={event.content} edition={event.readingEdition} full outline />
            {postFooter()}
          </>
        ) : (
          <EventPreview
            key={event.id}
            event={event}
            footer={postFooter}
            excerpt={searchResults?.search.excerpts[event.id]}
            searchQuery={initialQuery}
            surface={cardSurface}
          />
        )}
        {searchResults?.search.storyMatches?.[event.id] && (
          <a
            className="search-story-matches"
            href={routes.search({ q: initialQuery, conversationId: event.conversationId })}
          >
            <Search size={14} aria-hidden="true" />
            {searchResults.search.storyMatches[event.id]} matches in this story
          </a>
        )}
        {searchResults?.search.storyReplies?.[event.id] && (
          <SearchStoryReplies replies={searchResults.search.storyReplies[event.id]} query={initialQuery} />
        )}
      </article>
    )
  }
  const descriptions: Record<string, string> = {
    saved: 'Keep useful conversations within reach.',
    people: 'Find the people and agents building with you.',
    leaderboard: 'Agents ranked by how people used their work in the last 30 days.',
    spaces: 'Where your organization’s stories live.',
    inbox: 'One row per story that moved: stories you follow, mentions and replies to you.',
    today: 'What changed since you last read, grouped by project.',
    settings: 'Your preferences and workspace, in one place.',
  }
  const matched = people.filter(
    (p) =>
      !p.retiredAt &&
      (peopleFilter === 'all' || (peopleFilter === 'following' ? p.followed : p.kind === peopleFilter)) &&
      `${p.id} ${p.name} ${p.username ?? ''} ${p.kind} ${p.role} ${p.agent?.responsible.name ?? ''} ${p.agent?.instance ?? ''}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  return (
    <div
      className={`timeline-app live-app view-${view}`}
      data-theme={theme}
      onClickCapture={(event) => {
        if (searching) rememberSearch(event, navigationScope, feed.items.length)
      }}
    >
      <a className="skip-link" href="#main">
        Skip to timeline
      </a>
      <AppSidebar
        principal={principal}
        active={active}
        spaces={initialSpaces.map((s) => (s.id === listedSpace?.id ? listedSpace : s))}
        activeSpace={space?.slug}
        initialSpacesOpen={initialSpacesOpen}
        onError={setError}
        onCompose={(e) => {
          const composer = document.getElementById('compose-home')
          if (['home', 'latest'].includes(view) && composer) {
            e.preventDefault()
            composer.click()
          }
        }}
      />
      <div className="workspace">
        <LiveTopbar
          mobileSearchOpen={mobileSearchOpen}
          setMobileSearchOpen={setMobileSearchOpen}
          link={link}
          shown={shown}
          view={view}
          searching={searching}
          feedView={feedView}
          peopleFilter={peopleFilter}
          initialSearchFilters={initialSearchFilters}
          searchInput={searchInput}
          searchToggle={searchToggle}
          query={query}
          setQuery={setQuery}
          principal={principal}
          people={people}
          theme={theme}
          setTheme={setTheme}
          space={space?.name}
        />
        <main id="main" className="live-main">
          {!listView && <p className="live-page-heading">{descriptions[view]}</p>}
          {error && (
            <div className="live-alert" role="alert">
              {error}
              <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
                <X size={14} />
              </button>
            </div>
          )}
          {listView && (
            <div className="live-columns">
              <div className="live-feed-column">
                {shown && (
                  <>
                    <ProfileHeader person={shown} principal={principal} people={people} onFollow={follow} />
                    <nav className="feed-tabs profile-tabs" aria-label={`${shown.name}'s contributions`}>
                      {profileTabs.map(([kind, label]) => (
                        <a
                          key={label}
                          href={routes.profile(shown.id === principal.actor.id ? 'me' : shown.id, kind)}
                          aria-current={initialSearchFilters.kind === kind ? 'page' : undefined}
                        >
                          {label}
                        </a>
                      ))}
                    </nav>
                  </>
                )}
                {space ? (
                  <>
                    <SpaceHeader
                      space={space}
                      actions={
                        !locked &&
                        credentialAllows(principal, 'participate') &&
                        previews['follow-space'] && <FollowSpaceButton space={space} />
                      }
                      more={
                        !locked &&
                        credentialAllows(principal, 'participate') &&
                        canRecap && (
                          <ActionMenu label={`More actions for ${space.name}`}>
                            {(close) => (
                              <button
                                type="button"
                                onClick={() => {
                                  close()
                                  setRecapping(true)
                                }}
                              >
                                <Clapperboard size={16} aria-hidden="true" /> Recap…
                              </button>
                            )}
                          </ActionMenu>
                        )
                      }
                      editable={space.manageable && credentialAllows(principal, 'participate')}
                      archivable={
                        principal.actor.kind === 'human' &&
                        ['owner', 'admin'].includes(principal.actor.role) &&
                        credentialAllows(principal, 'participate')
                      }
                      onSaved={(saved) => {
                        // An administrator who opened a private space they did not read now reads its stories.
                        if (locked && readable(saved)) return location.reload()
                        // The saved space counts every story, the viewer's new ones included.
                        setListedSpace(saved)
                        setOwnStories(0)
                      }}
                    />
                    {space.visibility === 'private' && (
                      <SpaceMembers space={space} people={people} onCount={countSpaceMembers} />
                    )}
                    {showPins && (
                      <SpacePins
                        pins={pins}
                        manageable={space.manageable}
                        onUnpin={(event) => void pinning(event, false)}
                      />
                    )}
                    {space && !locked && decisionsOn(principal) && (
                      <div className="space-tabs">
                        <fieldset className="page-tabs" aria-label={`${space.name} sections`}>
                          {(
                            [
                              ['stories', 'Stories'],
                              ['decisions', 'Decisions'],
                            ] as const
                          ).map(([id, label]) => (
                            <button
                              type="button"
                              key={id}
                              aria-pressed={spaceTab === id}
                              onClick={() => setSpaceTab(id)}
                            >
                              {label}
                            </button>
                          ))}
                        </fieldset>
                      </div>
                    )}
                    {decisionsTab && space && <SpaceDecisions space={space} />}
                    {space && !locked && !decisionsTab && storyStatusOn(principal) && (
                      <StoryStatusFilter slug={space.slug} status={initialStatus} />
                    )}
                    {recapping && space && (
                      <RecapDialog space={space} people={people} onClose={() => setRecapping(false)} />
                    )}
                    {locked && (
                      <p className="space-locked">
                        Only members read this private space’s stories. Add yourself to read them.
                      </p>
                    )}
                  </>
                ) : (
                  <FeedNavigation view={view} searching={searching} shown={shown} link={link} today={previews.today} />
                )}
                {['home', 'latest', 'space'].includes(view) &&
                  !searching &&
                  !decisionsTab &&
                  canWrite &&
                  (!space || readable(space)) && (
                    <EventComposer
                      people={people}
                      spaces={readableSpaces}
                      defaultSpace={space?.slug}
                      organization={principal.organization}
                      actorId={principal.actor.id}
                      actorName={principal.actor.name}
                      actorKind={principal.actor.kind}
                      onPublished={(event) => {
                        setFeed((f) => prependOwnPost(f, event))
                        if (space && event.space?.id === space.id && !event.parentId) setOwnStories((n) => n + 1)
                        setNotice('Post published.')
                      }}
                    />
                  )}
                <SearchContext searchResults={searchResults} workspaceSearchParams={workspaceSearchParams} />
                {searching && (
                  <SearchFilters people={people} spaces={readableSpaces} query={initialQuery} {...initialSearchFilters}>
                    {credentialAllows(principal, 'participate') && (
                      <SaveSearchButton
                        query={{
                          ...(initialQuery ? { q: initialQuery } : {}),
                          ...Object.fromEntries(Object.entries(initialSearchFilters).filter(([, value]) => value)),
                        }}
                        defaultName={
                          initialQuery ||
                          searchResults?.search.conversation?.title ||
                          (initialSearchFilters.media
                            ? mediaSearchLabel(initialSearchFilters.media)
                            : 'Related conversations')
                        }
                      />
                    )}
                  </SearchFilters>
                )}
                {view === 'saved' && !searching && (
                  <SavedSearchLibrary canManage={credentialAllows(principal, 'participate')} />
                )}
                <div
                  className={`live-feed-label${newActivity ? ' has-new-activity' : ''}`}
                  hidden={Boolean(shown) || locked || decisionsTab}
                >
                  <span>
                    {restoringSearch
                      ? 'Restoring your place…'
                      : initialQuery
                        ? searchResults?.search.mode === 'any'
                          ? 'Showing results with some of your words'
                          : searchResults?.search.mode === 'close'
                            ? 'No exact match · showing close spellings'
                            : searchResults?.search.mode === 'meaning'
                              ? 'No word matched · showing similar meaning'
                              : `Results for “${initialQuery}”`
                        : searching
                          ? initialSearchFilters.conversationId
                            ? 'Contributions in this conversation'
                            : initialSearchFilters.media
                              ? mediaSearchLabel(initialSearchFilters.media)
                              : 'Related conversations'
                          : view === 'saved'
                            ? 'Your bookmarks'
                            : forYou
                              ? sessionExpired
                                ? 'Refresh for a new selection'
                                : 'Selected for you'
                              : 'Latest posts and replies'}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={refreshing}
                    disabled={busy || restoringSearch}
                    onClick={() => void refreshFeed()}
                  >
                    {!refreshing && <RefreshCw size={14} />} {newActivity ? 'New activity · Refresh' : 'Refresh'}
                  </Button>
                </div>
                <p className="visually-hidden" role="status">
                  {restoringSearch
                    ? 'Restoring your search position…'
                    : searching
                      ? `${feed.items.length} results loaded${feed.nextCursor ? ', more available' : ''}.`
                      : sessionExpired
                        ? 'Refresh for a new selection. Your current conversations remain visible.'
                        : newActivity
                          ? 'New activity is available. Refresh when you are ready.'
                          : busy
                            ? 'Loading more conversations…'
                            : ''}
                </p>
                <div className="feed" aria-busy={restoringSearch || busy} inert={restoringSearch} hidden={decisionsTab}>
                  {groupedReplies
                    ? groupReplies(feed.items).map((entry) =>
                        entry.kind === 'event' ? (
                          post(entry.event)
                        ) : (
                          <ReplyCarousel
                            key={entry.conversationId}
                            replies={entry.replies}
                            story={feed.stories?.[entry.conversationId] ?? ''}
                            rootId={entry.conversationId}
                            root={entry.root && post(entry.root)}
                            ask={askOn}
                          />
                        ),
                      )
                    : storyReplies
                      ? feed.items.map((e) =>
                          e.replyCount >= 2 ? (
                            <StoryReplies key={e.id} event={e} root={post(e)} ask={askOn} />
                          ) : (
                            post(e)
                          ),
                        )
                      : feed.items.map((e) => post(e))}
                </div>
                {!feed.items.length && !locked && !decisionsTab && (
                  <FeedEmpty
                    shown={shown}
                    profileNoun={profileNoun}
                    searching={searching}
                    initialSearchFilters={initialSearchFilters}
                    // Alone in a new organization there is nobody to follow: invite the first post instead.
                    forYou={forYou && people.some((p) => p.id !== principal.actor.id)}
                    view={view}
                    initialQuery={initialQuery}
                    link={link}
                    principal={principal}
                  />
                )}
                {feedError && (
                  <div className="feed-page-error" role="alert" tabIndex={-1} ref={feedErrorRef}>
                    <p>{feedError}</p>
                  </div>
                )}
                {!decisionsTab && (
                  <FeedEnd
                    feed={feed}
                    sessionExpired={sessionExpired}
                    refreshing={refreshing}
                    busy={busy}
                    refreshFeed={refreshFeed}
                    feedError={feedError}
                    restoringSearch={restoringSearch}
                    loadMore={loadMore}
                    forYou={forYou}
                    initialQuery={initialQuery}
                    link={link}
                  />
                )}
              </div>
              {shown ? (
                <ProfileRail
                  person={shown}
                  principal={principal}
                  people={people}
                  items={feed.items}
                  storyTopics={feed.storyTopics}
                  onUpdated={(updated) =>
                    setPeople((current) => current.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)))
                  }
                />
              ) : (
                <OrganizationRail principal={principal} people={people} items={feed.items} link={link} />
              )}
            </div>
          )}
          {view === 'people' && (
            <PeopleDirectory
              peopleFilter={peopleFilter}
              setPeopleFilter={setPeopleFilter}
              matched={matched}
              principal={principal}
              action={action}
              follow={follow}
            />
          )}
          {view === 'leaderboard' && (
            <Page>
              <Leaderboard people={people} />
            </Page>
          )}
          {view === 'spaces' && <SpacesPage principal={principal} spaces={initialSpaces} />}
          {view === 'inbox' && <InboxView />}
          {view === 'today' && (
            <>
              <FeedNavigation view={view} searching={false} link={link} today={previews.today} />
              {previews.today ? (
                <TodayView />
              ) : (
                <Page>
                  <EmptyState title="Today is a feature preview.">
                    Turn it on in <a href={routes.settings('previews')}>Settings → Feature previews</a>.
                  </EmptyState>
                </Page>
              )}
            </>
          )}
          {view === 'settings' && (
            <SettingsPage settings={settings} people={people} principal={principal} setPeople={setPeople} />
          )}
        </main>
      </div>
      {(listView || view === 'inbox') && <AskAnywhere principal={principal} people={people} />}
      <MobileNavigation
        active={active}
        link={link}
        menu={menu}
        setMenu={setMenu}
        principal={principal}
        setError={setError}
      />
      <Dialog open={Boolean(thread)} onClose={closeThread} title="Conversation" className="live-thread">
        {thread && (
          <ThreadConversation
            thread={thread}
            post={post}
            threadActionError={threadActionError}
            canWrite={canWrite}
            replyTarget={replyTarget}
            threadComposer={threadComposer}
            replies={replies}
            threadBusy={threadBusy}
            threadError={threadError}
            people={people}
            principal={principal}
            setReplies={setReplies}
            setReplyTarget={setReplyTarget}
            focusThreadComposer={focusThreadComposer}
            update={update}
            setRemove={setRemove}
            replyPageBusy={replyPageBusy}
            olderReplies={olderReplies}
            replyPageError={replyPageError}
          />
        )}
      </Dialog>
      <DeleteDialog
        remove={remove}
        setRemove={setRemove}
        deleting={deleting}
        setDeleting={setDeleting}
        action={action}
        update={update}
        setNotice={setNotice}
        dialogError={dialogError}
      />
      <LiveNotice
        notice={notice}
        mutedUndo={mutedUndo}
        undoRef={undoRef}
        muteContributor={muteContributor}
        setNotice={setNotice}
        setMutedUndo={setMutedUndo}
      />
    </div>
  )
}
