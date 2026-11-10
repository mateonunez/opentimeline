const options = {
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
} satisfies Intl.DateTimeFormatOptions
/** The deployment's display zone, inlined at build time so SSR and the browser agree. Invalid values fall back to UTC. */
export const displayZone = (() => {
  const zone = process.env.NEXT_PUBLIC_TIMELINE_TIME_ZONE || 'UTC'
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
    return zone
  } catch {
    return 'UTC'
  }
})()
const partsFormatter = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: displayZone })
const utcFormatter = new Intl.DateTimeFormat('en-GB', {
  ...options,
  timeZone: 'UTC',
})
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Intl literals vary between WebKit and Node (", " versus " at "). Own the punctuation for SSR.
export function timelineDate(
  value: string,
  style: 'short' | 'full' | 'date' = 'short',
  zone: 'display' | 'UTC' = 'display',
) {
  const parts = (zone === 'UTC' ? utcFormatter : partsFormatter).formatToParts(new Date(value))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value
  const day = `${part('day')} ${months[Number(part('month')) - 1]}`
  if (style === 'date') return `${day} ${part('year')}`
  const time = `${part('hour')}:${part('minute')}`
  return style === 'full'
    ? `${day} ${part('year')}, ${time}:${part('second')} ${zone === 'UTC' ? 'UTC' : displayZone}`
    : `${day}, ${time}`
}

export function relativeTimelineDate(value: string, now: number): string {
  const elapsed = now - Date.parse(value)
  if (elapsed < 0 || elapsed >= 72 * 60 * 60 * 1000) return timelineDate(value, 'date')
  if (elapsed < 60000) return 'Just now'
  if (elapsed < 60 * 60000) return `${Math.floor(elapsed / 60000)}m ago`
  if (elapsed < 24 * 60 * 60000) return `${Math.floor(elapsed / (60 * 60000))}h ago`
  const days = Math.floor(elapsed / (24 * 60 * 60000))
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}
/** How long an Ask to a person stays open, in the reader's terms ("40 min", "4 h", "3 days"). */
export function openFor(expiresAt: string, now = Date.now()) {
  const minutes = Math.max(1, Math.round((Date.parse(expiresAt) - now) / 60000))
  return minutes < 90
    ? `${minutes} min`
    : minutes < 48 * 60
      ? `${Math.round(minutes / 60)} h`
      : `${Math.round(minutes / 1440)} days`
}
/** A slot's wall-clock time ("18:00") in the reader's own zone; for client-fetched values only, never SSR text. */
export function clockTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(
    new Date(value),
  )
}
