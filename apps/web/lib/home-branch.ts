import type { RankedFeed } from '@opentimeline/events'
import { appendFeedPage } from './feed-state.ts'
import { routes } from './routes.ts'

const key = 'timeline:home-branch'

type HomeBranch = { storyId: string; top: number; replyId?: string }

export function rememberHomeBranch(
  storyId: string,
  session: string | undefined,
  link: HTMLAnchorElement | null,
  replyId?: string,
) {
  if (!link) return
  try {
    sessionStorage.setItem(key, JSON.stringify({ storyId, top: link.getBoundingClientRect().top, replyId }))
    history.replaceState(history.state, '', routes.homeBranchReturn(storyId, session))
  } catch {
    // The branch and its Home link still work when storage is disabled.
  }
}

function savedBranch(): HomeBranch | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as HomeBranch | null
    if (saved && typeof saved.storyId === 'string' && Number.isFinite(saved.top)) return saved
  } catch {
    // The branch and its Home link still work when storage is disabled.
  }
}

export function restoreBranchFocus(link: HTMLAnchorElement, storyId: string) {
  if (location.hash !== `#branch-${storyId}`) return
  const saved = savedBranch()
  // The representative reply can change after the reader opens it. Restore the story's branch position.
  const frame = requestAnimationFrame(() => {
    const position = saved?.storyId === storyId ? saved : undefined
    const target =
      typeof position?.replyId === 'string'
        ? (link
            .closest('.reply-stack')
            ?.querySelector<HTMLAnchorElement>(`[data-reply-id="${CSS.escape(position.replyId)}"] .reply-slide-open`) ??
          link)
        : link
    if (position) scrollBy({ top: target.getBoundingClientRect().top - position.top, behavior: 'instant' })
    target.focus({ preventScroll: true })
  })
  return () => cancelAnimationFrame(frame)
}

/** Recover only live pages from the reader's previous ranked selection. */
export async function readHomeFeed(read: (path: string) => Promise<Response>, session?: string, storyId?: string) {
  if (!session || !storyId) return read('feed')
  let feed: RankedFeed | undefined
  for (let page = 0; page < 10; page++) {
    const cursor = feed?.nextCursor
    const params = new URLSearchParams({ session, limit: '50', ...(cursor && { after: cursor }) })
    const response = await read(`feed?${params}`)
    if ([400, 404, 410].includes(response.status)) break
    if (!response.ok) return response
    const next = (await response.json()) as RankedFeed
    if (next.ranking.sessionId !== session) break
    feed = feed && cursor ? (appendFeedPage(feed, next, { session, cursor }) as RankedFeed) : next
    if (feed.items.some((event) => event.conversationId === storyId)) return Response.json(feed)
    if (!feed.nextCursor || feed.nextCursor === cursor) break
  }
  return read('feed')
}
