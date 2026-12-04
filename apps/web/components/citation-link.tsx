'use client'

import { citationId, type EventCitation } from '@opentimeline/events'
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useState } from 'react'
import { clientApi } from '../lib/client-api.ts'
import { routes } from '../lib/routes.ts'

type Lookup = { origin: string; items: Map<string, EventCitation> }
export const CitationScope = createContext<Lookup | null>(null)

function inOpenContent(anchor: HTMLAnchorElement) {
  for (
    let details = anchor.closest('details:not([open])');
    details;
    details = details.parentElement?.closest('details:not([open])') ?? null
  ) {
    if (!details.querySelector(':scope > summary')?.contains(anchor)) return false
  }
  return true
}

/** Resolve only links rendered in an open reading scope, with one compact request for up to 64 sources. */
export function useCitationLookup(root: RefObject<HTMLElement | null>, enabled: boolean) {
  const [lookup, setLookup] = useState<Lookup | null>(null)
  useEffect(() => {
    const node = root.current
    if (!enabled || !node) return
    const origin = location.origin
    let signature: string | undefined,
      controller: AbortController | undefined,
      frame = 0
    const read = () => {
      if (document.visibilityState !== 'visible') return
      const ids = [
        ...new Set(
          [...node.querySelectorAll<HTMLAnchorElement>('a[data-citation-link]')].flatMap((anchor) => {
            const id = inOpenContent(anchor) && citationId(anchor.getAttribute('href') ?? '', origin)
            return id ? [id] : []
          }),
        ),
      ].slice(0, 64)
      const next = ids.join(',')
      if (next === signature) return
      signature = next
      controller?.abort()
      if (!ids.length) {
        setLookup(null)
        return
      }
      const request = new AbortController()
      controller = request
      clientApi<{ items: EventCitation[] }>('events/read', 'POST', { ids, detail: 'citations' }, request.signal)
        .then(({ items }) => {
          if (!request.signal.aborted) setLookup({ origin, items: new Map(items.map((item) => [item.id, item])) })
        })
        .catch(() => {
          // A failed status read leaves the original link available.
          if (!request.signal.aborted) setLookup(null)
        })
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(read)
    }
    const resume = () => {
      signature = undefined
      schedule()
    }
    const observer = new MutationObserver(schedule)
    observer.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'open'] })
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) resume()
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', restore)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      controller?.abort()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', restore)
    }
  }, [enabled, root])
  return enabled ? lookup : null
}

export function CitationLink({ href, children, card = false }: { href: string; children: ReactNode; card?: boolean }) {
  const lookup = useContext(CitationScope)
  const id = citationId(href, lookup?.origin)
  const state = id ? lookup?.items.get(id) : undefined
  const anchor = (
    <a
      href={href}
      className={card ? 'content-link' : undefined}
      data-citation-link
      target={id ? undefined : '_blank'}
      rel={id ? undefined : 'noopener noreferrer'}
    >
      {children}
    </a>
  )
  const badge =
    state?.state === 'withdrawn' ? (
      <span className="citation-state">Source withdrawn</span>
    ) : state?.state === 'superseded' ? (
      state.replacementId ? (
        <a className="citation-state" href={routes.event(state.replacementId)}>
          Updated source
        </a>
      ) : (
        <span className="citation-state">Source superseded</span>
      )
    ) : null
  return card ? (
    <div>
      {anchor}
      {badge}
    </div>
  ) : (
    <span>
      {anchor}
      {badge}
    </span>
  )
}
