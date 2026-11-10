'use client'
import { useEffect, useRef } from 'react'
import { Button, type ButtonProps } from './ui/button'

/**
 * Infinite scroll that stays a real button: the next page loads as the button nears the screen, and the button remains
 * for keyboards, screen readers and a retry after an error. `page` is the next cursor, so a page that leaves the button
 * in view (even one that added nothing new) loads the next one too. `onLoad(true)` marks a load the reader did not
 * click, which must not move their focus.
 */
export function AutoLoadButton({
  onLoad,
  page,
  paused = false,
  ...button
}: ButtonProps & { onLoad: (auto: boolean) => void; page: string | number | null; paused?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null)
  const load = useRef(onLoad)
  load.current = onLoad
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page re-arms the observer while the button stays in view.
  useEffect(() => {
    const el = ref.current
    if (!el || paused || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && load.current(true), {
      rootMargin: '800px 0px',
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [paused, page])
  return <Button ref={ref} variant="outline" {...button} onClick={() => onLoad(false)} />
}
