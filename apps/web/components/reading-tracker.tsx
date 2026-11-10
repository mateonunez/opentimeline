'use client'
import { useEffect } from 'react'
import { createReadingMeter, readingMeter } from '@/lib/reading-meter'

/** Reports this reader's own reading of the story to tune only their For you. Best effort: failures are ignored. */
export function ReadingTracker({ eventId }: { eventId: string }) {
  useEffect(() => {
    const meter = createReadingMeter()
    const onScreen = new Set<string>()
    const active = () => meter.active()
    const flush = () => {
      const report = meter.take()
      if (!report) return
      fetch(`/api/timeline/events/${encodeURIComponent(eventId)}/reading`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(report),
        keepalive: true,
      }).catch(() => {})
    }
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const sequence = (entry.target as HTMLElement).dataset.sequence
          if (!sequence) continue
          // Half of it visible, or a long one filling half the screen.
          const shown =
            entry.isIntersecting &&
            (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= window.innerHeight / 2)
          if (shown) {
            onScreen.add(sequence)
            meter.seen(sequence)
          } else onScreen.delete(sequence)
        }
      },
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
    )
    const observe = (root: ParentNode) => {
      if (root instanceof HTMLElement && root.dataset.sequence) seen.observe(root)
      for (const element of root.querySelectorAll<HTMLElement>('[data-sequence]')) seen.observe(element)
    }
    const page = document.querySelector('main') ?? document.body
    observe(page)
    // Replies load and refresh after the first render; only newly added nodes need watching.
    const added = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.addedNodes) if (node instanceof HTMLElement) observe(node)
    })
    added.observe(page, { childList: true, subtree: true })
    const second = window.setInterval(
      () => meter.tick(document.visibilityState === 'visible', Date.now(), [...onScreen]),
      1000,
    )
    const periodic = window.setInterval(flush, readingMeter.flushMs)
    const hidden = () => document.visibilityState === 'hidden' && flush()
    const inputs = ['scroll', 'keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart'] as const
    for (const name of inputs) window.addEventListener(name, active, { passive: true })
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', flush)
    return () => {
      flush()
      for (const name of inputs) window.removeEventListener(name, active)
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', flush)
      window.clearInterval(second)
      window.clearInterval(periodic)
      added.disconnect()
      seen.disconnect()
    }
  }, [eventId])
  return null
}
