import { type BranchState, credentialAllows, type Principal, type TimelineEvent, textTitle } from '@opentimeline/events'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { AccessRequired } from '@/components/access-required'
import { EventPage } from '@/components/event-page'
import { serverApi } from '@/lib/api'
import { includeAskAnswers } from '@/lib/ask-replies'
import { immersiveReturnPath, immersiveStoryHref } from '@/lib/immersive-navigation'
import { routes, routeUuid } from '@/lib/routes'
import { contributionReturnHref, searchResumeId, searchReturnPath } from '@/lib/search-navigation'
export const dynamic = 'force-dynamic'
// One read per request, shared by the tab title and the page.
const loadEvent = cache(async (id: string) => {
  const response = await serverApi(`events/${id}`)
  return { status: response.status, event: response.ok ? ((await response.json()) as TimelineEvent) : null }
})
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const event = /^[0-9a-fA-F-]{36}$/.test(id) ? (await loadEvent(id)).event : null
  const title = event && !event.deleted ? (event.presentation?.title ?? textTitle(event.content)) : undefined
  return { title: title ? title.slice(0, 80) : 'Conversation' }
}
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const query = await searchParams,
    returnTo = searchReturnPath(query.returnTo),
    resume = searchResumeId(query.resume),
    fromFollowing = query.from === 'following',
    openUpdates = fromFollowing && query.updates === '1',
    openBranch = openUpdates && query.scope === 'branch',
    branchReturn = fromFollowing ? routeUuid(query.branch) : undefined,
    fromHome = query.from === 'home',
    homeSession = fromHome ? routeUuid(query.session) : undefined,
    feedReturn = query.from === 'scroll' ? (immersiveReturnPath(query.feedReturn) ?? routes.feedScroll) : null
  if (!/^[0-9a-fA-F-]{36}$/.test(id)) notFound()
  const me = await serverApi('me')
  if (me.status === 401)
    redirect(
      `/login?next=${encodeURIComponent(returnTo ? contributionReturnHref(routes.event(id), returnTo, resume) : openBranch ? routes.followingBranch(id) : branchReturn ? routes.branchContribution(id, branchReturn) : fromFollowing ? routes.followingStory(id, openUpdates) : fromHome ? routes.homeBranch(id, homeSession) : feedReturn ? immersiveStoryHref(id, feedReturn) : routes.event(id))}`,
    )
  if (me.status === 403) return <AccessRequired />
  if (!me.ok) throw new Error('Timeline unavailable')
  const loaded = await loadEvent(id)
  if (loaded.status === 404) notFound()
  if (!loaded.event) throw new Error('Timeline unavailable')
  const contribution = loaded.event
  const principal = (await me.json()) as Principal
  const [replies, people, parentResponse, branchResponse] = await Promise.all([
    serverApi(`events/${id}/replies?limit=8`),
    serverApi('people'),
    contribution.parentId ? serverApi(`events/${contribution.parentId}`) : Promise.resolve(null),
    contribution.parentId &&
    !contribution.deleted &&
    contribution.space?.visibility !== 'private' &&
    credentialAllows(principal, 'participate')
      ? serverApi(`events/${id}/branch`)
      : null,
  ])
  if (!replies.ok) throw new Error('Timeline unavailable')
  if (!people.ok) throw new Error('Timeline unavailable')
  if (parentResponse && !parentResponse.ok && parentResponse.status !== 404) throw new Error('Timeline unavailable')
  const initialReplies = await includeAskAnswers(
    await replies.json(),
    async <T,>(path: string, method?: string, body?: unknown): Promise<T> => {
      const response = await serverApi(path, method, body)
      if (!response.ok) throw new Error('Answer unavailable')
      return response.json()
    },
  )
  return (
    <EventPage
      principal={principal}
      initialBranch={branchResponse?.ok ? ((await branchResponse.json()) as BranchState) : null}
      people={await people.json()}
      initialEvent={contribution}
      parent={parentResponse?.ok ? await parentResponse.json() : null}
      initialReplies={initialReplies}
      initialTheme={(await cookies()).get('timeline_theme')?.value === 'light' ? 'light' : 'dark'}
      returnTo={returnTo}
      resume={resume}
      fromHome={fromHome}
      homeSession={homeSession}
      feedReturn={feedReturn}
      fromFollowing={fromFollowing}
      openUpdates={openUpdates}
      openBranch={openBranch && Boolean(contribution.parentId)}
      branchReturn={branchReturn !== id ? branchReturn : undefined}
    />
  )
}
