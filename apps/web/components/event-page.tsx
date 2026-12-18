'use client'
import type { BranchState, Feed, Person, Principal, TimelineEvent } from '@opentimeline/events'
import { credentialAllows } from '@opentimeline/events'
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  GitBranch,
  Heart,
  MessageCircle,
  MessagesSquare,
  Pencil,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { includeAskAnswers, refreshAskReplies } from '@/lib/ask-replies'
import { ClientApiError, clientApi } from '@/lib/client-api'
import { withoutRunNoise } from '@/lib/conversation-replies'
import { appendFeedPage } from '@/lib/feed-state'
import { readingMinutes } from '@/lib/reading-time'
import { routes } from '@/lib/routes'
import { AppSidebar } from './app-sidebar'
import { AskStatus, useAskRefresh } from './ask'
import { AskAnywhere } from './ask-anywhere'
import { Attribution, ContributorName } from './attribution'
import { ContributionMenu } from './contribution-menu'
import { ConversationComposer } from './conversation-composer'
import {
  ConversationControls,
  ConversationMenuItems,
  canCorrect,
  useConversationControls,
} from './conversation-controls'
import { ConversationReplies, revealReply } from './conversation-replies'
import { ConversationUpdates } from './conversation-updates'
import { DecisionBadge, DecisionMenuItem } from './decisions'
import { EventComposer } from './event-composer'
import { EventContent } from './event-content'
import { EventContext } from './event-context'
import { EventMentions } from './event-mentions'
import { EventTime } from './event-time'
import { inboxChanged } from './inbox'
import { OrganizationRail } from './live-timeline-feed'
import { LiveTopbar } from './live-timeline-shell'
import { PersonAvatar } from './person-avatar'
import { ReadingProgress } from './reading-progress'
import { ReadingTracker } from './reading-tracker'
import { followContribution } from './search-navigation'
import { SourceRecord } from './source-record'
import { SpaceChip } from './spaces'
import { StoryStatusChip, StoryStatusMenuItems } from './story-status'
import { Button, ButtonGroup } from './ui/button'
import { Dialog } from './ui/dialog'

function focusReplyInput() {
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLTextAreaElement>('#page-reply-composer .compose-writing-input')
    input?.scrollIntoView({ block: 'center' })
    input?.focus({ preventScroll: true })
  })
}

