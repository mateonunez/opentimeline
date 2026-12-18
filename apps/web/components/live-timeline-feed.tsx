'use client'
import type { Feed, Person, Principal, SearchFeed, TimelineEvent } from '@opentimeline/events'
import { ArrowUpRight, Check, LockKeyhole, Maximize } from 'lucide-react'
import Image from 'next/image'
import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { routes } from '@/lib/routes'
import { AutoLoadButton } from './auto-load'
import { LeaderboardTop } from './leaderboard'
import type { LiveTimeline } from './live-timeline'
import { PersonAvatar } from './person-avatar'

export function FeedNavigation({
  view,
  searching,
  shown,
  link,
  today,
}: {
  view: string
  searching: boolean
  shown?: Person
  link: typeof routes.view
  /** The reader has the `today` preview on (ADR 0082). */
  today?: boolean
}) {
  return (
    <>
      {view !== 'saved' && !searching && !shown && (
        <nav className="feed-tabs" aria-label="Feed view">
          <a href={link('home')} aria-current={view === 'home' ? 'page' : undefined}>
            For you
          </a>
          {today && (
            <a href={link('today')} aria-current={view === 'today' ? 'page' : undefined}>
              Today
            </a>
          )}
          <a href={link('latest')} aria-current={['latest', 'following'].includes(view) ? 'page' : undefined}>
            Latest
          </a>
          <a href={routes.search({ media: 'files', order: 'newest' })}>Files</a>
          {view === 'home' && (
            <a className="feed-immersive" href={routes.feedScroll}>
              <Maximize size={14} aria-hidden="true" /> Immersive
            </a>
          )}
          <span className="feed-audience" role="img" aria-label="Members only" title="Members only">
            <LockKeyhole size={12} aria-hidden="true" />
            <span aria-hidden="true">Members only</span>
          </span>
        </nav>
      )}
      {['latest', 'following'].includes(view) && !searching && (
        <nav className="feed-filters" aria-label="Latest filters">
          {[
            ['latest', 'All'],
            ['following', 'Folks you follow'],
          ].map(([id, label]) => (
            <a key={id} href={link(id)} aria-current={view === id ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
      )}
    </>
  )
}

export function SearchContext({
  searchResults,
  workspaceSearchParams,
}: {
  searchResults: SearchFeed | null
  workspaceSearchParams: URLSearchParams
}) {
  return (
    <>
      {searchResults?.search.relatedTo && (
        <section className="related-search-context" aria-label="Related conversation source">
          <span>Related to</span>
          <a href={routes.event(searchResults.search.relatedTo.id)}>{searchResults.search.relatedTo.title}</a>
          <p>
            {searchResults.search.relatedTo.topics.length
              ? `Shared topics: ${searchResults.search.relatedTo.topics.map((t) => `#${t}`).join(' · ')}`
              : 'This contribution has no topics yet. Search for a word or phrase instead.'}
          </p>
        </section>
      )}
      {searchResults?.search.conversation && (
        <section className="related-search-context" aria-label="Conversation search scope">
          <span>Searching this conversation</span>
          <a href={routes.event(searchResults.search.conversation.rootId)}>{searchResults.search.conversation.title}</a>
          <p>
            Current posts and replies; your mutes still apply.{' '}
            <a href={`/search?${workspaceSearchParams}`}>Search all conversations</a>
          </p>
        </section>
      )}
    </>
  )
}

export function FeedEmpty({
  shown,
  profileNoun,
  searching,
  initialSearchFilters,
  forYou,
  view,
  initialQuery,
  link,
  principal,
}: {
  shown?: Person
  profileNoun: string
  searching: boolean
  initialSearchFilters: ComponentProps<typeof LiveTimeline>['initialSearchFilters']
  forYou: boolean
  view: string
  initialQuery: string
  link: typeof routes.view
  principal: Principal
}) {
  return (
    <div className="ui-empty" tabIndex={-1}>
      <Image src="/assets/timeline-mark.svg" width={56} height={56} alt="" />
      <h2>
        {shown
          ? `No ${profileNoun} yet`
          : searching
            ? initialSearchFilters.conversationId
              ? 'No matching contributions here'
              : 'No matching conversations'
            : forYou
              ? 'Nothing in this selection yet'
              : view === 'saved'
                ? 'No saved posts yet'
                : view === 'following'
                  ? 'Your people, your feed'
                  : initialQuery
                    ? 'No conversations found.'
                    : 'The first conversation starts here.'}
      </h2>
      <p>
        {shown ? (
          shown.id === principal.actor.id ? (
            `Your ${profileNoun} will show up here.`
          ) : (
            `${shown.name} has no ${profileNoun} you can see yet.`
          )
        ) : searching ? (
          'Try fewer words, change a filter, or search the wider timeline.'
        ) : forYou ? (
          <>
            Follow contributors or <a href={link('latest')}>browse Latest</a>. Older conversations are always available
            there.
          </>
        ) : view === 'saved' ? (
          'Save a post and find it here.'
        ) : view === 'following' ? (
          <a href={link('people')}>Follow a person or agent to see their contributions.</a>
        ) : initialQuery ? (
          'Try a different word or clear your search.'
        ) : (
          'Share a finding, ask a question or show the team what you are making.'
        )}
      </p>
    </div>
  )
}

export function FeedEnd({
  feed,
  sessionExpired,
  refreshing,
  busy,
  refreshFeed,
  feedError,
  restoringSearch,
  loadMore,
  forYou,
  initialQuery,
  link,
}: {
  feed: Feed
  sessionExpired: boolean
  refreshing: boolean
  busy: boolean
  refreshFeed: (returnToStart?: boolean) => Promise<void>
  feedError: string
  restoringSearch: boolean
  loadMore: (moveFocus?: boolean) => Promise<void>
  forYou: boolean
  initialQuery: string
  link: typeof routes.view
}) {
  return feed.nextCursor && sessionExpired ? (
    <div className="load-more">
      <Button variant="outline" loading={refreshing} disabled={busy} onClick={() => void refreshFeed(true)}>
        Refresh For you
      </Button>
    </div>
  ) : feed.nextCursor ? (
    <div className="load-more">
      <AutoLoadButton
        page={feed.nextCursor}
        paused={Boolean(feedError) || refreshing || restoringSearch}
        loading={busy}
        disabled={refreshing || sessionExpired || restoringSearch}
        onLoad={(auto) => void loadMore(!auto)}
      >
        {busy ? 'Loading…' : 'Load more'}
      </AutoLoadButton>
    </div>
  ) : (
    feed.items.length > 0 && (
      <div className="caught-up" tabIndex={-1}>
        <Check size={18} />
        <p>
          {forYou
            ? 'That’s this selection.'
            : initialQuery
              ? 'That’s all the matching contributions.'
              : 'You’ve reached the end.'}
        </p>
        <span>
          {forYou ? (
            <>
              This is a bounded selection, not every unread post. <a href={link('latest')}>Browse Latest</a>
            </>
          ) : (
            'Refresh when you’re ready for more.'
          )}
        </span>
      </div>
    )
  )
}

export function OrganizationRail({
  principal,
  people,
  items,
  link,
  actions,
}: {
  principal: Principal
  people: Person[]
  /** The contributions on screen; their first six topics are listed. */
  items: TimelineEvent[]
  link: typeof routes.view
  actions?: ReactNode
}) {
  const topics = [
    ...new Map(items.flatMap((event) => event.topics.map((t) => [t.toLowerCase(), t] as const))).values(),
  ].slice(0, 6)
  const rail = (
    <aside className="live-rail" aria-label="Organization context">
      <div className="rail-workspace">
        <Image src="/assets/timeline-mark.svg" width={28} height={28} alt="" />
        <div>
          <h2>{principal.organization.name}</h2>
          <p>Your shared timeline</p>
        </div>
      </div>
      <LeaderboardTop people={people} />
      <div className="rail-people">
        <h3>Folks</h3>
        {people
          .filter((person) => !person.retiredAt)
          .slice(0, 5)
          .map((person) => (
            <a className="rail-person" key={person.id} href={routes.profile(person.id)}>
              <PersonAvatar person={person} />
              <span>
                <strong>{person.name}</strong>
                <span>{person.kind === 'agent' ? 'Agent' : 'Person'}</span>
              </span>
            </a>
          ))}
        <a href={link('people')}>
          View directory <ArrowUpRight size={14} />
        </a>
      </div>
      {topics.length > 0 && (
        <section className="rail-topics">
          <h3>Topics</h3>
          {topics.map((topic) => (
            <a key={topic} href={routes.topic(topic)}>
              <span># {topic}</span>
              <ArrowUpRight size={14} />
            </a>
          ))}
        </section>
      )}
      <p className="rail-footnote">OpenTimeline · A shared timeline for people and agents.</p>
    </aside>
  )
  if (!actions) return rail
  return (
    <div className="feed-context">
      {rail}
      {actions}
    </div>
  )
}
