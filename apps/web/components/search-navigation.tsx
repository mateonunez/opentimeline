'use client'
import type { Feed } from '@opentimeline/events'
import { type MouseEvent, useEffect, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { appendFeedPage } from '@/lib/feed-state'
import { contributionReturnHref, readSearchPosition, searchResumeId, searchReturnPath } from '@/lib/search-navigation'

export function followContribution(event: MouseEvent, returnTo: string | null, resume?: string) {
  if (
    !returnTo ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
  if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return
  const url = new URL(link.href, location.origin)
  if (url.origin !== location.origin || !/^\/events\/[0-9a-f-]{36}$/i.test(url.pathname)) return
  event.preventDefault()
  location.assign(contributionReturnHref(url.pathname + url.search + url.hash, returnTo, resume))
}
export function rememberSearch(event: MouseEvent, scope: string, count: number) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
  if (!link || event.defaultPrevented || (link.target && link.target !== '_self') || link.hasAttribute('download'))
    return
  const url = new URL(link.href, location.origin),
    path = searchReturnPath(location.pathname + location.search)
  if (!path || url.origin !== location.origin || !/^\/events\/[0-9a-f-]{36}$/i.test(url.pathname)) return
  let id: string | undefined
  try {
    id = crypto.randomUUID()
    const selected = link.closest<HTMLElement>('[data-event-id]')
    const card = selected?.dataset.eventId
      ? (document.querySelector<HTMLElement>(`.feed > [data-event-id="${CSS.escape(selected.dataset.eventId)}"]`) ??
        selected)
      : null
    sessionStorage.setItem(
      `timeline:search-position:${scope}`,
      JSON.stringify({
        id,
        path,
        at: Date.now(),
        count: Math.min(500, count),
        y: scrollY,
        anchor: card?.dataset.eventId ?? null,
        top: card?.getBoundingClientRect().top ?? 0,
        eventId: url.pathname.split('/').at(-1),
      }),
    )
    const source = new URL(location.href)
    source.searchParams.set('resume', id)
    history.replaceState(history.state, '', source)
  } catch {
    id = undefined
  }
  followContribution(event, path, id)
}
export function useSearchResume({
  scope,
  searching,
  initialFeed,
  listPath,
  onRestore,
  onNotice,
}: {
  scope: string
  searching: boolean
  initialFeed: Feed
  listPath: string
  onRestore: (feed: Feed) => void
  onNotice: (message: string) => void
}) {
  const [restoring, setRestoring] = useState(false)
  useEffect(() => {
    if (!searching) return
    // Native back/forward caches must recheck access and live search visibility too.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [searching])
  useEffect(() => {
    if (!searching) return
    const url = new URL(location.href),
      id = searchResumeId(url.searchParams.get('resume')),
      path = searchReturnPath(url.pathname + url.search)
    if (!id || !path) return
    let position: ReturnType<typeof readSearchPosition>
    try {
      position = readSearchPosition(sessionStorage.getItem(`timeline:search-position:${scope}`), id, path)
    } catch {
      return
    }
    if (!position) {
      onNotice('Search reopened. The earlier position is unavailable in this tab.')
      return
    }
    const saved = position,
      controller = new AbortController(),
      signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    let active = true
    setRestoring(true)
    void (async () => {
      try {
        let result = initialFeed
        // Bound automatic replay; changed or very deep results remain available through ordinary pagination.
        for (
          let page = 0;
          result.nextCursor &&
          page < 19 &&
          (result.items.length < saved.count || (saved.anchor && !result.items.some((e) => e.id === saved.anchor)));
          page++
        ) {
          const cursor = result.nextCursor
          const next = await clientApi<Feed>(
            `${listPath}&cursor=${encodeURIComponent(cursor)}`,
            'GET',
            undefined,
            signal,
          )
          result = appendFeedPage(result, next, { cursor })
        }
        if (!active) return
        onRestore(result)
        requestAnimationFrame(() => {
          if (!active) return
          const card = saved.anchor
            ? document.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(saved.anchor)}"]`)
            : null
          const focus = card?.querySelector<HTMLElement>(`a[href^="/events/${saved.eventId}"]`) ?? card
          focus?.focus({ preventScroll: true })
          scrollTo(0, card ? card.getBoundingClientRect().top + scrollY - saved.top : saved.y)
          onNotice(
            saved.anchor && !card
              ? 'Results changed. Continue browsing to find your earlier contribution.'
              : 'Returned to your search position. Results reflect current access and content.',
          )
          url.searchParams.delete('resume')
          history.replaceState(history.state, '', url)
        })
      } catch {
        if (active)
          onNotice('Could not restore the earlier position. Your current search is ready; try loading more results.')
      } finally {
        if (active) setRestoring(false)
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [scope, searching, initialFeed, listPath, onRestore, onNotice])
  return restoring
}