export function EventPage({
  principal,
  initialEvent,
  parent,
  initialReplies,
  initialTheme,
  people,
  returnTo,
  resume,
  fromHome,
  homeSession,
  feedReturn,
  fromFollowing = false,
  openUpdates = false,
  openBranch = false,
  branchReturn,
  initialBranch,
}: {
  principal: Principal
  initialEvent: TimelineEvent
  parent: TimelineEvent | null
  initialReplies: Feed
  initialTheme: 'light' | 'dark'
  people: Person[]
  returnTo?: string | null
  resume?: string
  fromHome?: boolean
  homeSession?: string
  feedReturn?: string | null
  fromFollowing?: boolean
  openUpdates?: boolean
  openBranch?: boolean
  branchReturn?: string
  initialBranch: BranchState | null
}) {
  const backLabel = returnTo
    ? 'Back to search results'
    : fromHome
      ? 'Back to Home'
      : branchReturn
        ? 'Back to branch'
        : fromFollowing
          ? 'Back to Following'
          : feedReturn
            ? 'Back to Immersive'
            : 'Back to timeline'
  const [currentEvent, setCurrentEvent] = useState(initialEvent)
  const branchView = openBranch || Boolean(branchReturn)
  const conversation = useConversationControls(currentEvent, !branchView)
  const [replyTarget, setReplyTarget] = useState<TimelineEvent | null>(null)
  // The reply box stays one quiet line until the reader asks for it (Reply, a reply's Reply, or a quoted Ask).
  const [composing, setComposing] = useState(false)
  useEffect(() => {
    if (window.location.hash === '#page-reply-composer') {
      setComposing(true)
      focusReplyInput()
    }
  }, [])
  // The story keeps the feed's top bar and right rail, in the feed's column (ADR 0070, standard since ADR 0074).
  const [query, setQuery] = useState(''),
    [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null),
    searchToggle = useRef<HTMLButtonElement>(null)
  const signalRequest = useRef(false)
  const [signalBusy, setSignalBusy] = useState(false),
    [signalError, setSignalError] = useState('')
  const [replies, setReplies] = useState(initialReplies),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [theme, setTheme] = useState(initialTheme),
    [correcting, setCorrecting] = useState(false),
    [removing, setRemoving] = useState<TimelineEvent | null>(null),
    [deleteBusy, setDeleteBusy] = useState(false),
    [deleteError, setDeleteError] = useState('')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    // biome-ignore lint/suspicious/noDocumentCookie: non-sensitive SSR preference also supports browsers without Cookie Store
    document.cookie = `timeline_theme=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`
  }, [theme])
  useAskRefresh(
    currentEvent.id,
    [currentEvent, ...replies.items].some((e) => e.ask && ['queued', 'claimed'].includes(e.ask.state)),
    async () => {
      try {
        const [next, refreshed] = await Promise.all([
          refreshAskReplies(currentEvent.id, replies, clientApi),
          clientApi<TimelineEvent>(`events/${currentEvent.id}`),
        ])
        setCurrentEvent(refreshed)
        setReplies((current) => (current === replies ? next : current))
      } catch {
        setError('Could not refresh Ask responses. Reload this page to retry.')
      }
    },
  )
  const [branch, setBranch] = useState(initialBranch)
  const [branchBusy, setBranchBusy] = useState(false)
  const [branchNotice, setBranchNotice] = useState('')
  const [replaceBranch, setReplaceBranch] = useState(false)
  async function toggleBranch(replaceHidden = false) {
    if (!branch || branchBusy) return
    setBranchBusy(true)
    setBranchNotice('')
    try {
      const updated = await clientApi<BranchState>(`events/${branch.branchId}/branch`, 'PUT', {
        subscribed: !branch.subscribed,
        ...(replaceHidden && { replaceHidden: true }),
      })
      setReplaceBranch(false)
      setBranch(updated)
      setBranchNotice(
        updated.subscribed ? 'Branch followed. New replies will appear in Following.' : 'Branch unfollowed.',
      )
      window.dispatchEvent(new Event(inboxChanged))
    } catch (reason) {
      if (reason instanceof ClientApiError && reason.code === 'BRANCH_REPLACEMENT_AVAILABLE') setReplaceBranch(true)
      else {
        setReplaceBranch(false)
        setBranchNotice(reason instanceof Error ? reason.message : 'Could not change the branch follow. Try again.')
      }
    } finally {
      setBranchBusy(false)
    }
  }
  const isAnswer = Boolean(parent?.ask?.responseId === currentEvent.id)
  async function remove(target: TimelineEvent) {
    if (deleteBusy) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      await clientApi(`events/${target.id}`, 'DELETE')
      // The deleted placeholder keeps its place, so replies stay attached.
      const placeholder = await clientApi<TimelineEvent>(`events/${target.id}`)
      if (target.id === currentEvent.id) setCurrentEvent(placeholder)
      else setReplies((r) => ({ ...r, items: r.items.map((e) => (e.id === target.id ? placeholder : e)) }))
      setRemoving(null)
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : 'Could not delete. Try again.')
    } finally {
      setDeleteBusy(false)
    }
  }
  const canWrite = principal.actor.role !== 'reader' && credentialAllows(principal, 'publish')
  function focusComposer() {
    setComposing(true)
    focusReplyInput()
  }
  async function signal(kind: 'like' | 'save', active: boolean) {
    if (signalRequest.current) return
    signalRequest.current = true
    setSignalBusy(true)
    setSignalError('')
    try {
      const next = await clientApi<TimelineEvent>(`events/${currentEvent.id}/${kind}`, 'PUT', { active })
      setCurrentEvent((event) => ({ ...event, liked: next.liked, likes: next.likes, saved: next.saved }))
    } catch (cause) {
      setSignalError(cause instanceof Error ? cause.message : 'Could not update this post. Try again.')
    } finally {
      signalRequest.current = false
      setSignalBusy(false)
    }
  }
  const minutes = readingMinutes(currentEvent.readingEdition?.content ?? currentEvent.content)
  const kind = isAnswer ? 'Agent answer' : currentEvent.ask ? 'Question' : currentEvent.parentId ? 'Reply' : 'Story'
  const title = currentEvent.deleted ? undefined : currentEvent.presentation?.title
  const visibleReplies = withoutRunNoise(replies.items, currentEvent)
  const replyCount = replies.nextCursor
    ? currentEvent.replyCount
    : visibleReplies.filter((event) => !event.deleted).length
  // One composer: above the replies for the post, directly beneath a reply when answering that reply.
  const replyComposer = (
    <div id="page-reply-composer">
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
              setComposing(false)
              revealReply(previous.id)
            }}
          >
            <X size={14} />
          </Button>
        </div>
      )}
      {!composing && !replyTarget ? (
        <button type="button" className="reply-prompt" onClick={focusComposer}>
          <PersonAvatar person={principal.actor} />
          <span>Add a reply…</span>
        </button>
      ) : (
        <ConversationComposer
          key={replyTarget?.id ?? currentEvent.id}
          people={people}
          principal={principal}
          event={replyTarget ?? currentEvent}
          parent={replyTarget ? (replies.items.find((e) => e.id === replyTarget.parentId) ?? currentEvent) : parent}
          onPublished={(event) => {
            setReplies((r) => ({ ...r, items: [event, ...r.items.filter((e) => e.id !== event.id)] }))
            if (
              !replies.items.some((e) => e.id === event.id) &&
              (!currentEvent.parentId || event.parentId === currentEvent.id)
            )
              setCurrentEvent((e) => ({ ...e, replyCount: e.replyCount + 1 }))
            setReplyTarget(null)
            setComposing(false)
            revealReply(event.id)
          }}
        />
      )}
    </div>
  )
  return (
    // The story sits in the timeline's shell: navigation on the left, the reading across the whole workspace (ADR 0056).
    <div className="timeline-app live-app story-app story-in-feed" data-theme={theme}>
      <AppSidebar principal={principal} onError={setError} />
      <div className="workspace live-columns">
        <LiveTopbar
          story={kind}
          mobileSearchOpen={mobileSearchOpen}
          setMobileSearchOpen={setMobileSearchOpen}
          link={routes.view}
          view="home"
          searching={false}
          feedView
          peopleFilter="all"
          initialSearchFilters={{
            authorId: '',
            kind: '',
            topic: '',
            order: '',
            relatedTo: '',
            conversationId: '',
            space: '',
          }}
          searchInput={searchInput}
          searchToggle={searchToggle}
          query={query}
          setQuery={setQuery}
          principal={principal}
          people={people}
          theme={theme}
          setTheme={setTheme}
        />
        <main
          className="standalone-event reading-view live-feed-column reading-lab"
          data-theme={theme}
          onClickCapture={(event) => followContribution(event, returnTo ?? null, resume)}
        >
          <a className="skip-link" href="#contribution">
            Skip to contribution
          </a>
          <div className="conversation-topbar">
            <a
              href={
                returnTo
                  ? `${returnTo}${resume ? `&resume=${resume}` : ''}`
                  : fromHome
                    ? routes.homeBranchReturn(currentEvent.conversationId, homeSession)
                    : branchReturn
                      ? routes.followingBranch(branchReturn)
                      : (feedReturn ?? routes.view(fromFollowing ? 'inbox' : 'home'))
              }
              aria-label={backLabel}
              title={backLabel}
            >
              <ArrowLeft size={20} />
            </a>
            {/* The feed's top bar names the kind and holds the bell, keyboard and theme. */}
            <div className="conversation-header-actions">
              <ContributionMenu
                event={currentEvent}
                label="Conversation options"
                canTune={credentialAllows(principal, 'participate')}
              >
                {!branchView && <ConversationMenuItems controls={conversation} />}
                <DecisionMenuItem
                  event={currentEvent}
                  principal={principal}
                  storyAuthorId={currentEvent.parentId ? undefined : currentEvent.actor.id}
                  onChange={(next) => setCurrentEvent((e) => ({ ...e, decision: next.decision }))}
                  onError={setError}
                />
                <StoryStatusMenuItems
                  event={currentEvent}
                  principal={principal}
                  onChange={(next) => setCurrentEvent((e) => ({ ...e, status: next.status }))}
                  onError={setError}
                />
                {canCorrect(currentEvent, principal) && (
                  <button type="button" onClick={() => setCorrecting(true)}>
                    <Pencil size={16} aria-hidden="true" /> Publish a correction…
                  </button>
                )}
                {canWrite &&
                  !principal.credential?.scopes &&
                  !currentEvent.deleted &&
                  (currentEvent.actor.id === principal.actor.id ||
                    ['owner', 'admin'].includes(principal.actor.role)) && (
                    <button type="button" className="destructive" onClick={() => setRemoving(currentEvent)}>
                      <Trash2 size={16} aria-hidden="true" /> {currentEvent.parentId ? 'Delete reply…' : 'Delete post…'}
                    </button>
                  )}
              </ContributionMenu>
            </div>
            <ReadingProgress target="contribution" />
          </div>
          {currentEvent.parentId && (
            <div className="conversation-context">
              {parent ? (
                <EventContext
                  event={parent}
                  answer={isAnswer}
                  href={branchReturn ? routes.branchContribution(parent.id, branchReturn) : undefined}
                />
              ) : (
                <p className="field-help">The parent contribution is unavailable.</p>
              )}
              {currentEvent.parentId !== currentEvent.conversationId && (
                <a className="conversation-root-link" href={routes.event(currentEvent.conversationId)}>
                  Open full conversation <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              )}
            </div>
          )}
          {!currentEvent.origin && currentEvent.supersededById && (
            <a className="parent-conversation" href={routes.event(currentEvent.supersededById)}>
              An updated version is available · Read the correction <ArrowUpRight size={14} />
            </a>
          )}
          {!branchReturn && (
            <ConversationUpdates
              key={currentEvent.id}
              eventId={currentEvent.id}
              initialOpen={openUpdates}
              branch={openBranch}
              canMarkBranch={Boolean(branch?.subscribed)}
            />
          )}
          <article
            id="contribution"
            data-event-id={currentEvent.id}
            data-sequence={currentEvent.sequence}
            tabIndex={-1}
            aria-label={
              isAnswer ? `Answer from ${currentEvent.actor.name}` : `Contribution from ${currentEvent.actor.name}`
            }
          >
            <header className="reading-header">
              {!currentEvent.deleted && (currentEvent.topics.length > 0 || currentEvent.space) && (
                <p className="reading-kicker">
                  {currentEvent.space && <SpaceChip space={currentEvent.space} />}
                  {currentEvent.topics.slice(0, 3).map((topic) => (
                    <a key={topic} href={routes.topic(topic)}>
                      {topic}
                    </a>
                  ))}
                </p>
              )}
              {/* The story's own title is the page heading; untitled contributions are named by their kind. */}
              {title ? (
                <h1 className="event-title reading-title">{title}</h1>
              ) : (
                <h1 className="visually-hidden">
                  {kind} from {currentEvent.actor.name}
                </h1>
              )}
              {!currentEvent.deleted && !currentEvent.readingEdition && currentEvent.presentation?.summary && (
                <p className="event-deck reading-deck">{currentEvent.presentation.summary}</p>
              )}
              <div className="reading-byline conversation-author">
                <PersonAvatar person={currentEvent.actor} />
                <div>
                  <a className="conversation-author-name" href={routes.profile(currentEvent.actor.id)}>
                    <ContributorName person={currentEvent.actor} />
                  </a>
                  <span>
                    <EventTime value={currentEvent.time} />
                    {!currentEvent.deleted && ` · ${minutes} min read`}
                    {replyCount > 0 && (
                      <>
                        {' · '}
                        <a href="#replies">
                          {replyCount} {replyCount === 1 ? 'reply' : 'replies'}
                        </a>
                      </>
                    )}
                  </span>
                </div>
              </div>
              <Attribution event={currentEvent} />
              <DecisionBadge event={currentEvent} principal={principal} />
              <StoryStatusChip event={currentEvent} principal={principal} />
            </header>
            {currentEvent.ask && (
              <AskStatus
                ask={currentEvent.ask}
                people={people}
                principal={principal}
                answerVisible={replies.items.some((e) => e.id === currentEvent.ask?.responseId)}
              />
            )}
            {currentEvent.deleted ? (
              <p className="deleted-event">This post was deleted. Its replies remain below.</p>
            ) : (
              <>
                <fieldset
                  className="live-post-actions conversation-post-actions reading-actions"
                  aria-label="Post actions"
                >
                  {canWrite && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setReplyTarget(null)
                        focusComposer()
                      }}
                    >
                      <MessageCircle size={18} aria-hidden="true" /> Reply
                    </Button>
                  )}
                  <ButtonGroup>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={currentEvent.liked ? 'Unlike post' : 'Like post'}
                      aria-pressed={currentEvent.liked}
                      disabled={signalBusy}
                      onClick={() => void signal('like', !currentEvent.liked)}
                    >
                      <Heart size={18} aria-hidden="true" fill={currentEvent.liked ? 'currentColor' : 'none'} />
                      <span className={currentEvent.likes ? 'action-count' : 'action-label'}>
                        {currentEvent.likes || 'Like'}
                      </span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={currentEvent.saved ? 'Remove post from saved' : 'Save post'}
                      aria-pressed={currentEvent.saved}
                      disabled={signalBusy}
                      onClick={() => void signal('save', !currentEvent.saved)}
                    >
                      <Bookmark size={18} aria-hidden="true" fill={currentEvent.saved ? 'currentColor' : 'none'} />
                      <span className="action-label">{currentEvent.saved ? 'Saved' : 'Save'}</span>
                    </Button>
                  </ButtonGroup>
                  {branch && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-pressed={branch.subscribed}
                      loading={branchBusy}
                      onClick={() => void toggleBranch()}
                    >
                      <GitBranch size={18} aria-hidden="true" />
                      {branch.subscribed ? 'Following branch' : 'Follow branch'}
                    </Button>
                  )}
                  <a className="ui-button ui-button-ghost ui-button-sm post-conversation" href="#replies-title">
                    <MessagesSquare size={18} aria-hidden="true" />
                    <span>View replies</span>
                  </a>
                </fieldset>
                {replaceBranch && (
                  <Dialog
                    open
                    title="Replace a hidden branch follow?"
                    onClose={() => {
                      if (!branchBusy) setReplaceBranch(false)
                    }}
                  >
                    <p>
                      You follow 32 branches. Replacing the oldest hidden follow removes its saved reading position.
                    </p>
                    <Button variant="solid" loading={branchBusy} onClick={() => void toggleBranch(true)}>
                      Replace hidden follow
                    </Button>
                  </Dialog>
                )}
                {branch && branchNotice && (
                  <p className="field-help" role="status">
                    {branchNotice}
                  </p>
                )}
                {signalError && (
                  <p className="form-error" role="alert">
                    {signalError}
                  </p>
                )}
                <div className="reading-body">
                  <EventContent
                    content={currentEvent.content}
                    edition={currentEvent.readingEdition}
                    full
                    outline
                    citations
                  />
                </div>
              </>
            )}
            <EventMentions event={currentEvent} people={people} />
            <SourceRecord event={currentEvent} refresh={currentEvent.actor.id === principal.actor.id && canWrite} />
            {currentEvent.correctionReason && (
              <p className="correction-note">Correction: {currentEvent.correctionReason}</p>
            )}
            {!currentEvent.deleted && (
              <a
                className="contribution-trail reading-related"
                href={routes.search({
                  relatedTo: currentEvent.id,
                  ...(currentEvent.space?.visibility === 'private' ? { space: currentEvent.space.slug } : {}),
                })}
              >
                Related conversations <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </article>
          {/* End of the story: follow it, mark it read or acknowledge it, before the replies begin. */}
          {!branchView && <ConversationControls controls={conversation} />}
          <section className="reading-replies" id="replies" aria-labelledby="replies-title">
            <div className="conversation-divider reading-replies-head">
              <h2 id="replies-title" tabIndex={-1}>
                Replies
              </h2>
              {replyCount > 0 && <span>{replyCount}</span>}
            </div>
            {!replyTarget && !currentEvent.deleted && canWrite && replyComposer}
            {!visibleReplies.length && !replies.nextCursor && <p className="reading-replies-empty">No replies yet.</p>}
            <div className="standalone-replies">
              <ConversationReplies
                items={replies.items}
                context={currentEvent}
                branchId={openBranch ? currentEvent.id : branchReturn}
                people={people}
                principal={principal}
                onRepliesLoaded={(events) =>
                  setReplies((current) => ({
                    ...current,
                    items: [
                      ...current.items,
                      ...events.filter((e) => !current.items.some((known) => known.id === e.id)),
                    ],
                  }))
                }
                onReply={(event) => {
                  setReplyTarget(event)
                  focusComposer()
                }}
                onDelete={(event) => setRemoving(event)}
                onUpdated={(event) =>
                  setReplies((r) => ({ ...r, items: r.items.map((e) => (e.id === event.id ? event : e)) }))
                }
                composer={
                  replyTarget && !replyTarget.deleted && canWrite
                    ? { replyId: replyTarget.id, node: replyComposer }
                    : undefined
                }
              />
            </div>
            {replies.nextCursor && (
              <div className="load-more">
                <Button
                  variant="outline"
                  loading={loading}
                  onClick={async () => {
                    setLoading(true)
                    setError('')
                    try {
                      const cursor = replies.nextCursor!
                      const next = await includeAskAnswers(
                        await clientApi<Feed>(`events/${currentEvent.id}/replies?cursor=${cursor}`),
                        clientApi,
                      )
                      const firstNew = withoutRunNoise([...replies.items, ...next.items], currentEvent).find(
                        (e) => !replies.items.some((known) => known.id === e.id),
                      )
                      setReplies((r) => appendFeedPage(r, next, { cursor }))
                      if (firstNew) revealReply(firstNew.id)
                    } catch (e) {
                      setError(e instanceof Error ? e.message : 'Could not load replies.')
                    } finally {
                      setLoading(false)
                    }
                  }}
                >
                  View more replies
                </Button>
              </div>
            )}
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
          </section>
          <ReadingTracker eventId={currentEvent.id} />
          <AskAnywhere principal={principal} people={people} story={currentEvent.deleted ? undefined : currentEvent} />
          <Dialog
            open={Boolean(removing)}
            onClose={() => setRemoving(null)}
            title={removing?.parentId ? 'Delete this reply?' : 'Delete this post?'}
          >
            <p>
              The content will be removed from the timeline. Replies remain attached to its placeholder. This cannot be
              undone.
            </p>
            <div className="dialog-actions">
              <Button variant="outline" onClick={() => setRemoving(null)}>
                {removing?.parentId ? 'Keep reply' : 'Keep post'}
              </Button>
              <Button
                variant="danger"
                loading={deleteBusy}
                disabled={deleteBusy}
                onClick={() => removing && void remove(removing)}
              >
                {removing?.parentId ? 'Delete reply' : 'Delete post'}
              </Button>
            </div>
            {deleteError && (
              <p className="form-error" role="alert">
                {deleteError}
              </p>
            )}
          </Dialog>
          <Dialog open={correcting} onClose={() => setCorrecting(false)} title="Correct this post">
            {correcting && (
              <EventComposer
                key={currentEvent.id}
                organization={principal.organization}
                actorId={principal.actor.id}
                actorName={principal.actor.name}
                correctionOf={currentEvent}
                onPublished={(updated) => {
                  location.href = routes.event(updated.id)
                }}
              />
            )}
          </Dialog>
        </main>
        <OrganizationRail
          principal={principal}
          people={people}
          items={[currentEvent, ...replies.items]}
          link={routes.view}
        />
      </div>
    </div>
  )
}
