'use client'
import { useEffect } from 'react'

/**
 * Reading lab (preview): on a wide screen the story's "On this page" outline stays open beside the text and marks the
 * section being read. The outline itself comes from EventContent; this only opens it and follows the headings.
 */
export function OutlineRail({ target }: { target: string }) {
  useEffect(() => {
    const story = document.getElementById(target)
    if (!story) return
    const wide = window.matchMedia('(min-width: 1200px)')
    let headings: IntersectionObserver | undefined
    function follow() {
      const outline = story?.querySelector<HTMLDetailsElement>('.reading-outline')
      if (!outline || headings) return Boolean(outline)
      outline.open = wide.matches
      const links = new Map(
        [...outline.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')].map((a) => [a.hash.slice(1), a]),
      )
      headings = new IntersectionObserver(
        (entries) => {
          const seen = entries.find((entry) => entry.isIntersecting)
          if (!seen) return
          for (const link of links.values()) link.removeAttribute('aria-current')
          links.get(seen.target.id)?.setAttribute('aria-current', 'location')
        },
        // A heading counts as current once it passes the top fifth of the screen.
        { rootMargin: '-15% 0px -75% 0px' },
      )
      for (const id of links.keys()) {
        const heading = document.getElementById(id)
        if (heading) headings.observe(heading)
      }
      return true
    }
    // The outline renders after EventContent has found its headings: wait for it, then stop watching.
    const waiting = new MutationObserver(() => {
      if (follow()) waiting.disconnect()
    })
    if (!follow()) waiting.observe(story, { childList: true, subtree: true })
    const resize = () => {
      const outline = story.querySelector<HTMLDetailsElement>('.reading-outline')
      if (outline) outline.open = wide.matches
    }
    wide.addEventListener('change', resize)
    return () => {
      waiting.disconnect()
      headings?.disconnect()
      wide.removeEventListener('change', resize)
    }
  }, [target])
  return null
}
