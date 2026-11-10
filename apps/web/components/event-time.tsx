'use client'
import { useSyncExternalStore } from 'react'
import { relativeTimelineDate, timelineDate } from '@/lib/date'

const listeners = new Set<() => void>()
let now = Date.now()
let timer: ReturnType<typeof setInterval> | undefined
function refresh() {
  if (document.visibilityState !== 'visible') return
  now = Date.now()
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    refresh()
    timer = setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }
}
const snapshot = () => now
const serverSnapshot = () => null

export function useTimelineNow() {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot)
}

export function EventTime({ value }: { value: string }) {
  const current = useTimelineNow()
  const exact = timelineDate(value, 'full')
  const label = current === null ? timelineDate(value, 'date') : relativeTimelineDate(value, current)
  return (
    <time dateTime={value} title={exact}>
      <span aria-hidden="true">{label}</span>
      <span className="sr-only">{exact}</span>
    </time>
  )
}
