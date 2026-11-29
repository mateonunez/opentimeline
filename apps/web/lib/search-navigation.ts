import { normalizeSearchCriteria, SavedSearchQuery } from '@opentimeline/events'
import { Value } from '@sinclair/typebox/value'
import { routes } from './routes.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const queryKeys = Object.keys(SavedSearchQuery.properties)
export function searchReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000 || !value.startsWith('/search?')) return null
  const url = new URL(value, 'https://timeline.invalid')
  if (url.pathname !== '/search' || url.hash) return null
  if ([...url.searchParams.keys()].some((key) => url.searchParams.getAll(key).length > 1)) return null
  const raw = Object.fromEntries(
    queryKeys.flatMap((key) => {
      const value = url.searchParams.get(key)
      return value ? [[key, value]] : []
    }),
  )
  if (!Value.Check(SavedSearchQuery, raw)) return null
  const query = normalizeSearchCriteria({ ...raw, order: raw.order ?? 'relevance' })
  if (!query) return null
  return routes.search(query as Record<string, string>)
}
export function searchResumeId(value: unknown): string | undefined {
  return typeof value === 'string' && uuid.test(value) ? value : undefined
}
export function contributionReturnHref(href: string, returnTo: string, resume?: string) {
  const url = new URL(href, 'https://timeline.invalid')
  url.searchParams.set('returnTo', returnTo)
  if (resume) url.searchParams.set('resume', resume)
  return url.pathname + url.search + url.hash
}
export interface SearchPosition {
  id: string
  path: string
  at: number
  count: number
  y: number
  anchor: string | null
  top: number
  eventId: string
}
export function readSearchPosition(
  raw: string | null,
  id: string,
  path: string,
  now = Date.now(),
): SearchPosition | null {
  if (!raw || raw.length > 4096) return null
  try {
    const value: SearchPosition = JSON.parse(raw)
    return searchResumeId(value.id) &&
      value.id === id &&
      value.path === path &&
      searchReturnPath(value.path) === path &&
      Number.isFinite(value.at) &&
      value.at <= now &&
      now - value.at < 30 * 60_000 &&
      Number.isInteger(value.count) &&
      value.count >= 0 &&
      value.count <= 500 &&
      Number.isFinite(value.y) &&
      value.y >= 0 &&
      value.y <= 10_000_000 &&
      Number.isFinite(value.top) &&
      Math.abs(value.top) < 1_000_000 &&
      (value.anchor === null || searchResumeId(value.anchor)) &&
      searchResumeId(value.eventId)
      ? value
      : null
  } catch {
    return null
  }
}
