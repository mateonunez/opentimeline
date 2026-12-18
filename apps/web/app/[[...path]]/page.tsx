import {
  type Feed,
  featurePreviewState,
  type Person,
  type Principal,
  type RankedFeed,
  type Space,
  storyStates,
} from '@opentimeline/events'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound, redirect, unstable_rethrow } from 'next/navigation'
import { cache } from 'react'
import { AccessRequired } from '@/components/access-required'
import { ImmersiveFeed } from '@/components/immersive-feed'
import { LiveTimeline } from '@/components/live-timeline'
import { serverApi } from '@/lib/api'
import { readHomeFeed } from '@/lib/home-branch'
import { immersivePosition, immersivePositionHref } from '@/lib/immersive-navigation'
import { mediaSearchFilter, parseTimelinePath, profileSearch, routes, routeUuid, spaceSearchFilter } from '@/lib/routes'
import { sidebarSpacesCookie, sidebarSpacesOpen } from '@/lib/spaces'
export const dynamic = 'force-dynamic'
type Props = {
  params: Promise<{ path?: string[] }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}
const viewTitles: Record<string, string> = {
  immersive: 'Immersive · For you',
  saved: 'Saved',
  people: 'Folks',
  leaderboard: 'Leaderboard',
  spaces: 'Spaces',
  inbox: 'Following',
  today: 'Today',
  settings: 'Settings',
  search: 'Search',
}
// One read per request, shared by the tab title and the page.
const read = cache(async (path: string) => {
  const response = await serverApi(path)
  return { status: response.status, body: response.ok ? await response.json() : null }
})
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const route = parseTimelinePath((await params).path)
  if (route?.view === 'space')
    try {
      const spaces = (await read('spaces')).body as { items: Space[] } | null
      return { title: spaces?.items.find((s) => s.slug === route.space)?.name ?? 'Space' }
    } catch {
      return { title: 'Space' }
    }
  if (route?.view !== 'profile') return { title: viewTitles[route?.view ?? ''] ?? 'Timeline' }
  try {
    const [me, people] = await Promise.all([read('me'), read('people')])
    const id = route.profile === 'me' ? (me.body as Principal | null)?.actor.id : route.profile
    return { title: (people.body as Person[] | null)?.find((p) => p.id === id)?.name ?? 'Profile' }
  } catch {
    return { title: 'Profile' }
  }
}
export default async function Page({ params, searchParams }: Props) {
  const query = await searchParams,
    segments = (await params).path ?? []
  const route = parseTimelinePath(segments)
  if (!route) notFound()
  if (route.view === 'home' && query.layout === 'scroll') redirect(routes.feedScroll)
  const jar = await cookies()
  const savedTheme = jar.get('timeline_theme')?.value
  const theme = (query.theme ?? savedTheme) === 'light' ? 'light' : 'dark'
  const searching = route.view === 'search'
  const view = searching ? 'home' : route.view
  const position = view === 'immersive' ? immersivePosition(query) : null
  const text = (value: unknown, max: number) =>
    typeof value === 'string' ? [...value.trim()].slice(0, max).join('') : ''
  const uuid = (value: unknown) => (typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value) ? value : '')
  const q = searching || view === 'people' ? text(query.q, 120) : ''
  const filters = {
    authorId: searching ? uuid(query.authorId) : '',
    kind:
      route.kind ?? (searching && ['post', 'question', 'reply'].includes(String(query.kind)) ? String(query.kind) : ''),
    media: searching ? mediaSearchFilter(query.media) : '',
    topic: searching ? text(query.topic, 48) : '',
    order: searching && query.order === 'newest' ? 'newest' : 'relevance',
    relatedTo: searching ? uuid(query.relatedTo) : '',
    conversationId: searching ? uuid(query.conversationId) : '',
    // A space page searches its own space; a search keeps the space it was narrowed to.
    space: route.space ?? (searching ? spaceSearchFilter(query.space) : ''),
  }
  if (searching && !q && !filters.relatedTo && !filters.conversationId && !filters.media)
    redirect(query.media !== undefined ? routes.view('latest') : '/')
  const search = new URLSearchParams({
    ...(q ? { q } : {}),
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    // A workspace search shows one result per story (ADR 0054); inside one story every match is listed.
    ...(searching && q && !filters.conversationId && !filters.media ? { collapse: 'story' } : {}),
  })
  let me: Awaited<ReturnType<typeof read>>
  try {
    me = await read('me')
  } catch {
    return <Unavailable />
  }
  if (me.status === 401) {
    const next = position ? immersivePositionHref(position) : routes.feedScroll
    redirect(view === 'immersive' ? `/login?${new URLSearchParams({ next })}` : '/login')
  }
  if (me.status === 403) return <AccessRequired />
  if (me.status === 429) return <Unavailable limited />
  if (!me.body) return <Unavailable />
  const principal: Principal = me.body
  if (view === 'immersive') {
    try {
      const params = new URLSearchParams({ surface: 'immersive' })
      if (position) {
        params.set('session', position.session)
        params.set('limit', position.limit)
        if (position.after !== undefined) params.set('after', position.after)
      }
      const selection = await read(`feed?${params}`)
      if (position && [400, 404, 410].includes(selection.status)) redirect(routes.feedScroll)
      if (selection.status !== 200) return <Unavailable limited={selection.status === 429} />
      const feed = selection.body as RankedFeed
      if (position && !feed.items.some((story) => story.id === position.at)) redirect(routes.feedScroll)
      return <ImmersiveFeed initial={feed} principal={principal} position={position} theme={theme} />
    } catch (error) {
      unstable_rethrow(error)
      return <Unavailable />
    }
  }
  const profileId = route.profile === 'me' ? principal.actor.id : (route.profile ?? '')
  // A space page lists its stories by status with the `story-status` preview on (ADR 0076).
  const status =
    route.space && featurePreviewState(principal.featurePreviews)['story-status']
      ? storyStates.find((s) => s === query.status)
      : undefined
  try {
    // Folks, the leaderboard, Spaces, Settings, Following and Today render no feed; don't fetch one for them.
    const feedless = ['people', 'leaderboard', 'spaces', 'settings', 'inbox', 'today'].includes(view)
    let [feedResponse, peopleResponse, spacesResponse] = await Promise.all([
      feedless
        ? Response.json({ items: [], nextCursor: null })
        : view === 'home' && !searching
          ? readHomeFeed(serverApi, routeUuid(query.session), routeUuid(query.branch))
          : serverApi(
              profileId
                ? profileSearch(profileId, filters.kind)
                : searching
                  ? `search?${search}`
                  : `events?${new URLSearchParams({ view: view === 'following' || view === 'saved' ? view : 'all', replies: 'include', ...(route.space ? { space: route.space } : {}), ...(status ? { status } : {}) })}`,
            ),
      read('people'),
      read('spaces'),
    ])
    // An unknown or archived space has no page (ADR 0073). An administrator who is not a member of a private space
    // sees its page without its stories, to manage who reads it.
    const listedSpace = (spacesResponse.body as { items: Space[] } | null)?.items.some((s) => s.slug === route.space)
    if (route.space && feedResponse.status === 404 && !listedSpace) notFound()
    if (route.space && feedResponse.status === 404) feedResponse = Response.json({ items: [], nextCursor: null })
    if (feedResponse.status === 404 && (filters.conversationId || filters.relatedTo))
      return <Unavailable missingConversation />
    if ([feedResponse, peopleResponse, spacesResponse].some((r) => r.status === 429)) return <Unavailable limited />
    if (!feedResponse.ok || !peopleResponse.body || !spacesResponse.body) return <Unavailable />
    const feed: Feed | RankedFeed = await feedResponse.json(),
      people: Person[] = peopleResponse.body
    if (profileId && !people.some((p) => p.id === profileId)) return <Unavailable missingContributor />
    return (
      <LiveTimeline
        principal={principal}
        initialFeed={feed}
        initialPeople={people}
        initialSpaces={(spacesResponse.body as { items: Space[] }).items}
        initialView={view}
        initialSettingsSection={route.section}
        initialTheme={theme}
        initialSpacesOpen={sidebarSpacesOpen(jar.get(sidebarSpacesCookie)?.value)}
        initialQuery={q}
        initialProfileId={profileId || undefined}
        initialSearchFilters={filters}
        initialStatus={status}
        initialPeopleFilter={
          ['human', 'agent', 'following'].includes(String(query.filter)) ? String(query.filter) : 'all'
        }
      />
    )
  } catch (error) {
    unstable_rethrow(error)
    return <Unavailable />
  }
}
function Unavailable({
  missingConversation = false,
  missingContributor = false,
  limited = false,
}: {
  missingConversation?: boolean
  missingContributor?: boolean
  limited?: boolean
}) {
  return (
    <main className="login-page">
      <div className="login-panel">
        <h1>
          {missingConversation
            ? 'This conversation is unavailable.'
            : missingContributor
              ? 'There is no profile at this link.'
              : limited
                ? 'Too many requests in a minute.'
                : 'Timeline is taking a moment.'}
        </h1>
        <p>
          {missingContributor
            ? 'The link may be wrong, or this person or agent is no longer part of your organization.'
            : missingConversation
              ? 'It may no longer be available to this account.'
              : limited
                ? 'Timeline is fine; it limits how fast one account can load pages. Try again in a few seconds.'
                : 'The service could not be reached. Your saved conversations remain in the database.'}
        </p>
        {missingContributor ? (
          <a href={routes.view('people')}>Browse people & agents</a>
        ) : (
          <a href="/">{missingConversation ? 'Back to timeline' : 'Try again'}</a>
        )}
      </div>
    </main>
  )
}
