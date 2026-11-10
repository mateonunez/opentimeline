'use client'
import { useEffect, useState } from 'react'

/** A thin bar that fills as the reader moves through the element `target` (the story), as long-form readers do. */
export function ReadingProgress({ target }: { target: string }) {
  const [progress, setProgress] = useState(0)
  useEffect(() => {
    let frame = 0
    function update() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const element = document.getElementById(target)
        if (!element) return
        const box = element.getBoundingClientRect()
        const distance = box.height - window.innerHeight
        setProgress(distance <= 0 ? 1 : Math.min(1, Math.max(0, -box.top / distance)))
      })
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [target])
  return (
    <div className="reading-progress" aria-hidden="true">
      <i style={{ transform: `scaleX(${progress})` }} />
    </div>
  )
}
