import type { CardActivity, CardSurface } from '@opentimeline/events'

export type CardAction = Exclude<keyof CardActivity, 'surface'>
const limits: Record<CardAction, number> = { shown: 500, expanded: 100, collapsed: 100, opened: 100 }

/** Continue reading counts per surface, taken as bounded reports; each card counts as shown once per page. */
export function createCardTally() {
  let counts = new Map<CardSurface, CardActivity>()
  const seen = new Set<string>()
  return {
    add(surface: CardSurface, action: CardAction, eventId?: string) {
      if (eventId) {
        if (seen.has(`${surface}:${eventId}`)) return
        seen.add(`${surface}:${eventId}`)
      }
      const row = counts.get(surface) ?? { surface, shown: 0, expanded: 0, collapsed: 0, opened: 0 }
      row[action] = Math.min(limits[action], row[action] + 1)
      counts.set(surface, row)
    },
    take() {
      const reports = [...counts.values()]
      counts = new Map()
      return reports
    },
  }
}

const tally = createCardTally()
let timer: ReturnType<typeof setTimeout> | undefined
/** Sends what was counted; best effort, and the server drops it when the reader turned reading off. */
function flush() {
  clearTimeout(timer)
  timer = undefined
  for (const report of tally.take())
    fetch('/api/timeline/reading/cards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
      keepalive: true,
    }).catch(() => {})
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush())
}
/** Counts one Continue reading action; reports go out together within half a minute or when the page hides. */
export function countCard(surface: CardSurface, action: CardAction, eventId?: string) {
  tally.add(surface, action, eventId)
  timer ??= setTimeout(flush, 30_000)
}
